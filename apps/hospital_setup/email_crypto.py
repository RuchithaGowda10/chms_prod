"""apps/hospital_setup/email_crypto.py

Encrypting a hospital's own SMTP password before it touches the database — reversible (unlike a login
password hash), because sending mail means we must get the real password back, just never store it in
the clear. The key lives only in settings (EMAIL_FIELD_ENCRYPTION_KEY), never in this app's tables.
"""

from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings


def _fernet() -> Fernet:
    return Fernet(settings.EMAIL_FIELD_ENCRYPTION_KEY)


def encrypt_password(plain: str) -> str:
    if not plain:
        return ""
    return _fernet().encrypt(plain.encode()).decode()


def decrypt_password(ciphertext: str) -> str:
    """Raises InvalidToken if the key has since changed, or the value is not something this ever encrypted."""
    if not ciphertext:
        return ""
    return _fernet().decrypt(ciphertext.encode()).decode()


__all__ = ["encrypt_password", "decrypt_password", "InvalidToken"]
