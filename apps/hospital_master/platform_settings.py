"""apps/hospital_master/platform_settings.py — platform-wide settings the platform administrator edits in the app.

The privacy contact (who patients write to about their data) is kept here. Until the administrator saves one, the values in the environment file
(GRIEVANCE_OFFICER_NAME / _EMAIL / _PHONE) are used, so a deployment that already set them keeps working."""
import logging

from django.conf import settings
from django.db import DatabaseError, transaction

from apps.hospital_master.models import PlatformSetting

logger = logging.getLogger(__name__)

PRIVACY_CONTACT = "privacy_contact"
_FIELDS = ("name", "email", "phone")


def get_privacy_contact():
    """{name, email, phone}: what the administrator saved, else the environment's values (each may be blank)."""
    try:
        with transaction.atomic(using="default"):          # a savepoint: a failed query must not spoil the caller's transaction
            row = PlatformSetting.objects.using("default").filter(key=PRIVACY_CONTACT).first()
    except DatabaseError:                    # the table is not there yet (migration not applied): a missing contact must never stop a patient signing
        logger.warning("platform_setting table is missing: using the environment's privacy contact")
        row = None
    if row is not None:
        return {f: str((row.value or {}).get(f, "")) for f in _FIELDS}
    return {"name": settings.GRIEVANCE_OFFICER_NAME, "email": settings.GRIEVANCE_OFFICER_EMAIL, "phone": settings.GRIEVANCE_OFFICER_PHONE}


def set_privacy_contact(name, email, phone):
    PlatformSetting.objects.using("default").update_or_create(key=PRIVACY_CONTACT, defaults={"value": {"name": name, "email": email, "phone": phone}})
    return get_privacy_contact()


# ── retention (DPDP section 8(7)): how long each kind of platform record is kept ───────────────────────────────────────────
RETENTION = "retention"


def get_retention():
    """{periods: {kind: years}, mode: "report" | "erase"}. No row, or a missing table: nothing set and report-only, so nothing is ever erased by accident."""
    try:
        with transaction.atomic(using="default"):
            row = PlatformSetting.objects.using("default").filter(key=RETENTION).first()
    except DatabaseError:
        row = None
    value = (row.value if row else None) or {}
    return {"periods": value.get("periods") or {}, "mode": "erase" if value.get("mode") == "erase" else "report"}


def set_retention(periods, mode):
    PlatformSetting.objects.using("default").update_or_create(key=RETENTION, defaults={"value": {"periods": periods, "mode": "erase" if mode == "erase" else "report"}})
    return get_retention()
