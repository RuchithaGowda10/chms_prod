"""apps/hospital_master/platform_views.py"""

from django.conf import settings
import re
import logging
from django.utils import timezone

from django.utils.text import slugify
from rest_framework.views import APIView
from rest_framework.permissions import IsAuthenticated

from core.api.permissions import IsPlatformAdmin
from core.api.response import success, created, error, not_found
from core.api.pagination import paginate_list
from apps.hospital_master.models import Hospital, Subscription, HospitalAuditLog
from apps.hospital_master.services import create_hospital_database, run_hospital_migrations, drop_hospital_database
from apps.hospital_master.services import get_usage_counts
from apps.hospital_master.services import parameters_of
from apps.hospital_setup.models import DEMO_PASSWORD, INITIAL_PASSWORD, StaffUser
from apps.hospital_setup.rbac import ROLE_LABELS, acts_as_q, api_role, resolve_acts_as, role_q, system_role
from apps.hospital_setup.staff_services import attach_logins, create_staff, last_logins, set_login_password
from apps.hospital_setup.models import Branch
from apps.hospital_master.models import GlobalStaffUserIndexCatalog as StaffMobileIndex

logger = logging.getLogger(__name__)


def _teardown_failed_hospital(hospital):
    """Roll back a partially-provisioned hospital (see HospitalListCreateView.post"""
    Subscription.objects.filter(hospital=hospital).delete()
    hospital.delete()


def _hospital_to_dict(hospital):
    try:
        sub = Subscription.objects.get(hospital=hospital)
        subscription = {
            "status": sub.status,
            "max_users": sub.max_users,
            "max_branches": sub.max_branches,
            "ipd_enabled": sub.ipd_enabled,
            "max_beds": sub.max_beds,
        }
    except Subscription.DoesNotExist:
        subscription = None

    return {
        "hospital_id": hospital.pk,
        "name":       hospital.name,
        "hospital_code":  hospital.hospital_code,
        "db_name":    hospital.db_name,
        "city":       hospital.city,
        "state":      hospital.state,
        "gstin":      hospital.gstin,
        "accreditations": parameters_of(hospital).accreditations,
        "about":      parameters_of(hospital).about,
        "latitude":   parameters_of(hospital).latitude,
        "longitude":  parameters_of(hospital).longitude,
        "is_active":  hospital.is_active,
        "created_at": hospital.created_at.isoformat(),
        "subscription": subscription,
    }


def _usage_counts(hospital):
    """Live users / branches / beds counts from the hospital's own database, shown against its licence."""
    try:
        return get_usage_counts(hospital.db_name)
    except Exception as exc:
        logger.warning("Usage count failed for %s: %s", hospital.db_name, exc)
        return {"users": None, "branches": None, "beds": None}


def _licence_from(d, current=None):
    """The licence in a create or edit request: ({max_users, max_branches, ipd_enabled, max_beds}, None) or (None, error response). Fields not
    sent keep `current`'s values; on create users are required."""
    def number(key, default):
        if key not in d or d.get(key) in (None, ""):
            return default
        try:
            return int(d.get(key))
        except (TypeError, ValueError):
            return "bad"

    out = {
        "max_users": number("max_users", current.max_users if current else None),
        "max_branches": number("max_branches", current.max_branches if current else 1),
        "ipd_enabled": (str(d.get("ipd_enabled")).lower() in ("1", "true", "yes", "on")) if "ipd_enabled" in d else (current.ipd_enabled if current else False),
        "max_beds": number("max_beds", current.max_beds if current else 0),
    }
    if out["max_users"] is None:
        return None, error("Enter how many users the hospital may have.", errors={"max_users": "Required."})
    for key, label in (("max_users", "Users"), ("max_branches", "Branches"), ("max_beds", "Beds")):
        if out[key] == "bad" or out[key] < 0:
            return None, error(f"{label} must be a whole number.", errors={key: "Invalid."})
    if out["max_users"] < 1 or out["max_branches"] < 1:
        return None, error("Users and branches must be at least 1.", errors={"max_users": "At least 1."})
    if out["ipd_enabled"] and out["max_beds"] < 1:
        return None, error("Enter the number of beds for an IPD-inclusive hospital.", errors={"max_beds": "Required with IPD."})
    if not out["ipd_enabled"]:
        out["max_beds"] = 0
    return out, None


