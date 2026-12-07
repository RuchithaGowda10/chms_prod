from rest_framework import serializers

from apps.billing.models import BillingService
from apps.hospital_setup.models import OptionList
from apps.lab.models import LabReport, LabReportItem, LabRequest, LabTest
from core import storage as blob_storage
from core.utils import age_years_months as _age_years_months


class SampleTypeSerializer(serializers.ModelSerializer):
    """The hospital's list of sample types (blood, urine, ...): rows of the shared option list."""
    name = serializers.CharField(source="label")

    class Meta:
        model = OptionList
        fields = ["id", "name", "value", "is_active", "is_system", "sort_order"]
        read_only_fields = ["id", "value", "is_system"]


class LabTestSerializer(serializers.ModelSerializer):
    """A lab test. Its name and price come from the price-list service it points at (set in Billing Setup); the lab sets the sample type and turnaround."""
    service = serializers.PrimaryKeyRelatedField(queryset=BillingService.objects.all())
    price = serializers.DecimalField(source="service.unit_price", max_digits=10, decimal_places=2, read_only=True)
    tax_rate = serializers.DecimalField(source="service.tax_rate", max_digits=5, decimal_places=2, read_only=True)

    class Meta:
        model = LabTest
        fields = ["id", "name", "code", "service", "price", "tax_rate", "sample_type", "turnaround_hours", "description", "is_active"]
        read_only_fields = ["id"]
        extra_kwargs = {"name": {"required": False}}          # the name defaults to the service's

    def validate_sample_type(self, value):
        db = self.context.get("hospital_db")
        if db and not OptionList.objects.using(db).filter(list_type=OptionList.LIST_SAMPLE_TYPE, value=value, is_active=True).exists():
            raise serializers.ValidationError("Not a configured sample type for this hospital.")
        return value

    def validate_service(self, value):
        db = self.context.get("hospital_db")
        if not value.is_active:
            raise serializers.ValidationError("That service is switched off in Billing Setup.")
        clash = LabTest.objects.using(db).filter(service=value) if db else LabTest.objects.none()
        if self.instance is not None:
            clash = clash.exclude(pk=self.instance.pk)
        if clash.exists():
            raise serializers.ValidationError("That service is already a lab test.")
        return value


class LabReportItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = LabReportItem
        fields = ["id", "parameter_name", "result_value", "unit", "reference_range", "is_abnormal"]
        read_only_fields = ["id"]


class LabReportSerializer(serializers.ModelSerializer):
    items = LabReportItemSerializer(many=True, read_only=True, source="lp_items")
    file_url = serializers.SerializerMethodField()          # file_url holds a storage key: the app needs a link it can open

    def get_file_url(self, obj):
        return blob_storage.signed_url(obj.file_url) if obj.file_url else ""

    class Meta:
        model = LabReport
        fields = ["id", "request", "patient", "report_number", "status", "result_summary", "file_url", "file_name", "mime_type",
                  "performed_by", "verified_by", "delivered_at", "created_at", "items"]
        read_only_fields = ["id", "report_number", "created_at"]


class LabRequestSerializer(serializers.ModelSerializer):
    test_name = serializers.CharField(source="test.name", read_only=True)
    test_code = serializers.CharField(source="test.code", read_only=True)
    test_price = serializers.DecimalField(source="test.service.unit_price", max_digits=10, decimal_places=2, read_only=True)
    test_sample_type = serializers.CharField(source="test.sample_type", read_only=True)
    test_turnaround_hours = serializers.IntegerField(source="test.turnaround_hours", read_only=True)
    patient_name = serializers.SerializerMethodField()
    patient_uhid = serializers.CharField(source="patient.uhid", read_only=True)
    patient_phone = serializers.SerializerMethodField()
    patient_age = serializers.SerializerMethodField()
    patient_age_months = serializers.SerializerMethodField()
    requested_by_name = serializers.SerializerMethodField()
    invoice_number = serializers.SerializerMethodField()
    payment_status = serializers.SerializerMethodField()
    report = serializers.SerializerMethodField()

    class Meta:
        model = LabRequest
        fields = [
            "id", "patient", "patient_name", "patient_uhid", "patient_phone", "patient_age", "patient_age_months",
            "encounter", "appointment_id", "test", "test_name", "test_code", "test_price", "test_sample_type", "test_turnaround_hours",
            "requested_by", "requested_by_name", "branch", "status", "urgency", "clinical_notes", "request_number",
            "invoice_id", "invoice_number", "payment_status", "ordered_at", "collected_at", "report",
        ]
        read_only_fields = ["id", "request_number", "ordered_at", "invoice_id"]

    def get_patient_name(self, obj):
        return obj.patient.get_patient_details().get("full_name", "") if obj.patient_id else ""

    def get_patient_phone(self, obj):
        return obj.patient.get_patient_details().get("mobile", "") if obj.patient_id else ""

    def get_requested_by_name(self, obj):
        try:
            return obj.requested_by.get_full_name()
        except Exception:
            return ""

    def _age(self, obj):
        dob = obj.patient.get_patient_details().get("date_of_birth") if obj.patient_id else None
        return _age_years_months(dob) if dob else None

    def get_patient_age(self, obj):
        ym = self._age(obj)
        return ym[0] if ym else None

    def get_patient_age_months(self, obj):
        ym = self._age(obj)
        return ym[1] if ym else None

    def get_invoice_number(self, obj):
        return obj.invoice.invoice_number if obj.invoice_id else ""

    def get_payment_status(self, obj):
        """paid / on_stay (on an inpatient stay's running bill, settled at discharge) / pending (billed, not yet paid) / not_billed. The lab can
        attach a report when it is paid or on a stay."""
        if not obj.invoice_id:
            return "not_billed"
        if obj.is_paid:
            return "paid"
        return "on_stay" if obj.is_cleared else "pending"

    def get_report(self, obj):
        try:
            r = obj.lr_report
        except LabReport.DoesNotExist:
            return None
        return {
            "id": r.id, "status": r.status, "report_number": r.report_number, "result_summary": r.result_summary,
            "file_data": blob_storage.signed_url(r.file_url) if r.file_url else "", "file_name": r.file_name, "mime_type": r.mime_type,
            "delivered_at": r.delivered_at, "items": LabReportItemSerializer(r.lp_items.all(), many=True).data,
        }
