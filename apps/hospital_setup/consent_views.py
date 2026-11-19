"""apps/hospital_setup/consent_views.py — consent: the admin's form editor, the front desk's tools, and the public page a patient opens from a link.

    Admin    GET/PUT /api/v1/org/consent-form/                   the hospital's form; saving makes a new version
             POST    /api/v1/org/consent-form/preview/           the form as a sample PDF
    Desk     GET     /api/v1/org/consent/patients/<id>/          what is on file for the patient, and the form's rules
             POST    /api/v1/org/consent/patients/<id>/sessions/ a link (and QR code) for the patient to answer on their phone or a tablet
             GET     /api/v1/org/consent/sessions/<session>/     has the patient finished yet?
             POST    /api/v1/org/consent/patients/<id>/assisted/code/   send the patient a one-time code
             POST    /api/v1/org/consent/patients/<id>/assisted/        staff enter the answers; the patient confirms with the code
             GET     /api/v1/org/consent/records/<id>/pdf/       the signed form
    Public   GET     /api/v1/consent-pad/<token>/                the form for this patient
             POST    /api/v1/consent-pad/<token>/code/           send the one-time code
             POST    /api/v1/consent-pad/<token>/submit/         the answers"""
import logging

from rest_framework.parsers import JSONParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from core.api.permissions import IsHospitalAdmin, IsHospitalStaff
from core.api.response import error, not_found, success
from core import storage as blob_storage
from apps.hospital_setup import consent_services as consent
from apps.hospital_setup.consent_defaults import LABELS, ConsentProblem, default_config
from apps.hospital_setup.compliance_services import log_action
from apps.hospital_setup.models import ConsentRecord

logger = logging.getLogger(__name__)


def _problem(exc):
    status = 409 if exc.code in ("done", "form_changed") else 410 if exc.code == "expired" else 404 if exc.code == "invalid" else 422
    return error(exc.problems[0] if len(exc.problems) == 1 else "Please fix what is listed.", errors={"problems": exc.problems, "code": exc.code}, status=status)


def _hospital(request):
    from apps.hospital_master.models import Hospital
    return Hospital.objects.using("default").filter(pk=request.hospital_id).first()


def _patient(request, pk):
    from apps.hospital_patients.models import HospitalPatient
    return HospitalPatient.objects.using(request.hospital_db).filter(pk=pk).first()


def _form_payload(form):
    return {"version": form.version, "config": form.config, "updated_at": form.created_at,
            "defaults": default_config(), "label_help": [{"key": k, "what": what, "max": maximum} for k, (what, _default, maximum) in LABELS.items()]}


# ── admin ──────────────────────────────────────────────────────────────────────────────────────
class ConsentFormView(APIView):
    """GET  the form in force, its earlier versions, and the rules a form must keep.   PUT  the edited form: it becomes a new version."""
    permission_classes = [IsAuthenticated, IsHospitalAdmin]
    parser_classes = [JSONParser]

    def get(self, request):
        db = request.hospital_db
        return success(data={**_form_payload(consent.active_form(db)), "versions": consent.versions(db)})

    def put(self, request):
        db = request.hospital_db
        try:
            form = consent.save_form(db, request.data, request.user)
        except ConsentProblem as exc:
            return _problem(exc)
        log_action(request, db, action="consent.form_saved", resource_type="ConsentForm", resource_id=form.pk, metadata={"version": form.version})
        return success(data={**_form_payload(form), "versions": consent.versions(db)}, message=f"Saved as version {form.version}. New consent forms use it.")


class ConsentFormPreviewView(APIView):
    """POST /api/v1/org/consent-form/preview/ — the form in the body (or the saved one) printed as a sample PDF, stored and returned as a signed link."""
    permission_classes = [IsAuthenticated, IsHospitalAdmin]
    parser_classes = [JSONParser]

    def post(self, request):
        from apps.hospital_setup.document_template_views import _pdf_response
        from core.pdf_render import TemplateProblem
        db, hospital = request.hospital_db, _hospital(request)
        config = request.data.get("config") if isinstance(request.data.get("config"), dict) else consent.active_form(db).config
        try:
            pdf = consent.preview_pdf(db, hospital, config)
        except ConsentProblem as exc:
            return _problem(exc)
        except TemplateProblem as exc:
            return error(str(exc))
        return _pdf_response(pdf, "consent_form_preview.pdf", db)