def _licence_text(licence):
    return (f"{licence['max_users']} users, {licence['max_branches']} branches, "
            + (f"IPD with {licence['max_beds']} beds" if licence["ipd_enabled"] else "OPD only"))


def _log_change(hospital, action, before, after, actor_email):
    HospitalAuditLog.objects.create(
        hospital=hospital, action=action,
        before_value=str(before) if before is not None else "",
        after_value=str(after) if after is not None else "",
        actor_email=actor_email or "",
    )


class HospitalListCreateView(APIView):
    """GET  /api/v1/platform/hospitals/  — list all hospitals"""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def get(self, request):
        search = (request.query_params.get("search") or "").strip()
        ipd_filter = (request.query_params.get("ipd") or "").strip()            # "on" / "off"
        status_filter = (request.query_params.get("status") or "").strip()

        hospitals = Hospital.objects.all().order_by("-created_at")
        if search:
            hospitals = hospitals.filter(name__icontains=search) | hospitals.filter(city__icontains=search)
            hospitals = hospitals.order_by("-created_at")

        # Stats are computed over the full search-matched set (before the IPD / status filters)
        all_matching = list(hospitals)
        ipd_counts = {"on": 0, "off": 0}
        status_counts = {}
        subs_by_hospital = {}
        for t in all_matching:
            try:
                sub = Subscription.objects.get(hospital=t)
                subs_by_hospital[t.pk] = sub
                ipd_counts["on" if sub.ipd_enabled else "off"] += 1
                status_counts[sub.status] = status_counts.get(sub.status, 0) + 1
            except Subscription.DoesNotExist:
                pass
        stats = {
            "total": len(all_matching),
            "active": sum(1 for t in all_matching if t.is_active),
            "ipd": ipd_counts,
            "statuses": status_counts,
        }

        if ipd_filter in ("on", "off"):
            hospitals = [t for t in all_matching
                       if subs_by_hospital.get(t.pk) and subs_by_hospital[t.pk].ipd_enabled == (ipd_filter == "on")]
        if status_filter:
            base = hospitals if ipd_filter in ("on", "off") else all_matching
            hospitals = [t for t in base
                       if subs_by_hospital.get(t.pk) and subs_by_hospital[t.pk].status == status_filter]
        if ipd_filter not in ("on", "off") and not status_filter:
            hospitals = all_matching

        page_items, meta = paginate_list(request, hospitals)
        results = []
        for t in page_items:
            row = _hospital_to_dict(t)
            row["usage"] = _usage_counts(t)
            results.append(row)
        return success(data={
            "results": results,
            "pagination": meta,
            "stats": stats,
        })

    def post(self, request):
        d = request.data

        # ── Validate required fields ─────────────────────────────────────────
        name = (d.get("name") or "").strip()
        if not name:
            return error("Hospital name is required.", errors={"name": "Required."})

        admin_mobile = (d.get("admin_mobile") or "").strip()
        if not admin_mobile:
            return error("Admin mobile number is required.", errors={"admin_mobile": "Required."})
        if not re.match(r"^\d{10}$", admin_mobile):
            return error("Enter a valid 10-digit mobile number.", errors={"admin_mobile": "Invalid format."})

        # A mobile number already routed to another hospital must not be
        if StaffMobileIndex.objects.using("default").filter(mobile=admin_mobile).exists():
            return error(
                f"Mobile number {admin_mobile} is already registered at another hospital.",
                errors={"admin_mobile": "Already in use."},
            )

        admin_email = (d.get("admin_email") or "").strip()
        if not admin_email:
            return error("Admin email is required.", errors={"admin_email": "Required."})
        if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", admin_email):
            return error("Enter a valid email address.", errors={"admin_email": "Invalid format."})
        from core.validation import validate_email_domain
        email_ok, email_reason = validate_email_domain(admin_email)
        if not email_ok:
            return error(email_reason, errors={"admin_email": email_reason})
        # The sign-in catalog keeps e-mails unique across all hospitals; catch a clash here, before anything is created.
        if StaffMobileIndex.objects.using("default").filter(email__iexact=admin_email).exists():
            return error(
                f"Email {admin_email} is already registered at another hospital.",
                errors={"admin_email": "Already in use."},
            )

        # A solo practitioner runs everything from one login (the "all" role); otherwise the first user is the hospital admin.
        solo = str(d.get("solo_practitioner", "")).lower() in ("1", "true", "yes", "on")
        admin_first_name = (d.get("admin_first_name") or "").strip()[:150] or "Hospital"
        admin_last_name = (d.get("admin_last_name") or "").strip()[:150] or ("" if solo and d.get("admin_first_name") else "Admin")

        licence, problem = _licence_from(d)
        if problem:
            return problem

        # ── Derive hospital_code and db_name ─────────────────────────────────────
        hospital_code = (d.get("hospital_code") or slugify(name)).strip().lower()[:20]
        db_name = settings.HOSPITAL_DB_PREFIX + hospital_code.replace("-", "_")

        city  = (d.get("city") or "").strip()
        state = (d.get("state") or "").strip()
        gstin = (d.get("gstin") or "").strip()

        # ── Uniqueness checks ─────────────────────────────────────────────────
        if Hospital.objects.filter(hospital_code=hospital_code).exists():
            return error(f"Hospital code '{hospital_code}' is already taken.",
                         errors={"hospital_code": "Already exists."})
        if Hospital.objects.filter(db_name=db_name).exists():
            return error(f"DB name '{db_name}' conflicts with an existing hospital.",
                         errors={"hospital_code": "Already exists."})

        # ── Step 1: Create Hospital record ──────────────────────────────────────
        hospital = Hospital.objects.create(
            name=name, hospital_code=hospital_code, db_name=db_name,
            city=city, state=state, gstin=gstin, is_active=True,
        )
        logger.info("Hospital created: %s (id=%s)", name, hospital.pk)

        # ── Step 2: Create Subscription ───────────────────────────────────────
        Subscription.objects.create(hospital=hospital, status="active", **licence)

        # ── Step 3: Provision PostgreSQL database ─────────────────────────────
        try:
            create_hospital_database(db_name)
        except Exception as exc:
            _teardown_failed_hospital(hospital)
            logger.error("DB creation failed for %s: %s", db_name, exc)
            return error(f"Failed to create hospital database: {exc}", status=500)

        # ── Step 4: Run migrations ─────────────────────────────────────────────
        try:
            run_hospital_migrations(db_name)
        except Exception as exc:
            logger.error("Migrations failed for %s: %s", db_name, exc)
            # Unlike the DB-creation failure above, this step runs against a
            drop_hospital_database(db_name)
            _teardown_failed_hospital(hospital)
            return error(f"Database setup failed: {exc}", status=500)

        # ── Step 5: Create hospital_admin StaffUser ────────────────────────────
        temp_password = INITIAL_PASSWORD
        admin_employee_id = None
        email_sent = False
        try:
            from apps.hospital_setup.staff_services import next_employee_id
            admin_staff = create_staff(
                db_name, hospital.pk, "all" if solo else "hospital_admin",
                phone=admin_mobile, email=admin_email, employee_id=next_employee_id(db_name),
                first_name=admin_first_name, last_name=admin_last_name,
            )
            set_login_password(admin_staff, temp_password)
            admin_employee_id = admin_staff.employee_id
            logger.info("hospital_admin created and indexed for hospital %s", hospital_code)

            # Email is the only place the raw temp password goes — the
            from core.messaging import send_hospital_provisioned_email
            email_sent = send_hospital_provisioned_email(
                to=admin_email, hospital_name=name, hospital_code=hospital_code,
                employee_id=admin_employee_id, admin_mobile=admin_mobile,
                temp_password=temp_password,
            )
        except Exception as exc:
            # A hospital with no admin can't be signed in to or fixed from the app, so undo it all rather than leave it half-made.
            logger.exception("Admin creation failed for %s", hospital_code)
            from django.contrib.auth.models import User
            leftovers = list(StaffUser.objects.using(db_name).values_list("user_id", flat=True))
            User.objects.using("default").filter(username__in=[str(u) for u in leftovers]).delete()
            drop_hospital_database(db_name)
            _teardown_failed_hospital(hospital)
            return error(f"Failed to create the hospital admin: {exc}", status=500)

        _log_change(hospital, "created", "", _licence_text(licence), getattr(request.user, "email", "") or "")

        response_data = {
            **_hospital_to_dict(hospital),
            "credentials": {
                "hospital_code":     hospital_code,
                "admin_email":   admin_email,
                "admin_mobile":  admin_mobile,
                "employee_id":   admin_employee_id,
                "temp_password": temp_password,
                "email_sent":    email_sent,
                "note": (
                    (f"A login email with the temporary password was sent to {admin_email}. "
                     if email_sent else
                     "We couldn't send the login email automatically — share the "
                     "temporary password below with the hospital admin directly. ")
                    + "They should change the password on first login. Mobile + "
                    "password is enough to log in — the Employee ID + Hospital "
                    "Code is an alternative if they'd rather not use their "
                    "mobile number."
                ),
            },
        }

        return created(data=response_data,
                       message=f"Hospital '{name}' provisioned successfully.")


