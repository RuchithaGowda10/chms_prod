"""apps/hospital_setup/email_services.py — a hospital's own outgoing mail: building a connection from its
stored settings, and the one test send used to verify them."""

import logging

from django.core.mail import EmailMessage, get_connection
from django.utils import timezone

from apps.hospital_setup.email_crypto import InvalidToken, decrypt_password
from apps.hospital_setup.models import HospitalEmailSettings

logger = logging.getLogger(__name__)


def get_hospital_mail_connection(db):
    """A ready-to-use SMTP connection for this hospital's own mailbox, or None when there's nothing usable yet
    (not configured, or configured but never verified by a successful test send — see HospitalEmailTestView)."""
    settings_row = HospitalEmailSettings.objects.using(db).filter(pk=1).first()
    if not settings_row or not settings_row.is_verified or not settings_row.smtp_host:
        return None
    try:
        password = decrypt_password(settings_row.encrypted_password)
    except InvalidToken:
        logger.error("hospital_email_settings: could not decrypt the stored password for db=%s", db)
        return None
    return get_connection(
        backend="django.core.mail.backends.smtp.EmailBackend",
        host=settings_row.smtp_host, port=settings_row.smtp_port,
        username=settings_row.smtp_username, password=password,
        use_tls=settings_row.use_tls,
    )


def send_test_email(db, to_email: str) -> tuple[bool, str]:
    """Sends one real test message through the hospital's just-saved (not-yet-verified) settings, and records
    the result on the row itself. Returns (success, error_message)."""
    settings_row = HospitalEmailSettings.objects.using(db).filter(pk=1).first()
    if not settings_row or not settings_row.smtp_host:
        return False, "Fill in the SMTP settings first."
    try:
        password = decrypt_password(settings_row.encrypted_password)
    except InvalidToken:
        return False, "The saved password could not be read back. Enter it again."

    try:
        connection = get_connection(
            backend="django.core.mail.backends.smtp.EmailBackend",
            host=settings_row.smtp_host, port=settings_row.smtp_port,
            username=settings_row.smtp_username, password=password,
            use_tls=settings_row.use_tls,
        )
        from_email = f"{settings_row.from_name} <{settings_row.smtp_username}>" if settings_row.from_name else settings_row.smtp_username
        message = EmailMessage(
            subject="Atomwalk HMS — test email",
            body="This is a test email from your hospital's Email Setup page. If you received this, your mail settings work.",
            from_email=from_email, to=[to_email], connection=connection,
        )
        message.send(fail_silently=False)
    except Exception as exc:
        HospitalEmailSettings.objects.using(db).filter(pk=1).update(is_verified=False, last_test_error=str(exc)[:2000])
        return False, str(exc)

    HospitalEmailSettings.objects.using(db).filter(pk=1).update(
        is_verified=True, last_verified_at=timezone.now(), last_test_error="")
    return True, ""
