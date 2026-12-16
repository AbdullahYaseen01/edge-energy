"""Connector registry. Add a connector by writing a BaseConnector subclass and listing it here."""

from __future__ import annotations

from ingestion.base import BaseConnector
from ingestion.connectors.boundaries.connector import BoundariesConnector
from ingestion.connectors.eia.connector import EiaConnector
from ingestion.connectors.la_sonris.connector import LaSonrisConnector
from ingestion.connectors.tx_rrc.connector import TxRrcConnector

REGISTRY: dict[str, type[BaseConnector]] = {  # type: ignore[type-arg]
    connector.name: connector for connector in (BoundariesConnector, EiaConnector, TxRrcConnector, LaSonrisConnector)
}
# boundaries first so county and basin tags exist before wells load
ORDER = ["boundaries", "eia", "tx_rrc", "la_sonris"]