class HospitalDetailView(APIView):
    """GET   /api/v1/platform/hospitals/{id}/ — hospital detail"""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def _get_hospital(self, pk):
        try:
            return Hospital.objects.get(pk=pk)
        except Hospital.DoesNotExist:
            return None

    def get(self, request, pk):
        hospital = self._get_hospital(pk)
        if not hospital:
            return not_found("Hospital not found.")
        data = _hospital_to_dict(hospital)
        data["usage"] = _usage_counts(hospital)
        return success(data=data)

    def patch(self, request, pk):
        hospital = self._get_hospital(pk)
        if not hospital:
            return not_found("Hospital not found.")

        d = request.data
        updated_fields = []
        actor_email = getattr(request.user, "email", "") or ""

        # ── Hospital Code (hospital_code) — separate from the plain profile
        if "hospital_code" in d:
            new_hospital_code = slugify((d["hospital_code"] or "").strip())
            if not new_hospital_code:
                return error("Hospital Code is required.", errors={"hospital_code": "Required."})
            if not re.match(r"^[a-z0-9-]+$", new_hospital_code):
                return error("Hospital Code can only contain lowercase letters, numbers, and hyphens.",
                             errors={"hospital_code": "Invalid format."})
            if Hospital.objects.exclude(pk=hospital.pk).filter(hospital_code=new_hospital_code).exists():
                return error(f"Hospital Code '{new_hospital_code}' is already taken.",
                             errors={"hospital_code": "Already exists."})
            before_hospital_code = hospital.hospital_code
            hospital.hospital_code = new_hospital_code
            hospital.save(update_fields=["hospital_code"])
            updated_fields.append("hospital_code")
            if before_hospital_code != new_hospital_code:
                _log_change(hospital, "code_change", before_hospital_code, new_hospital_code, actor_email)

        # ── Profile fields — plain edits, no audit-log entry (that's reserved
        params = parameters_of(hospital)
        profile_updated = []
        for field in ["name", "city", "state", "gstin"]:
            if field in d:
                setattr(hospital, field, (d[field] or "").strip())
                profile_updated.append(field)
        if profile_updated:
            hospital.save(update_fields=profile_updated)
        parameter_updated = []
        for field in ["accreditations", "about"]:
            if field in d:
                setattr(params, field, (d[field] or "").strip() if field != "about" else (d[field] or ""))
                parameter_updated.append(field)
        if parameter_updated:
            params.save(update_fields=parameter_updated)
        if profile_updated or parameter_updated:
            updated_fields.append("profile")

        # ── Coordinates — power the patient app's "hospitals near me"
        geo_updated = []
        if "latitude" in d or "longitude" in d:
            for field, lo, hi in (("latitude", -90, 90), ("longitude", -180, 180)):
                if field not in d:
                    continue
                raw = d[field]
                if raw in (None, ""):
                    setattr(params, field, None)
                    geo_updated.append(field)
                    continue
                try:
                    value = float(raw)
                except (TypeError, ValueError):
                    return error(f"{field.capitalize()} must be a number.", errors={field: "Invalid number."})
                if not (lo <= value <= hi):
                    return error(f"{field.capitalize()} must be between {lo} and {hi}.", errors={field: "Out of range."})
                setattr(params, field, value)
                geo_updated.append(field)
        if geo_updated:
            params.save(update_fields=geo_updated)
            updated_fields.append("coordinates")

        if "is_active" in d:
            before = hospital.is_active
            if bool(d["is_active"]) and not before:
                # a suspended hospital missed the migrations run since (migrate_hospitals covers active ones only): bring it up to date first
                from apps.hospital_master.services import ensure_hospital_db, run_hospital_migrations
                try:
                    ensure_hospital_db(hospital.db_name)
                    run_hospital_migrations(hospital.db_name)
                except Exception:
                    logger.exception("could not migrate %s on reactivation", hospital.db_name)
                    return error("The hospital's database could not be brought up to date, so it was not switched on. Try again or check the server log.",
                                 status=500)
            hospital.is_active = bool(d["is_active"])
            hospital.save(update_fields=["is_active"])
            updated_fields.append("is_active")
            _log_change(hospital, "active_change",
                        "Active" if before else "Suspended",
                        "Active" if hospital.is_active else "Suspended",
                        actor_email)

        # The licence: users, branches, IPD and beds. It cannot go below what the hospital already uses.
        if any(k in d for k in ("max_users", "max_branches", "ipd_enabled", "max_beds")):
            sub = Subscription.objects.filter(hospital=hospital).first()
            licence, problem = _licence_from(d, current=sub)
            if problem:
                return problem
            usage = _usage_counts(hospital)
            for key, used_key, label in (("max_users", "users", "users"), ("max_branches", "branches", "branches"), ("max_beds", "beds", "beds")):
                used = usage.get(used_key)
                if used and licence[key] < used and (key != "max_beds" or licence["ipd_enabled"]):
                    return error(f"The hospital already has {used} active {label}; the licence cannot be set below that.", errors={key: "Below current use."})
            before = sub and {"max_users": sub.max_users, "max_branches": sub.max_branches, "ipd_enabled": sub.ipd_enabled, "max_beds": sub.max_beds}
            if sub is None:
                sub = Subscription.objects.create(hospital=hospital, status="active", **licence)
            else:
                for k, v in licence.items():
                    setattr(sub, k, v)
                sub.save()
            updated_fields.append("licence")
            if before is None or before["ipd_enabled"] != licence["ipd_enabled"]:
                _log_change(hospital, "ipd_change", "On" if before and before["ipd_enabled"] else "Off",
                            "On" if licence["ipd_enabled"] else "Off", actor_email)
            if before is None or any(before[k] != licence[k] for k in ("max_users", "max_branches", "max_beds")):
                _log_change(hospital, "limits_change", _licence_text(before) if before else "", _licence_text(licence), actor_email)

        # Manually move a hospital through the subscription lifecycle — e.g.
        new_status = d.get("status")
        if new_status:
            valid_statuses = dict(Subscription.STATUS_CHOICES)
            if new_status not in valid_statuses:
                return error(f"Invalid status. Choose: {', '.join(valid_statuses)}")
            try:
                sub = Subscription.objects.get(hospital=hospital)
            except Subscription.DoesNotExist:
                return error("This hospital has no subscription record yet — set its licence first.")
            before_status = sub.status
            sub.status = new_status
            sub.save(update_fields=["status"])
            updated_fields.append("status")
            _log_change(hospital, "status_change", before_status, new_status, actor_email)

        return success(data=_hospital_to_dict(hospital),
                       message=f"Updated: {', '.join(updated_fields) or 'nothing'}.")


