"""Page text with word boxes, through a fallback chain: native PDF text, then OCR, then Claude vision.

Native text and Tesseract give word boxes, so citations can be highlighted. Pages that need vision carry a rendered
PNG, which the extraction agent sends with its prompt; their citations have a page and quote but no box.
AWS Textract and Google Document AI plug in as more `Engine`s once credentials exist (see AGENTS.md).
"""

from __future__ import annotations

import io
import re
import shutil
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

Word = dict[str, Any]  # {"t": text, "x0", "y0", "x1", "y1"} in PDF points, origin top-left


@dataclass
class PageText:
    number: int
    text: str
    words: list[Word]
    width: float
    height: float
    engine: str
    confidence: float
    image_png: bytes | None = None

    @property
    def needs_vision(self) -> bool:
        return self.engine == "vision"


@dataclass
class OcrResult:
    pages: list[PageText]
    engines: dict[str, int] = field(default_factory=dict)


def _native(page: Any) -> tuple[str, list[Word], float]:
    words = page.extract_words(keep_blank_chars=False, use_text_flow=True)
    boxes = [{"t": w["text"], "x0": round(w["x0"], 1), "y0": round(w["top"], 1), "x1": round(w["x1"], 1), "y1": round(w["bottom"], 1)} for w in words]
    text = page.extract_text() or ""
    return text, boxes, 1.0 if text.strip() else 0.0


def _render(page: Any, resolution: int = 150) -> bytes:
    image = page.to_image(resolution=resolution).original
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def tesseract_available() -> bool:
    try:
        import pytesseract  # noqa: F401
    except ImportError:
        return False
    return shutil.which("tesseract") is not None


def _tesseract(png: bytes, scale: float) -> tuple[str, list[Word], float]:
    import pytesseract
    from PIL import Image

    data = pytesseract.image_to_data(Image.open(io.BytesIO(png)), output_type=pytesseract.Output.DICT)
    words: list[Word] = []
    confidences: list[float] = []
    for i, token in enumerate(data["text"]):
        if not token.strip():
            continue
        left, top, width, height = (data[k][i] / scale for k in ("left", "top", "width", "height"))
        words.append({"t": token, "x0": round(left, 1), "y0": round(top, 1), "x1": round(left + width, 1), "y1": round(top + height, 1)})
        confidences.append(max(0.0, float(data["conf"][i])) / 100)
    text = " ".join(w["t"] for w in words)
    return text, words, sum(confidences) / len(confidences) if confidences else 0.0


def extract_pages(path: Path, chain: list[str], min_chars: int = 80, min_confidence: float = 0.6, max_pages: int = 60,
                  engines: dict[str, Callable[..., Any]] | None = None) -> OcrResult:
    """Run each page through `chain` until one engine yields enough confident text."""
    import pdfplumber

    result = OcrResult([])
    suffix = path.suffix.lower()
    if suffix in (".png", ".jpg", ".jpeg", ".tif", ".tiff"):
        from PIL import Image

        image = Image.open(path)
        buffer = io.BytesIO()
        image.convert("RGB").save(buffer, format="PNG")
        png = buffer.getvalue()
        page = _from_image(png, float(image.width), float(image.height), chain, min_chars, min_confidence)
        result.pages.append(page)
    else:
        with pdfplumber.open(path) as pdf:
            for number, pdf_page in enumerate(pdf.pages[:max_pages], start=1):
                page = None
                for engine in chain:
                    if engine == "native":
                        text, words, confidence = _native(pdf_page)
                        if len(text.strip()) >= min_chars:
                            page = PageText(number, text, words, float(pdf_page.width), float(pdf_page.height), "native", confidence)
                    elif engine == "tesseract" and tesseract_available():
                        scale = 300 / 72
                        text, words, confidence = _tesseract(_render(pdf_page, 300), scale)
                        if len(text.strip()) >= min_chars and confidence >= min_confidence:
                            page = PageText(number, text, words, float(pdf_page.width), float(pdf_page.height), "tesseract", confidence)
                    elif engines and engine in engines:
                        page = engines[engine](pdf_page, number)
                    elif engine == "vision":
                        page = PageText(number, "", [], float(pdf_page.width), float(pdf_page.height), "vision", 0.0, _render(pdf_page))
                    if page is not None:
                        break
                if page is None:  # every engine failed; keep an empty page so numbering stays right
                    page = PageText(number, "", [], float(pdf_page.width), float(pdf_page.height), "none", 0.0)
                result.pages.append(page)
    for page in result.pages:
        result.engines[page.engine] = result.engines.get(page.engine, 0) + 1
    return result


def _from_image(png: bytes, width: float, height: float, chain: list[str], min_chars: int, min_confidence: float) -> PageText:
    if "tesseract" in chain and tesseract_available():
        text, words, confidence = _tesseract(png, 1.0)
        if len(text.strip()) >= min_chars and confidence >= min_confidence:
            return PageText(1, text, words, width, height, "tesseract", confidence)
    return PageText(1, "", [], width, height, "vision", 0.0, png)


def _norm(token: str) -> str:
    return re.sub(r"[^a-z0-9/]", "", token.lower())


def locate(quote: str | None, words: list[Word]) -> dict[str, float] | None:
    """Box around the first run of page words that spells `quote` (punctuation and case ignored)."""
    if not quote or not words:
        return None
    target = [t for t in (_norm(t) for t in quote.split()) if t]
    tokens = [_norm(w["t"]) for w in words]
    if not target:
        return None
    for start in range(len(tokens)):
        if tokens[start] != target[0]:
            continue
        i, j = start, 0
        while i < len(tokens) and j < len(target):
            if not tokens[i]:
                i += 1
                continue
            if tokens[i] != target[j]:
                break
            i, j = i + 1, j + 1
        if j == len(target):
            span = words[start:i]
            return {"x0": min(w["x0"] for w in span), "y0": min(w["y0"] for w in span),
                    "x1": max(w["x1"] for w in span), "y1": max(w["y1"] for w in span)}
    return None