# ── front desk ─────────────────────────────────────────────────────────────────────────────────
class ConsentPatientView(APIView):
    """GET /api/v1/org/consent/patients/<id>/ — what is on file, and the form's rules for the desk screen."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request, pk):
        patient = _patient(request, pk)
        if patient is None:
            return not_found("Patient not found.")
        db = request.hospital_db
        form = consent.active_form(db)
        person = consent.person_of(patient)
        config = form.config
        return success(data={
            **consent.status(db, patient),
            "rules": {"channels": config["channels"], "require_before_continue": config["require_before_continue"], "signature_required": config["signature_required"],
                      "needs_guardian": consent.needs_guardian(person, config), "has_contact": bool(consent.code_target(person, config)), "minutes": config["session_minutes"]},
            "form": consent.public_form(config, (_hospital(request).name if _hospital(request) else "")),
        })


class ConsentSessionCreateView(APIView):
    """POST /api/v1/org/consent/patients/<id>/sessions/  {channel: "phone"|"tablet", send_sms: bool} — a link and QR code to answer the form."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]
    parser_classes = [JSONParser]

    def post(self, request, pk):
        from core.pdf_render import qr_data_uri
        patient = _patient(request, pk)
        if patient is None:
            return not_found("Patient not found.")
        db, hospital = request.hospital_db, _hospital(request)
        channel = request.data.get("channel") or "phone"
        try:
            session = consent.create_session(db, request.hospital_id, patient, channel, request.user)
            sent = False
            if request.data.get("send_sms"):
                config = consent.active_form(db).config
                sent = bool(consent.send_link(consent.person_of(patient), config, session["url"], hospital.name if hospital else "Hospital"))
        except ConsentProblem as exc:
            return _problem(exc)
        log_action(request, db, action="consent.link_made", resource_type="HospitalPatient", resource_id=patient.pk, patient_id=patient, metadata={"channel": channel, "sms": sent})
        return success(data={**session, "qr_image": qr_data_uri(session["url"], box_size=8, border=2), "sms_sent": sent})


class ConsentSessionStatusView(APIView):
    """GET /api/v1/org/consent/sessions/<session>/ — {"done": bool, "record_id"}: the desk polls this while the patient answers."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request, session):
        record = ConsentRecord.objects.using(request.hospital_db).filter(session=session).first()
        return success(data={"done": record is not None, "record_id": record.pk if record else None})


class ConsentAssistedCodeView(APIView):
    """POST /api/v1/org/consent/patients/<id>/assisted/code/ — send the patient (or the guardian) a one-time code."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def post(self, request, pk):
        patient = _patient(request, pk)
        if patient is None:
            return not_found("Patient not found.")
        config = consent.active_form(request.hospital_db).config
        if not config["channels"].get("assisted"):
            return error("Entering answers for the patient is not switched on for this hospital.", status=403)
        hospital = _hospital(request)
        try:
            masked = consent.send_code(consent.person_of(patient), config, hospital.name if hospital else "the hospital")
        except ConsentProblem as exc:
            return _problem(exc)
        return success(data={"sent_to": masked}, message="A code was sent.")


class ConsentAssistedView(APIView):
    """POST /api/v1/org/consent/patients/<id>/assisted/  {answers, code, given_by_name, given_by_relation, form_version}"""
    permission_classes = [IsAuthenticated, IsHospitalStaff]
    parser_classes = [JSONParser]

    def post(self, request, pk):
        import secrets
        patient = _patient(request, pk)
        if patient is None:
            return not_found("Patient not found.")
        db, hospital = request.hospital_db, _hospital(request)
        form = consent.active_form(db)
        if not form.config["channels"].get("assisted"):
            return error("Entering answers for the patient is not switched on for this hospital.", status=403)
        person = consent.person_of(patient)
        try:
            def confirm():
                masked = consent.check_code(person, form.config, request.data.get("code"))
                return consent.confirmation_text(form.config, "assisted", mobile=masked, staff=getattr(request.user, "full_name", ""))
            record = consent.record_answers(
                db, hospital, patient, secrets.token_hex(10), "assisted", request.data.get("answers"), given_by_name=request.data.get("given_by_name"),
                given_by_relation=request.data.get("given_by_relation"), user=request.user, form_version=request.data.get("form_version"), confirm=confirm)
        except ConsentProblem as exc:
            return _problem(exc)
        log_action(request, db, action="consent.recorded", resource_type="ConsentRecord", resource_id=record.pk, patient_id=patient, metadata={"channel": "assisted"})
        return success(data={"record_id": record.pk, "done": True}, message="Consent recorded.")