class HospitalAuditLogView(APIView):
    """GET /api/v1/platform/hospitals/{id}/audit-log/ — history of licence, IPD, status, active and code changes."""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def get(self, request, pk):
        try:
            hospital = Hospital.objects.get(pk=pk)
        except Hospital.DoesNotExist:
            return not_found("Hospital not found.")

        logs = HospitalAuditLog.objects.filter(hospital=hospital)[:100]
        return success(data=[{
            "hospital_audit_log_id": log.pk,
            "action": log.action,
            "action_label": dict(HospitalAuditLog.ACTION_CHOICES).get(log.action, log.action),
            "before_value": log.before_value,
            "after_value": log.after_value,
            "actor_email": log.actor_email,
            "created_at": log.created_at.isoformat(),
        } for log in logs])


class PlatformStatsView(APIView):
    """GET /api/v1/platform/stats/ — platform-wide usage metrics for the"""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def get(self, request):
        from apps.hospital_patients.models import HospitalPatient
        from apps.opd.models import Appointment

        hospitals = list(Hospital.objects.all())
        today = timezone.localdate()
        month_start = today.replace(day=1)

        totals = {"doctors": 0, "staff": 0, "patients": 0, "appointments_today": 0}
        unreachable = 0
        for t in hospitals:
            try:
                totals["doctors"] += StaffUser.objects.using(t.db_name).filter(
                    role_q("doctor"), is_active=True).count()
                totals["staff"] += StaffUser.objects.using(t.db_name).filter(is_active=True).count()
                totals["patients"] += HospitalPatient.objects.using(t.db_name).count()
                totals["appointments_today"] += Appointment.objects.using(t.db_name).filter(
                    scheduled_date=today).count()
            except Exception as exc:
                unreachable += 1
                logger.warning("Stats aggregation skipped hospital %s: %s", t.db_name, exc)

        new_this_month = sum(1 for t in hospitals if t.created_at.date() >= month_start)

        recent_logs = HospitalAuditLog.objects.select_related("hospital").order_by("-created_at")[:15]
        activity = [{
            "hospital_audit_log_id": log.pk,
            "hospital_name": log.hospital.name if log.hospital else "",
            "action": log.action,
            "action_label": dict(HospitalAuditLog.ACTION_CHOICES).get(log.action, log.action),
            "before_value": log.before_value,
            "after_value": log.after_value,
            "actor_email": log.actor_email,
            "created_at": log.created_at.isoformat(),
        } for log in recent_logs]

        return success(data={
            "usage": totals,
            "new_this_month": new_this_month,
            "unreachable_hospitals": unreachable,
            "recent_activity": activity,
        })


