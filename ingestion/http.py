from __future__ import annotations

import hashlib
import time
from pathlib import Path
from typing import Any

import httpx

from ingestion.logging import log

RETRY_STATUSES = {429, 500, 502, 503, 504}


class FetchError(RuntimeError):
    pass


class HttpClient:
    """httpx wrapper with a per-source minimum interval, timeouts, and exponential backoff."""

    def __init__(self, user_agent: str, min_interval: float = 1.0, retries: int = 4, timeout: float = 60.0) -> None:
        self.min_interval = min_interval
        self.retries = retries
        self._last = 0.0
        self._client = httpx.Client(
            headers={"User-Agent": user_agent},
            timeout=httpx.Timeout(timeout, connect=20.0),
            follow_redirects=True,
        )

    def _wait(self) -> None:
        delay = self.min_interval - (time.monotonic() - self._last)
        if delay > 0:
            time.sleep(delay)
        self._last = time.monotonic()

    def _send(self, url: str, params: dict[str, Any] | None, stream_to: Path | None, form: dict[str, str] | None = None) -> httpx.Response:
        attempt = 0
        method = "POST" if form is not None else "GET"
        while True:
            self._wait()
            try:
                if stream_to is None:
                    response = self._client.request(method, url, params=params, data=form)
                else:
                    with self._client.stream(method, url, params=params, data=form) as response:
                        if response.status_code == 200:
                            stream_to.parent.mkdir(parents=True, exist_ok=True)
                            with stream_to.open("wb") as handle:
                                for chunk in response.iter_bytes(1 << 20):
                                    handle.write(chunk)
                if response.status_code not in RETRY_STATUSES:
                    if response.status_code >= 400:
                        raise FetchError(f"GET {url} returned HTTP {response.status_code}")
                    return response
                reason = f"HTTP {response.status_code}"
            except (httpx.TimeoutException, httpx.TransportError) as error:
                reason = type(error).__name__
            attempt += 1
            if attempt > self.retries:
                raise FetchError(f"GET {url} failed after {self.retries} retries ({reason})")
            backoff = min(60.0, 2.0**attempt)
            log.warning("http.retry", url=url, attempt=attempt, reason=reason, backoff=backoff)
            time.sleep(backoff)

    def get_json(self, url: str, params: dict[str, Any] | None = None) -> Any:
        return self._send(url, params, None).json()

    def get_bytes(self, url: str, params: dict[str, Any] | None = None) -> bytes:
        return self._send(url, params, None).content

    def get_text(self, url: str) -> str:
        return self._send(url, None, None).text

    def post_download(self, url: str, form: dict[str, str], dest: Path) -> Path:
        return self._check_file(self._send(url, None, dest, form), url, dest)

    def download(self, url: str, dest: Path) -> Path:
        return self._check_file(self._send(url, None, dest), url, dest)

    def _check_file(self, response: httpx.Response, url: str, dest: Path) -> Path:
        content_type = response.headers.get("content-type", "")
        if "text/html" in content_type:
            dest.unlink(missing_ok=True)
            raise FetchError(
                f"{url} returned an HTML page, not a data file. The share link may need a browser; "
                f"download the file manually into the connector inbox instead."
            )
        return dest

    def close(self) -> None:
        self._client.close()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()