class ConsentRecordPDFView(APIView):
    """GET /api/v1/org/consent/records/<id>/pdf/ — the signed form as a signed link."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request, pk):
        record = ConsentRecord.objects.using(request.hospital_db).filter(pk=pk).first()
        if record is None or not record.file:
            return not_found("Consent form not found.")
        url = blob_storage.signed_url(record.file.name)
        if not url:
            return error("The form could not be opened. Please try again.")
        return success(data={"file_data": url, "download_url": blob_storage.signed_url(record.file.name, download_name=f"consent-form-{record.pk}.pdf"),
                             "file_name": f"consent-form-{record.pk}.pdf", "mime_type": "application/pdf"})


# ── public: the patient's own page ──────────────────────────────────────────────────────────────
class _PublicConsentView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    parser_classes = [JSONParser]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "consent_pad"


class ConsentPadView(_PublicConsentView):
    """GET /api/v1/consent-pad/<token>/ — the form for this patient."""

    def get(self, request, token):
        try:
            hospital, db, patient, _nonce, channel = consent.open_session(token)
        except ConsentProblem as exc:
            return _problem(exc)
        form = consent.active_form(db)
        config = form.config
        person = consent.person_of(patient)
        first = (person["name"] or "").split(" ")[0]
        return success(data={
            "hospital_name": hospital.name, "patient_first_name": first, "channel": channel, "form_version": form.version,
            "form": consent.public_form(config, hospital.name), "needs_guardian": consent.needs_guardian(person, config),
            "signature_required": channel == "tablet" and config["signature_required"],
            "needs_code": channel != "tablet", "has_contact": bool(consent.code_target(person, config)),
        })


class ConsentPadCodeView(_PublicConsentView):
    """POST /api/v1/consent-pad/<token>/code/ — send the one-time code to the patient's (or guardian's) own email, or mobile when there is no email."""

    def post(self, request, token):
        try:
            hospital, db, patient, _nonce, channel = consent.open_session(token)
            if channel == "tablet":
                return error("This form is confirmed with a signature, not a code.", status=400)
            masked = consent.send_code(consent.person_of(patient), consent.active_form(db).config, hospital.name)
        except ConsentProblem as exc:
            return _problem(exc)
        return success(data={"sent_to": masked}, message="We sent you a code.")


class ConsentPadSubmitView(_PublicConsentView):
    """POST /api/v1/consent-pad/<token>/submit/  {answers, code | signature, given_by_name, given_by_relation, form_version}"""

    def post(self, request, token):
        try:
            hospital, db, patient, nonce, channel = consent.open_session(token)
            form = consent.active_form(db)
            person = consent.person_of(patient)
            def confirm():
                if channel == "tablet":
                    return consent.confirmation_text(form.config, "tablet")
                return consent.confirmation_text(form.config, "phone", mobile=consent.check_code(person, form.config, request.data.get("code")))
            record = consent.record_answers(
                db, hospital, patient, nonce, channel, request.data.get("answers"), signature=request.data.get("signature") or "",
                given_by_name=request.data.get("given_by_name"), given_by_relation=request.data.get("given_by_relation"),
                form_version=request.data.get("form_version"), confirm=confirm)
        except ConsentProblem as exc:
            return _problem(exc)
        log_action(None, db, action="consent.recorded", resource_type="ConsentRecord", resource_id=record.pk, patient_id=patient, metadata={"channel": channel})
        return success(data={"done": True}, message="Thank you. Your consent has been recorded.")
