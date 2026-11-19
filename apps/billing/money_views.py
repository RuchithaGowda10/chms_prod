"""apps/billing/money_views.py — the visit's consultation charge, and packages."""
from decimal import Decimal

from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from apps.billing.models import PatientPackage
from apps.billing.services import consultation_charge, package_left
from core.api.permissions import IsHospitalStaff
from core.api.response import error, not_found, success



class ConsultationChargeView(APIView):
    """GET /api/v1/billing/consultation-charge/?appointment_id= — the consultation line to put on this visit's bill: the doctor, the fee as booked, and whether the
    follow-up is free."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request):
        from apps.opd.models import Appointment

        db = request.hospital_db
        appt = Appointment.objects.using(db).select_related("doctor").filter(pk=request.query_params.get("appointment_id")).first()
        if appt is None:
            return not_found("Visit not found.")
        charge = consultation_charge(appt, db, request.hospital_id)
        return success(data={"description": charge["description"], "unit_price": str(Decimal(charge["unit_price"]).quantize(Decimal("0.01"))), "tax_rate": str(charge["tax_rate"]), "free": charge["free"],
                             "note": charge["note"], "doctor_name": appt.doctor.get_full_name()})


class PackageListView(APIView):
    """GET /api/v1/billing/packages/?patient_id= — the patient's packages and the uses left on each."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request):
        db = request.hospital_db
        patient_id = request.query_params.get("patient_id")
        if not patient_id:
            return error("patient_id is required.")
        rows = PatientPackage.objects.using(db).filter(patient_id=patient_id).select_related("package", "service")
        return success(data=[{"package_id": p.pk, "name": p.package.name, "covers": p.service.name, "total_uses": p.total_uses, "uses_left": package_left(p, db),
                              "valid_until": p.valid_until, "is_active": p.is_active} for p in rows])
