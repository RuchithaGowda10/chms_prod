"""apps/hospital_master/db_access.py — a hospital's own database login, with a password its hospital admin chooses.

Until the admin sets a password, a hospital's database is opened with the shared system login (HOSPITAL_DB_USER). When the admin sets one:

  * a login of its own is made for that hospital's database (`hosp_<id>`), allowed to use that database and nothing else;
  * the password the admin chose is put on that login, and kept encrypted (Fernet, with HOSPITAL_DB_SECRET_KEY) so the server can connect;
  * from then on the server opens that hospital's database with that login.

The password is never written to a log, never sent to a screen, and never kept in plain text. The shared system login keeps working for upkeep such as migrations."""
import base64
import hashlib
import logging
import re

from django.conf import settings
from django.db import connections
from django.utils import timezone

logger = logging.getLogger(__name__)

MIN_LENGTH = 12
MAX_LENGTH = 128


class PasswordProblem(ValueError):
    """The password cannot be used; the message says what to change."""


def _fernet():
    from cryptography.fernet import Fernet

    secret = getattr(settings, "HOSPITAL_DB_SECRET_KEY", "") or settings.SECRET_KEY
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(secret.encode("utf8")).digest()))


def encrypt(text):
    return _fernet().encrypt(text.encode("utf8")).decode("ascii")


def decrypt(token):
    return _fernet().decrypt(token.encode("ascii")).decode("utf8")


def check_password_rules(password):
    """Raises PasswordProblem. A database password is typed rarely and guarded for years, so it must be long."""
    if not isinstance(password, str) or len(password) < MIN_LENGTH:
        raise PasswordProblem(f"Use at least {MIN_LENGTH} characters.")
    if len(password) > MAX_LENGTH:
        raise PasswordProblem(f"Use at most {MAX_LENGTH} characters.")
    if password != password.strip():
        raise PasswordProblem("The password cannot start or end with a space.")
    if any(ord(c) < 32 or ord(c) == 127 for c in password):
        raise PasswordProblem("The password cannot contain control characters.")
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        raise PasswordProblem("Use letters and numbers together.")
    if len(set(password)) < 5:
        raise PasswordProblem("That password is too repetitive.")


def login_name(hospital_id):
    return f"hosp_{int(hospital_id)}"


def credentials_for(db_name):
    """(login, password) of a hospital whose admin set its own, else None. Never raises: if the shared database cannot be read, the shared login is used."""
    try:
        from apps.hospital_master.models import HospitalParameters

        row = (HospitalParameters.objects.using("default").filter(hospital__db_name=db_name).exclude(db_login="").exclude(db_password_enc="")
               .values("db_login", "db_password_enc").first())
        if row:
            return row["db_login"], decrypt(row["db_password_enc"])
    except Exception:
        logger.warning("Could not read the database login of %s; the shared login is used.", db_name)
    return None


def status(hospital):
    """What the Settings page shows: whether the hospital has its own login, and since when. Never the password."""
    from apps.hospital_master.models import HospitalParameters

    params = HospitalParameters.objects.using("default").filter(hospital=hospital).first()
    own = bool(params and params.db_login and params.db_password_enc)
    return {"own_login": own, "login": params.db_login if own else "", "set_at": params.db_password_set_at if own else None}


def _system_connection():
    """A superuser connection (autocommit) to the server's maintenance database, used only to make or change a login."""
    from apps.hospital_master.services import _make_db_config

    alias = "_sys_dbaccess"
    config = _make_db_config("postgres")
    config["USER"] = settings.HOSPITAL_DB_CONFIG_TEMPLATE.get("USER", "")           # the shared login, never a hospital's own
    config["PASSWORD"] = settings.HOSPITAL_DB_CONFIG_TEMPLATE.get("PASSWORD", "")
    settings.DATABASES[alias] = config
    conn = connections[alias]
    conn.ensure_connection()
    conn.connection.autocommit = True
    return alias, conn


def _literal(conn, value):
    from psycopg2.extensions import adapt

    adapted = adapt(value)
    adapted.prepare(conn.connection)
    return adapted.getquoted().decode("utf8")


def apply_login(db_name, login, password):
    """The Postgres side: make or change the login, allow it into that one database, and give it what the application needs there."""
    from apps.hospital_master.services import _make_db_config

    alias, conn = _system_connection()
    try:
        with conn.connection.cursor() as cur:
            q = conn.ops.quote_name
            cur.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", [login])
            verb = "ALTER" if cur.fetchone() else "CREATE"
            cur.execute(f"{verb} ROLE {q(login)} LOGIN PASSWORD {_literal(conn, password)}")
            cur.execute(f"REVOKE ALL ON DATABASE {q(db_name)} FROM PUBLIC")
            cur.execute(f"GRANT CONNECT ON DATABASE {q(db_name)} TO {q(login)}")
        inner = "_sys_dbaccess_inner"
        cfg = _make_db_config(db_name)
        cfg["USER"], cfg["PASSWORD"] = settings.HOSPITAL_DB_CONFIG_TEMPLATE.get("USER", ""), settings.HOSPITAL_DB_CONFIG_TEMPLATE.get("PASSWORD", "")
        settings.DATABASES[inner] = cfg
        try:
            ic = connections[inner]
            ic.ensure_connection()
            ic.connection.autocommit = True
            with ic.connection.cursor() as cur:
                q = ic.ops.quote_name
                owner = settings.HOSPITAL_DB_CONFIG_TEMPLATE.get("USER", "")
                cur.execute(f"GRANT USAGE ON SCHEMA public TO {q(login)}")
                cur.execute(f"GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO {q(login)}")
                cur.execute(f"GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO {q(login)}")
                cur.execute(f"ALTER DEFAULT PRIVILEGES FOR ROLE {q(owner)} IN SCHEMA public GRANT ALL ON TABLES TO {q(login)}")
                cur.execute(f"ALTER DEFAULT PRIVILEGES FOR ROLE {q(owner)} IN SCHEMA public GRANT ALL ON SEQUENCES TO {q(login)}")
        finally:
            connections[inner].close()
            del connections[inner]
            settings.DATABASES.pop(inner, None)
    finally:
        connections[alias].close()
        del connections[alias]
        settings.DATABASES.pop(alias, None)


def set_password(hospital, new_password):
    """Make the hospital's own login if it has none, put the chosen password on it, keep it encrypted, and switch the running server over to it."""
    from apps.hospital_master.models import HospitalParameters

    check_password_rules(new_password)
    db_name, login = hospital.db_name, login_name(hospital.pk)
    apply_login(db_name, login, new_password)

    params, _ = HospitalParameters.objects.using("default").get_or_create(hospital=hospital)
    params.db_login = login
    params.db_password_enc = encrypt(new_password)
    params.db_password_set_at = timezone.now()
    params.save(using="default", update_fields=["db_login", "db_password_enc", "db_password_set_at"])

    # switch the running server over: update the registered settings in place so every thread's next connection uses the new login
    registered = settings.DATABASES.get(db_name)
    if registered is not None:
        registered["USER"], registered["PASSWORD"] = login, new_password
        try:
            connections[db_name].close()
        except Exception:
            pass
    return status(hospital)