class HospitalOverviewView(APIView):
    """GET /api/v1/platform/hospitals/{id}/overview/ — counts backing the"""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def get(self, request, pk):
        from apps.hospital_patients.models import HospitalPatient
        from apps.opd.models import Appointment

        try:
            hospital = Hospital.objects.get(pk=pk)
        except Hospital.DoesNotExist:
            return not_found("Hospital not found.")

        try:
            data = {
                "branches": Branch.objects.using(hospital.db_name).filter(is_active=True).count(),
                "doctors": StaffUser.objects.using(hospital.db_name).filter(
                    role_q("doctor"), is_active=True).count(),
                "staff": StaffUser.objects.using(hospital.db_name).filter(is_active=True).count(),
                "patients": HospitalPatient.objects.using(hospital.db_name).count(),
                "appointments_today": Appointment.objects.using(hospital.db_name).filter(
                    scheduled_date=timezone.localdate()).count(),
            }
        except Exception as exc:
            logger.warning("Overview failed for %s: %s", hospital.db_name, exc)
            return error("This hospital's database couldn't be reached.", status=502)

        return success(data=data)


class HospitalStaffListView(APIView):
    """GET /api/v1/platform/hospitals/{id}/staff/ — every staff member at one"""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def get(self, request, pk):
        try:
            hospital = Hospital.objects.get(pk=pk)
        except Hospital.DoesNotExist:
            return not_found("Hospital not found.")

        try:
            staff = list(StaffUser.objects.using(hospital.db_name).select_related("user_group").order_by("user_group__role"))
            staff = sorted(attach_logins(staff), key=lambda s: (s.user_group.role, s.first_name.lower()))
            logins = last_logins(staff)
        except Exception as exc:
            logger.warning("Staff list failed for %s: %s", hospital.db_name, exc)
            return error("This hospital's database couldn't be reached.", status=502)

        return success(data=[{
            "staff_user_id": s.pk,
            "full_name": s.get_full_name(),
            "email": s.email,
            "role": api_role(s),
            "phone": s.phone,
            "is_active": s.is_active,
            "must_change_password": s.must_change_password,
            "date_joined": s.date_joined.isoformat() if s.date_joined else None,
            "last_login": logins.get(s.user_id).isoformat() if logins.get(s.user_id) else None,
        } for s in staff])


