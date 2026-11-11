from decimal import Decimal

from rest_framework import serializers
from core.api.serializers import PkModelSerializer
from apps.billing.models import ServiceCategory, BillingService, Invoice
from apps.billing.services import lines_of, patient_due, payments_of
from apps.hospital_setup.models import OptionList


class ServiceCategorySerializer(PkModelSerializer):
    list_item_id = serializers.IntegerField(source="pk", read_only=True)
    service_count = serializers.SerializerMethodField()     # how many active services use this category

    class Meta:
        model  = ServiceCategory
        fields = ["list_item_id", "name", "description", "is_active", "sort_order", "service_count"]

    def get_service_count(self, obj):
        return obj.sc_services.filter(is_active=True).count()


class PaymentModeOptionSerializer(PkModelSerializer):
    # `name` is the external field name (source="label")
    list_item_id = serializers.IntegerField(source="pk", read_only=True)
    name = serializers.CharField(source="label")

    class Meta:
        model  = OptionList
        fields = ["list_item_id", "name", "is_active", "is_system", "sort_order"]
        read_only_fields = ["is_system"]


class BillingServiceSerializer(PkModelSerializer):
    """A price-list service; its category is sent and shown by name."""
    category = serializers.SlugRelatedField(slug_field="name", queryset=ServiceCategory.objects.none(), required=False, allow_null=True)

    class Meta:
        model  = BillingService
        fields = ["billing_service_id", "name", "code", "category", "unit_price", "tax_rate", "package_service", "package_uses", "package_valid_days", "is_registration_fee", "is_active"]
        read_only_fields = ["billing_service_id"]

    def __init__(self, *args, db=None, **kwargs):
        super().__init__(*args, **kwargs)
        if db:
            self.fields["category"].queryset = ServiceCategory.objects.using(db)
            self.fields["package_service"].queryset = BillingService.objects.using(db)


class InvoiceItemSerializer(serializers.Serializer):
    """One line on an invoice, as sent when adding it."""
    service     = serializers.PrimaryKeyRelatedField(queryset=BillingService.objects.none(), required=False, allow_null=True)
    description = serializers.CharField(max_length=200, required=False, allow_blank=True)
    quantity    = serializers.IntegerField(min_value=1, max_value=32767, default=1)
    unit_price  = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=Decimal("0"), required=False)
    tax_rate    = serializers.DecimalField(max_digits=5, decimal_places=2, required=False)

    def __init__(self, *args, db=None, **kwargs):
        super().__init__(*args, **kwargs)
        if db:
            self.fields["service"].queryset = BillingService.objects.using(db)


class PaymentSerializer(serializers.Serializer):
    """A payment as sent when recording it."""
    invoice         = serializers.PrimaryKeyRelatedField(queryset=Invoice.objects.none())
    amount          = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0.01"))
    payment_mode    = serializers.CharField(max_length=50)
    transaction_ref = serializers.CharField(max_length=100, required=False, allow_blank=True)

    def __init__(self, *args, db=None, **kwargs):
        super().__init__(*args, **kwargs)
        if db:
            self.fields["invoice"].queryset = Invoice.objects.using(db)


class InvoiceSerializer(PkModelSerializer):
    items    = serializers.SerializerMethodField()
    payments = serializers.SerializerMethodField()
    patient_name = serializers.SerializerMethodField()
    patient_uhid = serializers.SerializerMethodField()
    appointment_id = serializers.UUIDField(read_only=True)
    patient_due = serializers.SerializerMethodField()
    replaces_number = serializers.SerializerMethodField()

    class Meta:
        model  = Invoice
        fields = ["invoice_id", "patient", "patient_name", "patient_uhid", "appointment_id", "branch", "invoice_number", "status",
                  "subtotal", "tax_amount", "discount_amount", "discount_reason", "total_amount", "paid_amount", "payer_name", "payer_amount", "patient_due",
                  "replaces", "replaces_number", "cancel_reason", "notes", "issued_at", "created_at", "items", "payments"]
        read_only_fields = ["invoice_id", "invoice_number", "created_at"]

    def get_patient_due(self, obj):
        return str(patient_due(obj, obj._state.db))

    def get_replaces_number(self, obj):
        return obj.replaces.invoice_number if obj.replaces_id else None

    def get_items(self, obj):
        return lines_of(obj)

    def get_payments(self, obj):
        return payments_of(obj)

    def get_patient_name(self, obj):
        return obj.patient.get_patient_details()["full_name"] if obj.patient_id else None

    def get_patient_uhid(self, obj):
        return obj.patient.uhid if obj.patient_id else None
