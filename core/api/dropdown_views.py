"""core/api/dropdown_views.py — the generic list/add and rename/remove views for a hospital's editable dropdowns.

Each concrete view names the `model` that holds the list (service_category, option_list, room_type, appointment_type) and, for option_list that keeps several
lists in one table, the `list_type` to show. A row has is_active and sort_order; value, label and is_system are on every list but service_category (name only)."""

from django.db.models import ProtectedError
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from core.api.permissions import IsHospitalAdmin, IsHospitalStaff
from core.api.response import created, error, not_found, success


# ── Configurable dropdown lists ──────────────────────────────────────────────

class DropdownListCreateView(APIView):
    model = None
    list_type = None          # only for a model that keeps several lists (option_list)
    serializer_class = None
    identity_field = "label"
    model_field = "label"     # the column identity_field actually maps to

    def _rows(self, request):
        rows = self.model.objects.using(request.hospital_db)
        return rows.filter(list_type=self.list_type) if self.list_type else rows.all()

    def get_permissions(self):
        if self.request.method == "GET":
            return [IsAuthenticated(), IsHospitalStaff()]
        return [IsAuthenticated(), IsHospitalAdmin()]

    def get(self, request):
        qs = self._rows(request)
        # ?all=1 — used by the hospital-admin Billing Setup screen so it can
        if request.query_params.get("all") == "1":
            from core.api.permissions import IsHospitalAdmin as _IsHospitalAdmin
            if not _IsHospitalAdmin().has_permission(request, self):
                return error("Only hospital admins can view inactive entries.", status=403)
        else:
            qs = qs.filter(is_active=True)
        return success(data=self.serializer_class(qs, many=True).data)

    def post(self, request):
        s = self.serializer_class(data=request.data)
        if not s.is_valid():
            return error("Validation error.", errors=s.errors)
        data = dict(s.validated_data)
        # For the list types with no distinct "value" concept
        has_value = any(f.name == "value" for f in self.model._meta.fields)
        if has_value and "value" not in data:
            data["value"] = data.get("label", "")
        if has_value and len(data["value"]) > self.model._meta.get_field("value").max_length:
            return error(f"The name can be at most {self.model._meta.get_field('value').max_length} characters.", errors={self.identity_field: "Too long."})
        if self._rows(request).filter(**{self.model_field: data.get(self.model_field)}).exists():
            return error("This value already exists.", errors={self.identity_field: "Already in use."})
        extra = {"list_type": self.list_type} if self.list_type else {}
        if any(f.name == "is_system" for f in self.model._meta.fields):
            extra["is_system"] = False
        obj = self.model(**extra, **data)
        obj.save(using=request.hospital_db)
        return created(data=self.serializer_class(obj).data, message="Added.")


class DropdownDetailView(APIView):
    permission_classes = [IsAuthenticated, IsHospitalAdmin]
    model = None
    list_type = None
    serializer_class = None
    identity_field = "label"
    model_field = "label"
    # InvoiceStatusOption's system rows have real backend logic tied to
    system_can_deactivate = False

    def _get(self, request, pk):
        rows = self.model.objects.using(request.hospital_db)
        try:
            return rows.get(pk=pk, list_type=self.list_type) if self.list_type else rows.get(pk=pk)
        except self.model.DoesNotExist:
            return None

    def patch(self, request, pk):
        obj = self._get(request, pk)
        if not obj:
            return not_found("Not found.")
        is_system = getattr(obj, "is_system", False)
        if is_system and self.identity_field in request.data \
                and request.data[self.identity_field] != getattr(obj, self.model_field):
            return error(f"This is a system value — its {self.identity_field} can't be changed, only its label/active state.")
        if is_system and request.data.get("is_active") is False and not self.system_can_deactivate:
            return error("System values can't be deactivated — the backend relies on them.")
        s = self.serializer_class(obj, data=request.data, partial=True)
        if not s.is_valid():
            return error("Validation error.", errors=s.errors)
        for attr, val in s.validated_data.items():
            setattr(obj, attr, val)
        # Keep value in sync with label for the list types that have
        if self.model_field == "label" and "label" in s.validated_data and hasattr(obj, "value"):
            obj.value = s.validated_data["label"]
        obj.save(using=request.hospital_db)
        return success(data=self.serializer_class(obj).data, message="Updated.")

    def delete(self, request, pk):
        obj = self._get(request, pk)
        if not obj:
            return not_found("Not found.")
        if getattr(obj, "is_system", False):
            return error("System values can't be removed — deactivate a custom one you added instead.")
        try:
            obj.delete(using=request.hospital_db)
        except ProtectedError:
            return error("This is in use, so it can't be removed. Turn it off instead.")
        return success(message="Removed.")