class HospitalStaffDetailView(APIView):
    """PATCH /api/v1/platform/hospitals/{id}/staff/{staff_id}/ — deactivate/"""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def _get(self, hospital_id, staff_id):
        try:
            hospital = Hospital.objects.get(pk=hospital_id)
        except Hospital.DoesNotExist:
            return None, None
        try:
            staff = StaffUser.objects.using(hospital.db_name).get(pk=staff_id)
        except StaffUser.DoesNotExist:
            return hospital, None
        return hospital, staff

    def patch(self, request, pk, staff_id):
        hospital, staff = self._get(pk, staff_id)
        if not hospital:
            return not_found("Hospital not found.")
        if not staff:
            return not_found("Staff member not found.")

        d = request.data

        # Refuse to deactivate or role-change away the last active
        staff_acts_as = resolve_acts_as(staff)
        staff_is_admin = "hospital_admin" in staff_acts_as
        would_lose_admin_status = (
            staff_is_admin and staff.is_active and (
                ("is_active" in d and not bool(d["is_active"])) or
                ("role" in d and d["role"] not in ("hospital_admin", "all"))
            )
        )
        if would_lose_admin_status:
            other_admins = StaffUser.objects.using(hospital.db_name).filter(
                acts_as_q("hospital_admin"), is_active=True
            ).exclude(pk=staff.pk).exists()
            if not other_admins:
                return error(
                    "This is the only active hospital admin at this hospital — "
                    "deactivating or changing their role would lock the hospital "
                    "out of its own admin panel. Promote another staff member to "
                    "hospital_admin first.",
                )

        # ── Subscription limit check (fails CLOSED — see apps.hospital_master.services) ──
        was_active  = staff.is_active
        final_active = bool(d["is_active"]) if "is_active" in d else was_active
        new_role = d.get("role")
        if new_role:
            valid_roles = dict(ROLE_LABELS)
            if new_role not in valid_roles:
                return error(f"Invalid role. Choose: {', '.join(valid_roles)}")
        # Reactivating a login uses one more of the licence's users; a role change does not
        if not was_active and final_active:
            from apps.hospital_master.services import check_limit, LimitCheckFailed
            try:
                check_limit(hospital, hospital.db_name, "users")
            except LimitCheckFailed as exc:
                return error(exc.message, status=exc.status)

        updated = []
        if "is_active" in d:
            staff.is_active = final_active
            updated.append("is_active")
        if new_role:
            staff.user_group = system_role(hospital.db_name, new_role)
            updated.append("role")
        if updated:
            staff.save(using=hospital.db_name, update_fields=["user_group" if f == "role" else f for f in updated])
        return success(data={"staff_user_id": staff.pk, "is_active": staff.is_active, "role": api_role(staff)},
                       message=f"Updated: {', '.join(updated) or 'nothing'}.")


