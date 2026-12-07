"""Hospital database set-up, plan limits and feature defaults."""
import re
import logging
import threading
from django.db import connections
from django.conf import settings
from apps.hospital_setup.models import StaffUser
from apps.hospital_setup.models import Bed, Branch


logger = logging.getLogger(__name__)


def parameters_of(hospital):
    from apps.hospital_master.models import HospitalParameters

    return HospitalParameters.objects.using("default").get_or_create(hospital=hospital)[0]


# Hospital DB Provisioning

def build_hospital_db_name(slug: str) -> str:
    """Convert slug to a safe PostgreSQL DB name."""
    safe = re.sub(r"[^a-z0-9_]", "_", slug.lower())
    return f"{settings.HOSPITAL_DB_PREFIX}hospital_{safe}"
def _make_db_config(name: str, system: bool = False) -> dict:
    """Build a fully-normalised database config dict. `system=True` always uses the platform's own database login, never the hospital's: a hospital's own login
    is deliberately not allowed to create or change tables, so schema changes (migrations) must run as the platform."""
    t = settings.HOSPITAL_DB_CONFIG_TEMPLATE
    own = None
    if name != "postgres" and not system:
        from apps.hospital_master.db_access import credentials_for      # the hospital's own login, if its admin set a password
        own = credentials_for(name)
    return {
        "ENGINE":           t.get("ENGINE", "django.db.backends.postgresql"),
        "NAME":             name,
        "USER":             own[0] if own else t.get("USER", ""),
        "PASSWORD":         own[1] if own else t.get("PASSWORD", ""),
        "HOST":             t.get("HOST", "localhost"),
        "PORT":             t.get("PORT", "5432"),
        "CONN_MAX_AGE":     t.get("CONN_MAX_AGE", 0),
        "CONN_HEALTH_CHECKS": t.get("CONN_HEALTH_CHECKS", False),
        "TIME_ZONE":        t.get("TIME_ZONE", None),
        "OPTIONS":          t.get("OPTIONS", {}),
        "AUTOCOMMIT":       t.get("AUTOCOMMIT", True),
        "ATOMIC_REQUESTS":  t.get("ATOMIC_REQUESTS", False),
        "TEST":             t.get("TEST", {}),
    }
_alias_lock = threading.Lock()
def ensure_hospital_db(db_name):
    """Make sure `db_name` is a configured Django database alias, registering it from the"""
    if db_name in settings.DATABASES:
        return
    with _alias_lock:
        if db_name not in settings.DATABASES:
            settings.DATABASES[db_name] = _make_db_config(db_name)
def resolve_source_hospital_id(db_alias) -> int:
    """Atomwalk id of the hospital whose database `db_alias` is — the value the write-through"""
    from core.db_router import _thread_local
    from apps.hospital_master.models import Hospital

    explicit = getattr(_thread_local, "hospital_id", 0)
    if explicit:
        return explicit
    if not db_alias:
        return 0
    return Hospital.objects.using("default").filter(db_name=db_alias).values_list("pk", flat=True).first() or 0
def create_hospital_database(db_name: str):
    """Create a new PostgreSQL database for a hospital."""
    sys_db_config = _make_db_config("postgres")

    conn_alias = f"_sys_{db_name}"
    settings.DATABASES[conn_alias] = sys_db_config

    try:
        conn = connections[conn_alias]
        conn.ensure_connection()
        # autocommit required for CREATE DATABASE / DROP DATABASE
        conn.connection.autocommit = True
        with conn.connection.cursor() as cursor:
            cursor.execute(
                "SELECT 1 FROM pg_database WHERE datname = %s", [db_name]
            )
            if cursor.fetchone():
                logger.warning(
                    "Hospital database already exists: %s — dropping stale "
                    "copy before recreating (leftover from a prior failed "
                    "provisioning attempt).",
                    db_name,
                )
                # Terminate any lingering connections first, same as
                cursor.execute(
                    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                    "WHERE datname = %s AND pid <> pg_backend_pid()", [db_name]
                )
                cursor.execute(f'DROP DATABASE IF EXISTS "{db_name}"')
            cursor.execute(f'CREATE DATABASE "{db_name}"')
            logger.info("Created hospital database: %s", db_name)
    finally:
        connections[conn_alias].close()
        del settings.DATABASES[conn_alias]
