"""apps/patients/retention.py — how long the platform keeps its own records, and the nightly check that finds (and, only when switched on, erases) what is older.

DPDP Act, 2023, section 8(7): personal data is erased when its purpose is served or consent is withdrawn, unless the law requires it to be kept.
The periods are NOT decided here. The platform administrator sets them (Platform admin > Data protection > Retention) once counsel has said what each record
must be kept for. Until a period is set for a kind, nothing of that kind is ever touched, and even with periods set nothing is erased until the mode is
switched from "report" to "erase".

What this covers is the platform's own records. A hospital's medical records are the hospital's and follow the medical record laws; the hospital's audit log
cannot be edited or deleted by design. Neither is touched here."""
import logging
from datetime import timedelta

from django.utils import timezone

logger = logging.getLogger(__name__)

# kind -> (what it is, how to find what is older than the cutoff). Each finder takes the cutoff datetime and returns a queryset.


def _emergency_scans(cutoff):
    from apps.patients.models import EmergencyAccessLog
    return EmergencyAccessLog.objects.using("default").filter(created_at__lt=cutoff)


def _share_sessions(cutoff):
    from apps.patients.models import RecordsShareRequest
    return RecordsShareRequest.objects.using("default").filter(created_at__lt=cutoff).exclude(status=RecordsShareRequest.STATUS_APPROVED)


def _rights_requests(cutoff):
    from apps.patients.models import PatientRightsRequest
    return PatientRightsRequest.objects.using("default").filter(created_at__lt=cutoff, status=PatientRightsRequest.STATUS_CLOSED)


def _consent_changes(cutoff):
    # Only the rows that a newer row has replaced: the patient's current choice for each purpose is always kept.
    from django.db.models import Max
    from apps.patients.models import PatientConsent
    newest = {(p, k): m for p, k, m in PatientConsent.objects.using("default").values_list("patient_id", "purpose").annotate(m=Max("id"))}
    old_ids = [r.pk for r in PatientConsent.objects.using("default").filter(created_at__lt=cutoff) if newest.get((r.patient_id, r.purpose)) != r.pk]
    return PatientConsent.objects.using("default").filter(pk__in=old_ids)


KINDS = {
    "emergency_scans":  ("Emergency QR scan records", _emergency_scans),
    "share_sessions":   ("Finished record-sharing sessions (not the one in use)", _share_sessions),
    "rights_requests":  ("Answered rights requests from patients", _rights_requests),
    "consent_changes":  ("Earlier consent choices that a later one replaced", _consent_changes),
}


def clean_periods(raw):
    """{kind: whole years} from what the screen sent: only known kinds, only 1 to 50 years; blank or 0 means 'not set' and the kind is left out."""
    out = {}
    for kind in KINDS:
        value = (raw or {}).get(kind)
        if value in (None, "", 0, "0"):
            continue
        try:
            years = int(value)
        except (TypeError, ValueError):
            raise ValueError(f"{KINDS[kind][0]}: enter a whole number of years.")
        if not 1 <= years <= 50:
            raise ValueError(f"{KINDS[kind][0]}: enter 1 to 50 years.")
        out[kind] = years
    return out


def due(periods):
    """{kind: how many records are past their period}, for the kinds that have a period."""
    now = timezone.now()
    return {kind: finder(now - timedelta(days=365 * periods[kind])).count() for kind, (_what, finder) in KINDS.items() if kind in periods}


def run(periods, erase=False):
    """What is past its period: counted when `erase` is False; counted and deleted when True. Returns {kind: count}."""
    now = timezone.now()
    result = {}
    for kind, (_what, finder) in KINDS.items():
        if kind not in periods:
            continue
        qs = finder(now - timedelta(days=365 * periods[kind]))
        n = qs.count()
        if erase and n:
            qs.delete()
            logger.info("retention: erased %s %s record(s)", n, kind)
        result[kind] = n
    return result