class HospitalStaffResetPasswordView(APIView):
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def post(self, request, pk, staff_id):
        try:
            hospital = Hospital.objects.get(pk=pk)
        except Hospital.DoesNotExist:
            return not_found("Hospital not found.")
        try:
            staff = StaffUser.objects.using(hospital.db_name).get(pk=staff_id)
        except StaffUser.DoesNotExist:
            return not_found("Staff member not found.")

        temp_password = DEMO_PASSWORD
        set_login_password(staff, temp_password)
        staff.must_change_password = True
        staff.save(using=hospital.db_name, update_fields=["must_change_password", "updated_at"])
        return success(data={"temp_password": temp_password},
                       message=f"Password reset for {staff.email}. Share the temp password securely.")


class PlatformUserListView(APIView):
    """GET /api/v1/platform/users/ — global cross-hospital staff directory."""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def get(self, request):
        search = (request.query_params.get("search") or "").strip().lower()
        role_filter = (request.query_params.get("role") or "").strip()
        status_filter = (request.query_params.get("status") or "").strip()
        hospital_id = request.query_params.get("hospital_id")

        hospitals = Hospital.objects.all()
        if hospital_id:
            hospitals = hospitals.filter(pk=hospital_id)

        results = []
        for t in hospitals:
            try:
                qs = StaffUser.objects.using(t.db_name).select_related("user_group")
                if role_filter:
                    qs = qs.filter(role_q(role_filter))
                qs = list(qs)
                logins = last_logins(qs)
                for s in qs:
                    if (status_filter == "active" and not s.is_active) or (status_filter == "inactive" and s.is_active):
                        continue
                    full_name = s.get_full_name()
                    if search and search not in full_name.lower() and search not in s.email.lower():
                        continue
                    results.append({
                        "staff_user_id": s.pk,
                        "hospital_id": t.pk,
                        "hospital_name": t.name,
                        "full_name": full_name,
                        "email": s.email,
                        "role": api_role(s),
                        "is_active": s.is_active,
                        "last_login": logins.get(s.user_id).isoformat() if logins.get(s.user_id) else None,
                    })
            except Exception as exc:
                logger.warning("User directory skipped hospital %s: %s", t.db_name, exc)

        results.sort(key=lambda r: (r["hospital_name"], r["full_name"]))
        page_items, meta = paginate_list(request, results, default_page_size=50, max_page_size=200)
        return success(data={"results": page_items, "pagination": meta})


