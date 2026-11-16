"""apps/hospital_setup/document_template_views.py — a hospital admin's screen for the HTML templates its documents are printed from."""
import logging

from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from core.api.permissions import IsHospitalAdmin
from core.api.response import error, not_found, success
from core.pdf_render import MAX_TEMPLATE_BYTES, TemplateProblem, render_pdf
from apps.hospital_setup.document_templates import DOCUMENT_TYPES, current_template, default_html, sample_context
from apps.hospital_setup.models import DocumentTemplate

logger = logging.getLogger(__name__)


def _default_download_url(db, document_type):
    """A link that saves the built-in template as an HTML file: the default is kept in the hospital's folder in the bucket (templates/defaults/)."""
    from core import storage as blob_storage
    from apps.hospital_setup.models import hospital_folder

    try:
        key = blob_storage.put_bytes(f"{hospital_folder(db)}/templates/defaults/{document_type}.html", default_html(document_type).encode("utf-8"), mime_type="text/html")
    except blob_storage.StorageError:
        return ""
    return blob_storage.signed_url(key, download_name=f"{document_type}.html")


def _download_url(db, document_type, row):
    """The link that saves the template in use: the hospital's own file while it has one, else the built-in default."""
    from core import storage as blob_storage

    if row is not None and row.file:
        return blob_storage.signed_url(row.file.name, download_name=f"{document_type}.html")
    return _default_download_url(db, document_type)


def _summary(db, document_type):
    info = DOCUMENT_TYPES[document_type]
    row = DocumentTemplate.objects.using(db).filter(document_type=document_type).first()
    return {
        "document_type": document_type, "label": info["label"], "help": info["help"],
        "variables": [{"name": name, "description": text} for name, text in info["variables"]],
        "source": "custom" if row is not None and row.is_active else "default",
        "has_custom": row is not None, "is_active": row.is_active if row is not None else None,
        "name": row.name if row is not None else "", "updated_at": row.updated_at if row is not None else None,
        "max_size_kb": MAX_TEMPLATE_BYTES // 1024,
    }


def _pdf_response(pdf, name, db):
    """The PDF is stored in the hospital's folder (template-previews/) and returned as a signed link, never as base64."""
    from core import storage as blob_storage
    from apps.hospital_setup.models import hospital_folder

    try:
        key = blob_storage.put_bytes(f"{hospital_folder(db)}/template-previews/{name}", pdf, mime_type="application/pdf")
    except blob_storage.StorageError as exc:
        return error(str(exc))
    url = blob_storage.signed_url(key)
    if not url:
        return error("The preview could not be saved. Please try again.")
    return success(data={"file_data": url, "file_name": name, "mime_type": "application/pdf"})


def _read_html(request):
    """The template text sent as a file ("file" in a form) or as JSON/form text ("html"); (text, file name or None)."""
    upload = request.FILES.get("file")
    if upload is not None:
        if upload.size > MAX_TEMPLATE_BYTES:
            raise TemplateProblem(f"The template is larger than {MAX_TEMPLATE_BYTES // 1024} KB.")
        try:
            return upload.read().decode("utf-8-sig"), upload.name
        except UnicodeDecodeError:
            raise TemplateProblem("The file must be saved as UTF-8 text.")
    text = request.data.get("html")
    if not isinstance(text, str) or not text.strip():
        raise TemplateProblem("Send the template as an HTML file.")
    return text, None


class DocumentTemplateListView(APIView):
    """GET /api/v1/org/document-templates/ — every document type, whether the hospital's own template or the default is in use, and the variables it may use."""
    permission_classes = [IsAuthenticated, IsHospitalAdmin]

    def get(self, request):
        return success(data=[_summary(request.hospital_db, t) for t in DOCUMENT_TYPES])


