"""Download files from RRC's GoAnywhere "GoDrive" public share links.

A share link (`https://mft.rrc.texas.gov/link/<uuid>`) renders a folder listing. Clicking a file name
submits the page's `fileList` form with that row's command id and the JSF ViewState; the response is
the file. We do exactly that, one request per file, reading ids from the page rather than hard-coding them.
"""

from __future__ import annotations

import html as html_lib
import re
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from ingestion.http import FetchError, HttpClient

FORM_ACTION = "/webclient/godrive/PublicGoDrive.xhtml"
_ROW = re.compile(
    r'<a id="(?P<cmd>fileTable:\d+:[\w]+)"[^>]*class="ui-commandlink[^"]*"[^>]*>(?P<name>[^<]+)</a></td>'
    r'<td[^>]*class="ModifiedOnColumn">(?P<modified>[^<]*)</td><td[^>]*class="SizeColumn">(?P<size>[^<]*)</td>'
)
_FORM = re.compile(r'<form id="fileList"[^>]*>(?P<body>.*?)</form>', re.S)
_HIDDEN = re.compile(r'<input type="hidden" name="(?P<name>[^"]+)"[^>]*value="(?P<value>[^"]*)"')


@dataclass(frozen=True)
class GoDriveFile:
    name: str
    command_id: str
    modified: datetime | None
    size: str


def parse_listing(page: str) -> list[GoDriveFile]:
    files = []
    for match in _ROW.finditer(page):
        try:
            modified = datetime.strptime(match.group("modified").strip(), "%m/%d/%y %I:%M:%S %p")
        except ValueError:
            modified = None
        files.append(GoDriveFile(html_lib.unescape(match.group("name")).strip(), match.group("cmd"), modified, match.group("size").strip()))
    return files


def form_fields(page: str) -> dict[str, str]:
    """Hidden fields of the fileList form, including javax.faces.ViewState."""
    form = _FORM.search(page)
    if form is None:
        raise FetchError("GoDrive page has no fileList form; the page layout may have changed.")
    fields = {m.group("name"): html_lib.unescape(m.group("value")) for m in _HIDDEN.finditer(form.group("body"))}
    if "javax.faces.ViewState" not in fields:
        state = re.search(r'name="javax\.faces\.ViewState"[^>]*value="([^"]+)"', page)
        if state is None:
            raise FetchError("GoDrive page has no ViewState.")
        fields["javax.faces.ViewState"] = html_lib.unescape(state.group(1))
    fields.setdefault("fileList", "fileList")
    return fields


class GoDrive:
    def __init__(self, http: HttpClient, share_url: str) -> None:
        self.http = http
        self.share_url = share_url
        self.origin = re.match(r"https?://[^/]+", share_url).group(0)  # type: ignore[union-attr]
        self._page: str | None = None

    def listing(self) -> list[GoDriveFile]:
        self._page = self.http.get_text(self.share_url)
        return parse_listing(self._page)

    def download(self, file: GoDriveFile, dest: Path) -> Path:
        if self._page is None:
            self.listing()
        assert self._page is not None
        data = {**form_fields(self._page), file.command_id: file.command_id}
        path = self.http.post_download(self.origin + FORM_ACTION, data, dest)
        # A ViewState is single-use in some GoAnywhere versions; reload the listing before the next file.
        self._page = None
        return path
