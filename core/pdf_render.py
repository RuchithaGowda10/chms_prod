"""core/pdf_render.py — every PDF the system makes is an HTML template filled with data and printed by WeasyPrint.

A template is Django template text (`{{ patient.name }}`, `{% for item in items %}`) with plain CSS, including `@page`. It is rendered with only the data of its
document type: no loaders, no custom tag libraries, no database objects. Hospitals upload their own templates, so a template is untrusted input: WeasyPrint
may fetch nothing from the network or the disk, only images embedded in the template as data: URIs."""
import base64
import logging
import os
from io import BytesIO

from django.template import Context, Engine

logger = logging.getLogger(__name__)

MAX_TEMPLATE_BYTES = 200 * 1024

# On Windows WeasyPrint finds Pango and Cairo through this folder (MSYS2: pacman -S mingw-w64-x86_64-pango). Elsewhere the system libraries are used.
if os.name == "nt":
    os.environ.setdefault("WEASYPRINT_DLL_DIRECTORIES", r"C:\msys64\mingw64\bin")

# No template loaders and no tag libraries: a template cannot include a file or load code, only use the built-in tags and filters on its own data.
_ENGINE = Engine(dirs=[], app_dirs=False, autoescape=True, debug=False, libraries={}, builtins=[])


class TemplateProblem(ValueError):
    """The template text is not usable (too large, bad template syntax, or it cannot be printed)."""


def _safe_fetcher():
    """WeasyPrint's resource loader for a template: images embedded as data: URIs only. Anything else (http, file, ftp) is refused."""
    from weasyprint.urls import URLFetcher

    return URLFetcher(allowed_protocols=["data"])


def render_html(template_text, context):
    """The template's HTML with `context` filled in."""
    if len(template_text.encode("utf-8")) > MAX_TEMPLATE_BYTES:
        raise TemplateProblem(f"The template is larger than {MAX_TEMPLATE_BYTES // 1024} KB.")
    try:
        return _ENGINE.from_string(template_text).render(Context(context, autoescape=True))
    except Exception as exc:
        raise TemplateProblem(f"The template could not be filled in: {exc}") from exc


def html_to_pdf(html):
    """Print the HTML to a PDF and return its bytes."""
    from weasyprint import HTML

    try:
        return HTML(string=html, url_fetcher=_safe_fetcher()).write_pdf()
    except Exception as exc:
        raise TemplateProblem(f"The document could not be printed: {exc}") from exc


def render_pdf(template_text, context):
    """Fill in the template and print it."""
    return html_to_pdf(render_html(template_text, context))


def qr_data_uri(text, *, box_size=4, border=1):
    """A QR code of `text` as a PNG data: URI, for embedding in a template."""
    import qrcode

    qr = qrcode.QRCode(box_size=box_size, border=border)
    qr.add_data(text)
    qr.make(fit=True)
    buf = BytesIO()
    qr.make_image(fill_color="black", back_color="white").save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