class DocumentTemplateDetailView(APIView):
    """GET    /api/v1/org/document-templates/<type>/ — the template in use (HTML text)
    PUT    — upload the hospital's own template (a file, or "html" text; it is test-printed with sample data first)
    PATCH  — {"is_active": false} switches the hospital's template off without deleting it
    DELETE — go back to the default template"""
    permission_classes = [IsAuthenticated, IsHospitalAdmin]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def _type(self, document_type):
        return document_type if document_type in DOCUMENT_TYPES else None

    def get(self, request, document_type):
        if not self._type(document_type):
            return not_found("Unknown document type.")
        db = request.hospital_db
        html, source = current_template(db, document_type)
        row = DocumentTemplate.objects.using(db).filter(document_type=document_type, is_active=True).first() if source == "custom" else None
        return success(data={**_summary(db, document_type), "html": html, "source": source, "download_url": _download_url(db, document_type, row)})

    def put(self, request, document_type):
        if not self._type(document_type):
            return not_found("Unknown document type.")
        try:
            html, filename = _read_html(request)
            render_pdf(html, sample_context(document_type))          # it must print with the sample data before it is kept
        except TemplateProblem as exc:
            return error(str(exc), errors={"file": str(exc)})
        name = (request.data.get("name") or filename or f"{DOCUMENT_TYPES[document_type]['label']} template")[:100]
        db = request.hospital_db
        from django.core.files.base import ContentFile
        from core import storage as blob_storage

        row = DocumentTemplate.objects.using(db).filter(document_type=document_type).first() or DocumentTemplate(document_type=document_type)
        old_file = row.file.name if row.pk and row.file else ""
        row._state.db = db
        row.name, row.is_active, row.uploaded_by_id = name, True, request.user.pk
        try:
            row.file.save(f"{document_type}.html", ContentFile(html.encode("utf-8")), save=False)
        except blob_storage.StorageError as exc:
            return error(str(exc))
        row.save(using=db)
        if old_file and old_file != row.file.name:
            blob_storage.delete(old_file)
        return success(data=_summary(db, document_type), message="Template saved. New documents use it.")

    def patch(self, request, document_type):
        if not self._type(document_type):
            return not_found("Unknown document type.")
        row = DocumentTemplate.objects.using(request.hospital_db).filter(document_type=document_type).first()
        if row is None:
            return error("This document has no template of your own.")
        if "is_active" in request.data:
            row.is_active = bool(request.data["is_active"]) and str(request.data["is_active"]).lower() not in ("false", "0")
            row.save(using=request.hospital_db, update_fields=["is_active", "updated_at"])
        return success(data=_summary(request.hospital_db, document_type), message="Updated.")

    def delete(self, request, document_type):
        if not self._type(document_type):
            return not_found("Unknown document type.")
        from core import storage as blob_storage
        row = DocumentTemplate.objects.using(request.hospital_db).filter(document_type=document_type).first()
        if row is not None:
            old_file = row.file.name
            row.delete(using=request.hospital_db)
            blob_storage.delete(old_file)
        return success(data=_summary(request.hospital_db, document_type), message="Back to the default template.")


class DocumentTemplateDefaultView(APIView):
    """GET /api/v1/org/document-templates/<type>/default/ — the built-in template (HTML text), a starting point to edit and upload."""
    permission_classes = [IsAuthenticated, IsHospitalAdmin]

    def get(self, request, document_type):
        if document_type not in DOCUMENT_TYPES:
            return not_found("Unknown document type.")
        url = _default_download_url(request.hospital_db, document_type)
        if not url:
            return error("The built-in template could not be prepared. Please try again.")
        return success(data={"document_type": document_type, "download_url": url, "file_name": f"{document_type}.html"})


class DocumentTemplatePreviewView(APIView):
    """POST /api/v1/org/document-templates/<type>/preview/ — a PDF of the template with sample data. Send a file or "html" to try a template before saving
    it; send nothing to see the one in use."""
    permission_classes = [IsAuthenticated, IsHospitalAdmin]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request, document_type):
        if document_type not in DOCUMENT_TYPES:
            return not_found("Unknown document type.")
        try:
            if request.FILES.get("file") is not None or request.data.get("html"):
                html, _ = _read_html(request)
            else:
                html, _ = current_template(request.hospital_db, document_type)
            pdf = render_pdf(html, sample_context(document_type))
        except TemplateProblem as exc:
            return error(str(exc), errors={"file": str(exc)})
        return _pdf_response(pdf, f"{document_type}-preview.pdf", request.hospital_db)
