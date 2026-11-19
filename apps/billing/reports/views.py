"""apps/billing/reports/views.py — the billing reports: what exists, one report as data, and one report as a download.

    GET /api/v1/billing/reports/                              the list of reports, what each can be filtered by, and the choices for the filter bar
    GET /api/v1/billing/reports/<name>/?date_from=&date_to=&...   one report as a table
    GET /api/v1/billing/reports/<name>/export/?file=xlsx|pdf&...  the same report as a file

Nothing is stored: a file is built when it is asked for and sent straight back. Every download is written to the audit log."""
import logging
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.http import HttpResponse
from django.utils import timezone
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from core.api.permissions import IsHospitalAdmin
from core.api.response import error, not_found, success
from apps.billing.reports import exports, queries
from apps.billing.reports.filters import ReportProblem, parse

logger = logging.getLogger(__name__)

VIEW_ROWS = getattr(settings, "BILLING_REPORT_VIEW_ROWS", 1000)
EXPORT_ROWS = getattr(settings, "BILLING_REPORT_EXPORT_ROWS", 50000)


def _plain(value):
    """A report table as JSON: money is sent as text with two decimals, like the rest of the API."""
    if isinstance(value, Decimal):
        return str(value.quantize(Decimal("0.01"))) if value == value.quantize(Decimal("0.01")) else str(value)
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    return value


class _ReportView(APIView):
    permission_classes = [IsAuthenticated, IsHospitalAdmin]

    def _hospital(self, request):
        from apps.hospital_master.models import Hospital
        return Hospital.objects.using("default").filter(pk=request.hospital_id).first()


class ReportCatalogView(_ReportView):
    """GET /api/v1/billing/reports/ — the reports, and the choices the filter bar offers."""

    def get(self, request):
        today = timezone.localdate()
        return success(data={"reports": queries.catalog(), "options": queries.options(request.hospital_db),
                             "defaults": {"date_from": str(today - timedelta(days=settings.BILLING_REPORT_DAYS - 1)), "date_to": str(today)}})


class ReportDataView(_ReportView):
    """GET /api/v1/billing/reports/<name>/ — one report as a table."""

    def get(self, request, name):
        if name not in queries.REPORTS:
            return not_found("There is no such report.")
        try:
            filters = parse(request.query_params)
            table = queries.run(request.hospital_db, name, filters, limit=VIEW_ROWS)
        except ReportProblem as exc:
            return error(str(exc))
        return success(data=_plain(table))


class ReportExportView(_ReportView):
    """GET /api/v1/billing/reports/<name>/export/?file=xlsx|pdf — the report as a file, built now and not kept."""

    def get(self, request, name):
        from apps.hospital_setup.compliance_services import log_action
        from apps.hospital_setup.models import Branch

        if name not in queries.REPORTS:
            return not_found("There is no such report.")
        fmt = (request.query_params.get("file") or "xlsx").lower()
        if fmt not in ("xlsx", "pdf"):
            return error("The format must be xlsx or pdf.")
        db, hospital = request.hospital_db, self._hospital(request)
        try:
            filters = parse(request.query_params)
            table = queries.run(db, name, filters, limit=EXPORT_ROWS)
            meta = {"hospital": hospital.name if hospital else "Hospital", "generated_at": timezone.now(), "filters": queries.describe(db, filters, name),
                    "generated_by": getattr(request.user, "full_name", "") or getattr(request.user, "email", "")}
            if fmt == "xlsx":
                data, content_type = exports.to_xlsx(table, meta), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            else:
                data, content_type = exports.to_pdf(db, hospital, Branch.objects.using(db).order_by("pk").first(), table, meta), "application/pdf"
        except ReportProblem as exc:
            return error(str(exc))
        log_action(request, db, action="billing.report_downloaded", resource_type="Report", resource_id=name, metadata={"format": fmt, "filters": filters.as_dict()})
        response = HttpResponse(data, content_type=content_type)
        response["Content-Disposition"] = f'attachment; filename="{exports.filename(table, filters, fmt)}"'
        response["Cache-Control"] = "no-store"
        return response