def drop_hospital_database(db_name: str):
    """Drop a hospital's PostgreSQL database — used to clean up after a failed"""
    sys_db_config = _make_db_config("postgres")
    conn_alias = f"_sys_drop_{db_name}"
    settings.DATABASES[conn_alias] = sys_db_config

    try:
        conn = connections[conn_alias]
        conn.ensure_connection()
        conn.connection.autocommit = True
        with conn.connection.cursor() as cursor:
            # Terminate any lingering connections to the target DB first —
            cursor.execute(
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                "WHERE datname = %s AND pid <> pg_backend_pid()", [db_name]
            )
            cursor.execute(f'DROP DATABASE IF EXISTS "{db_name}"')
            logger.info("Dropped hospital database: %s", db_name)
    except Exception as exc:
        logger.error("Could not drop hospital database %s during cleanup: %s", db_name, exc)
    finally:
        if db_name in settings.DATABASES:
            try:
                connections[db_name].close()
            except Exception:
                pass
            del settings.DATABASES[db_name]
        connections[conn_alias].close()
        del settings.DATABASES[conn_alias]
def run_hospital_migrations(db_name: str):
    """Run Django migrations for hospital apps against the new hospital DB."""
    from django.core.management import call_command

    # Ensure DB is registered with all required keys
    ensure_hospital_db(db_name)

    # Run all migrations against the hospital DB, as the platform and not as the hospital's own (restricted) login. Tables made this way are granted to the
    # hospital's login by the default privileges set when its login was created (see db_access).
    alias = f"_migrate_{db_name}"
    with _alias_lock:
        settings.DATABASES[alias] = _make_db_config(db_name, system=True)
    try:
        call_command("migrate", database=alias, verbosity=1, interactive=False)
    finally:
        connections[alias].close()
    logger.info("Migrations complete for hospital DB: %s", db_name)


logger = logging.getLogger(__name__)
LIMIT_LABELS = {
    "users":    ("user", "users"),
    "branches": ("branch", "branches"),
    "beds":     ("bed", "beds"),
}
LIMIT_FIELDS = {"users": "max_users", "branches": "max_branches", "beds": "max_beds"}


def get_usage_counts(db_name):
    """Live counts from one hospital's own database: {users, branches, beds}. Users are the active staff logins, the hospital admin included."""
    users = StaffUser.objects.using(db_name).filter(is_active=True).count()
    branches = Branch.objects.using(db_name).filter(is_active=True).count()
    beds = Bed.objects.using(db_name).filter(is_active=True).count()
    return {"users": users, "branches": branches, "beds": beds}


class LimitCheckFailed(Exception):
    """Raised by check_limit() — carries a user-facing message and HTTP status."""
    def __init__(self, message, status=403):
        super().__init__(message)
        self.message = message
        self.status = status


def subscription_of(hospital_id):
    """The hospital's subscription row, or None."""
    from apps.hospital_master.models import Subscription
    return Subscription.objects.using("default").filter(hospital_id=hospital_id).first()


def ipd_enabled(hospital_id):
    """Whether the hospital's licence includes IPD."""
    sub = subscription_of(hospital_id)
    return bool(sub and sub.ipd_enabled)


def check_limit(hospital, db_name, resource, increment=1):
    """Raises LimitCheckFailed if adding `increment` more of `resource` ("users", "branches" or "beds") would pass the hospital's licence."""
    sub = subscription_of(hospital.pk)
    if sub is None:
        logger.error("check_limit: no Subscription for hospital_id=%s", hospital.pk)
        raise LimitCheckFailed("Unable to verify your licence right now. Please try again shortly.", status=503)
    if resource == "beds" and not sub.ipd_enabled:
        raise LimitCheckFailed("IPD is not included in this hospital's licence.", status=403)

    limit = getattr(sub, LIMIT_FIELDS[resource])
    try:
        usage = get_usage_counts(db_name)
    except Exception as exc:
        logger.error("check_limit: usage count failed for %s (%s): %s", db_name, resource, exc)
        raise LimitCheckFailed("Unable to verify your current usage right now. Please try again shortly.", status=503)

    if usage[resource] + increment > limit:
        one, many = LIMIT_LABELS[resource]
        raise LimitCheckFailed(
            f"{many.capitalize()} limit reached: this hospital's licence allows {limit} {one if limit == 1 else many}. "
            "Contact Atomwalk support to raise it.", status=403)
