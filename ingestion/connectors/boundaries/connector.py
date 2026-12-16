"""County/parish polygons (Census TIGERweb) and basin/play outlines (EIA ArcGIS FeatureServer)."""

from __future__ import annotations

import json
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from typing import Any

from ingestion.base import BaseConnector, Mode, QualityCheck, RawFile
from ingestion.db import Conn, upsert
from ingestion.http import sha256_bytes


@dataclass
class Feature:
    layer: str  # counties | basins | plays
    properties: dict[str, Any]
    geometry: dict[str, Any]


@dataclass
class Boundary:
    layer: str
    key: str
    name: str
    geometry_json: str
    state_code: str | None = None
    kind: str | None = None
    basin_slug: str | None = None


def _quote(values: Iterable[str]) -> str:
    return ",".join("'" + value.replace("'", "''") + "'" for value in values)


class BoundariesConnector(BaseConnector[Feature, Boundary]):
    name = "boundaries"
    parser_version = "boundaries-v1"
    tables = ("counties_parishes", "basins", "plays")

    def fetch(self, mode: Mode, cursor: dict[str, str]) -> list[RawFile]:
        scope = self.settings.scope
        common = {"outSR": 4326, "f": "geojson", "geometryPrecision": 5}
        requests = [
            ("counties", self.config["tiger_counties_url"], {
                **common,
                "where": f"GEOID IN ({_quote(county.fips for county in scope.counties)})",
                "outFields": "GEOID,STATE,COUNTY,NAME,BASENAME",
                "maxAllowableOffset": 0.0005,
            }),
            ("basins", self.config["eia_basins_url"], {
                **common,
                "where": f"Name IN ({_quote(basin.eia_basin for basin in scope.basins.values())})",
                "outFields": "Name",
                "maxAllowableOffset": 0.005,
            }),
            ("plays", self.config["eia_plays_url"], {
                **common,
                "where": f"Shale_play IN ({_quote(play for basin in scope.basins.values() for play in basin.plays)})",
                "outFields": "Shale_play,Basin",
                "maxAllowableOffset": 0.005,
            }),
        ]
        raws = []
        for layer, url, params in requests:
            body = self.http.get_bytes(str(url), params)
            raws.append(RawFile(url=str(url), sha256=sha256_bytes(body), name=layer, content=body, meta={"layer": layer}))
        return raws

    def parse(self, raw: RawFile) -> Iterator[Feature]:
        assert raw.content is not None
        payload = json.loads(raw.content)
        if "error" in payload:
            raise RuntimeError(f"{raw.name}: {payload['error']}")
        for item in payload.get("features", []):
            if item.get("geometry"):
                yield Feature(raw.meta["layer"], item.get("properties") or {}, item["geometry"])
            else:
                self.stats.fail(f"{raw.name}: feature without geometry")

    def normalize(self, records: Iterable[Feature]) -> Iterator[Boundary]:
        scope = self.settings.scope
        counties = scope.by_fips()
        basin_by_eia = {basin.eia_basin: slug for slug, basin in scope.basins.items()}
        basin_by_play = {play: slug for slug, basin in scope.basins.items() for play in basin.plays}
        for feature in records:
            props = feature.properties
            geometry = json.dumps(feature.geometry)
            if feature.layer == "counties":
                county = counties.get(str(props.get("GEOID")))
                if county is None:
                    self.stats.count("skipped")
                    continue
                yield Boundary("counties", county.fips, county.name, geometry, county.state, county.kind, county.basin)
            elif feature.layer == "basins":
                slug = basin_by_eia.get(str(props.get("Name")))
                if slug:
                    yield Boundary("basins", slug, slug.replace("-", " ").title(), geometry)
            else:
                play = str(props.get("Shale_play"))
                yield Boundary("plays", play, play, geometry, basin_slug=basin_by_play.get(play))

    def load(self, conn: Conn, rows: Iterable[Boundary], source_record_id: str) -> None:
        geom = "ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326)), 3))"
        for row in rows:
            if row.layer == "counties":
                query = f"""INSERT INTO counties_parishes (fips, state_code, name, kind, basin_slug, geom, source_record_id)
                    VALUES (%s, %s, %s, %s, %s, {geom}, %s)
                    ON CONFLICT (fips) DO UPDATE SET geom = EXCLUDED.geom, name = EXCLUDED.name, kind = EXCLUDED.kind,
                      basin_slug = EXCLUDED.basin_slug, source_record_id = EXCLUDED.source_record_id
                    WHERE NOT ST_Equals(counties_parishes.geom, EXCLUDED.geom) OR counties_parishes.geom IS NULL
                      OR counties_parishes.basin_slug IS DISTINCT FROM EXCLUDED.basin_slug
                    RETURNING (xmax = 0) AS inserted"""
                params: tuple[Any, ...] = (row.key, row.state_code, row.name, row.kind, row.basin_slug, row.geometry_json, source_record_id)
            elif row.layer == "basins":
                query = f"""INSERT INTO basins (slug, name, geom, source_record_id) VALUES (%s, %s, {geom}, %s)
                    ON CONFLICT (slug) DO UPDATE SET geom = EXCLUDED.geom, source_record_id = EXCLUDED.source_record_id
                    WHERE basins.geom IS NULL OR NOT ST_Equals(basins.geom, EXCLUDED.geom)
                    RETURNING (xmax = 0) AS inserted"""
                params = (row.key, row.name, row.geometry_json, source_record_id)
            else:
                query = f"""INSERT INTO plays (name, basin_id, geom, source_record_id)
                    VALUES (%s, (SELECT id FROM basins WHERE slug = %s), {geom}, %s)
                    ON CONFLICT (name) DO UPDATE SET geom = EXCLUDED.geom, basin_id = EXCLUDED.basin_id,
                      source_record_id = EXCLUDED.source_record_id
                    WHERE plays.geom IS NULL OR NOT ST_Equals(plays.geom, EXCLUDED.geom)
                    RETURNING (xmax = 0) AS inserted"""
                params = (row.key, row.basin_slug, row.geometry_json, source_record_id)
            self.stats.count(upsert(conn, query, params))

    def quality_checks(self, conn: Conn) -> list[QualityCheck]:
        expected = len(self.settings.scope.counties)
        row = conn.execute("SELECT count(*)::int AS n FROM counties_parishes WHERE geom IS NOT NULL").fetchone()
        have = int(row["n"]) if row else 0
        return [QualityCheck("county_coverage", have >= expected, f"{have} of {expected} configured counties have polygons")]