class PrivacyContactSettingsView(APIView):
    """GET /api/v1/platform/settings/privacy-contact/ — who patients are told to write to about their personal data (the DPDP grievance contact)
    PUT the same with {name, email, phone}. Shown in the patient app (Privacy & Consent, Contact us) and printed on each signed consent."""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def get(self, request):
        from apps.hospital_master.platform_settings import get_privacy_contact
        return success(data=get_privacy_contact())

    def put(self, request):
        from apps.hospital_master.platform_settings import set_privacy_contact
        d = request.data
        name, email, phone = (" ".join(str(d.get(k, "")).split()) for k in ("name", "email", "phone"))
        errors = {}
        if len(name) > 100:
            errors["name"] = "Keep the name to 100 characters."
        if email and not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
            errors["email"] = "Enter a valid email address."
        if phone and not re.match(r"^[0-9+()\-\s]{6,30}$", phone):
            errors["phone"] = "Use digits, spaces, + and - only."
        if not (name and (email or phone)):
            errors.setdefault("name", "Give a name and at least an email or a phone number." if not name else "")
            if name:
                errors["email"] = "Give an email or a phone number so patients can reach this person."
        errors = {k: v for k, v in errors.items() if v}
        if errors:
            return error("Please fix the highlighted fields.", errors=errors)
        return success(data=set_privacy_contact(name, email, phone), message="Saved.")


class RightsRequestListView(APIView):
    """GET /api/v1/platform/rights-requests/?status=OP|CL — written data requests from patients, newest first (latest 200)."""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def get(self, request):
        from apps.patients.models import PatientRightsRequest
        qs = PatientRightsRequest.objects.using("default").select_related("patient")
        wanted = request.query_params.get("status")
        if wanted in (PatientRightsRequest.STATUS_OPEN, PatientRightsRequest.STATUS_CLOSED):
            qs = qs.filter(status=wanted)
        return success(data=[{
            "id": r.pk, "awpid": r.patient.awpid, "patient_name": r.patient.full_name, "kind": r.kind, "kind_label": r.get_kind_display(), "message": r.message,
            "from_guardian": bool(r.created_by and r.created_by != r.patient.awpid), "status": r.status, "status_label": r.get_status_display(),
            "response": r.response, "responded_at": r.responded_at, "created_at": r.created_at,
        } for r in qs[:200]])


class RightsRequestDetailView(APIView):
    """PATCH /api/v1/platform/rights-requests/<id>/ — {response}: answer the patient and close the request."""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def patch(self, request, pk):
        from django.utils import timezone
        from apps.patients.models import PatientRightsRequest
        row = PatientRightsRequest.objects.using("default").filter(pk=pk).first()
        if row is None:
            return not_found("Request not found.")
        response = str(request.data.get("response", "")).strip()
        if len(response) < 3:
            return error("Write the reply the patient will see.", errors={"response": "Write a reply."})
        if len(response) > 2000:
            return error("Please keep the reply under 2000 characters.", errors={"response": "Too long."})
        row.response, row.status, row.responded_at = response, PatientRightsRequest.STATUS_CLOSED, timezone.now()
        row.save(using="default", update_fields=["response", "status", "responded_at"])
        return success(message="Reply sent.")


class RetentionSettingsView(APIView):
    """GET /api/v1/platform/settings/retention/ — {periods, mode, kinds, due}: how long each kind of platform record is kept, the mode, and how many records are past their period now.
    PUT {periods: {kind: years}, mode: "report"|"erase"} — save them. With no periods set nothing is touched (DPDP Act section 8(7); the periods come from counsel)."""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def _payload(self):
        from apps.hospital_master.platform_settings import get_retention
        from apps.patients import retention
        cfg = get_retention()
        return {**cfg, "kinds": [{"kind": k, "label": v[0]} for k, v in retention.KINDS.items()], "due": retention.due(cfg["periods"])}

    def get(self, request):
        return success(data=self._payload())

    def put(self, request):
        from apps.hospital_master.platform_settings import set_retention
        from apps.patients import retention
        try:
            periods = retention.clean_periods(request.data.get("periods"))
        except ValueError as exc:
            return error(str(exc), errors={"periods": str(exc)})
        mode = "erase" if request.data.get("mode") == "erase" else "report"
        if mode == "erase" and not periods:
            return error("Set at least one period before switching to erase.", errors={"mode": "Set a period first."})
        set_retention(periods, mode)
        return success(data=self._payload(), message="Saved.")
