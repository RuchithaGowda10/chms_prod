"""apps/hospital_setup/database_access_views.py — the hospital admin's own database login.

    GET  /api/v1/org/database-access/   whether the hospital has its own login and since when (never the password)
    POST /api/v1/org/database-access/   {new_password, confirm_password, current_password} — set or change that login's password

Only a hospital admin may use it, and a change needs the admin's own sign-in password as well, so a left-open screen cannot be used to lock the hospital's data to a new
password. Every change is written to the audit log; the password itself is never logged or returned."""
import logging

from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from core.api.permissions import IsHospitalAdmin
from core.api.response import error, success
from apps.hospital_master import db_access

logger = logging.getLogger(__name__)


class DatabaseAccessView(APIView):
    permission_classes = [IsAuthenticated, IsHospitalAdmin]

    def _hospital(self, request):
        from apps.hospital_master.models import Hospital

        return Hospital.objects.using("default").filter(pk=request.hospital_id).first()

    def get(self, request):
        hospital = self._hospital(request)
        if hospital is None:
            return error("Hospital not found.", status=404)
        return success(data={**db_access.status(hospital), "min_length": db_access.MIN_LENGTH})

    def post(self, request):
        from apps.hospital_setup.compliance_services import log_action
        from apps.hospital_setup.models import StaffUser
        from apps.hospital_setup.staff_services import check_login_password

        hospital = self._hospital(request)
        if hospital is None:
            return error("Hospital not found.", status=404)
        db = request.hospital_db
        new, confirm, current = request.data.get("new_password"), request.data.get("confirm_password"), request.data.get("current_password") or ""

        if not current:
            return error("Enter your own sign-in password to confirm.", errors={"current_password": "Required."})
        staff = StaffUser.objects.using(db).filter(pk=request.user.pk, is_active=True).first()
        if staff is None or not check_login_password(staff, current):
            return error("Your sign-in password is not correct.", errors={"current_password": "Incorrect."})
        if new != confirm:
            return error("The two new passwords do not match.", errors={"confirm_password": "Does not match."})
        try:
            db_access.check_password_rules(new)
        except db_access.PasswordProblem as exc:
            return error(str(exc), errors={"new_password": str(exc)})

        try:
            result = db_access.set_password(hospital, new)
        except Exception:
            logger.exception("Could not set the database password of hospital %s", hospital.pk)
            return error("The database password could not be changed, and nothing was changed. Please try again, or contact support.", status=500)
        log_action(request, db, action="database.password_set", resource_type="Hospital", resource_id=hospital.pk, metadata={"login": result["login"]})
        return success(data=result, message="Database password saved.")
