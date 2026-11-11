"""core/auth/sessions.py — one row per sign-in (apps.hospital_master.UserSession), kept in the shared database for staff, patients and platform users alike.

The refresh token carries the row's id as `sid` and a fresh `jti` each time it is used. Using a refresh token that is no longer the current one signals a copied
token, so the whole session ends. Two browser tabs that refresh together are tolerated for a few seconds."""
import secrets
from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from apps.hospital_master.models import UserSession

GRACE = timedelta(seconds=30)


class SessionEnded(Exception):
    """The refresh token cannot be used any more; the message is shown to the user."""


def account_of(payload):
    """('ST'|'PT'|'PL', id) for the account a token payload belongs to."""
    if payload.get("is_platform"):
        kind = "PL"
    elif payload.get("role") == "patient":
        kind = "PT"
    else:
        kind = "ST"
    return kind, str(payload.get("user_id"))


def start(payload):
    """Open a session for a fresh sign-in. Returns (payload with `sid`, the first refresh jti)."""
    kind, account_id = account_of(payload)
    jti = secrets.token_hex(16)
    row = UserSession.objects.using("default").create(account_type=kind, account_id=account_id, refresh_jti=jti)
    return {**payload, "sid": str(row.session_id)}, jti


def rotate(payload):
    """Check the session behind a refresh token and move it on. Returns (payload with `sid`, the jti for the new refresh token)."""
    sid, presented = payload.get("sid"), payload.get("jti")
    if not sid:                       # a token from before sessions existed: open one now
        return start(payload)
    new_jti = secrets.token_hex(16)
    now = timezone.now()
    with transaction.atomic(using="default"):
        row = UserSession.objects.using("default").select_for_update().filter(pk=sid).first()
        if row is None or row.revoked_at:
            raise SessionEnded("This session has ended. Please log in again.")
        if row.refresh_jti == presented:
            row.prev_jti, row.refresh_jti, row.rotated_at = presented, new_jti, now
            row.save(using="default", update_fields=["prev_jti", "refresh_jti", "rotated_at"])
            return payload, new_jti
        if row.prev_jti == presented and row.rotated_at and now - row.rotated_at <= GRACE:
            return payload, row.refresh_jti          # a second tab refreshing with the token just replaced
        row.revoked_at, row.revoked_reason = now, UserSession.REVOKED_REUSE
        row.save(using="default", update_fields=["revoked_at", "revoked_reason"])
    raise SessionEnded("This session has ended. Please log in again.")


def end(sid, reason=UserSession.REVOKED_LOGOUT):
    """Sign one device out."""
    if sid:
        UserSession.objects.using("default").filter(pk=sid, revoked_at__isnull=True).update(revoked_at=timezone.now(), revoked_reason=reason)


def end_all(user):
    """Sign every device of this account out."""
    kind, account_id = account_of({"user_id": user.pk, "role": user.role, "is_platform": user.is_platform})
    return UserSession.objects.using("default").filter(account_type=kind, account_id=account_id, revoked_at__isnull=True).update(
        revoked_at=timezone.now(), revoked_reason=UserSession.REVOKED_ALL)
