"""apps/patients/consent_signing.py — signing the consent form in the patient app.

A patient who has not yet agreed (see consent.pending_items) is shown the privacy notice and the optional choices before anything else. They tick that
they agree, type their name, and confirm with a one-time code sent to their own email. Their answers are saved (apps/patients/consent.py)
and a signed PDF is added to their My Reports as a "Consent" document, which they cannot delete.
For a child or a dependent adult the signed-in guardian signs, and the code goes to the guardian.
"""
import logging

from django.utils import timezone
from django.utils.html import escape
from rest_framework.views import APIView

from apps.patients import consent
from apps.patients.models import Patient
from apps.patients.privacy_views import _ip, _target
from apps.patients.services import accounts
from core import storage as blob_storage
from core.api.permissions import IsPatient
from core.api.response import error, success

logger = logging.getLogger(__name__)


def _signer(request):
    return accounts().filter(pk=request.user.pk).first()


def _contact_of(acct):
    """Where the one-time code goes: the email (the app's email codes work today; SMS is not set up for real delivery yet)."""
    return (acct.email or "").strip()


def _otp_key(acct):
    return f"portal-consent:{acct.awpid}"


def _item_for_screen(item):
    keys = ("code", "title", "summary", "required", "sections", "if_off", "data", "purpose", "makes_possible", "who_sees", "basis")
    return {k: item[k] for k in keys if k in item}


class ConsentStatusView(APIView):
    """GET /api/v1/portal/consent/status/?patient_awpid= — whether this patient must sign now, and what the form contains."""
    permission_classes = [IsPatient]

    def get(self, request):
        patient, err = _target(request)
        if err:
            return err
        pending = consent.pending_items(patient)
        acct = _signer(request)
        signer_is_patient = bool(acct and acct.pk == patient.pk)
        from core.auth.otp import mask_identifier
        contact = _contact_of(acct) if acct else ""
        return success(data={
            "required": bool(pending),
            "items": [_item_for_screen(i) for i in pending],
            "patient_name": patient.full_name,
            "signer_name": acct.full_name if acct else "",
            "signing_for_someone_else": not signer_is_patient,
            "send_code_to": mask_identifier(contact) if contact else "",
            "has_contact": bool(contact),
        })


class ConsentSendCodeView(APIView):
    """POST /api/v1/portal/consent/send-code/ — sends a one-time code to the signed-in account's own mobile or email."""
    permission_classes = [IsPatient]

    def post(self, request):
        from core.auth import otp
        from core.messaging import send_otp_email, send_otp_sms
        acct = _signer(request)
        if acct is None:
            return error("No patient account found.", status=403)
        target = _contact_of(acct)
        if not target:
            return error("Your account has no email address to send the code to. Add one in My Profile first.")
        try:
            code, _channel = otp.create_otp(otp.Purpose.CONSENT, _otp_key(acct))
        except otp.OTPError as exc:
            return error(exc.message)
        except Exception:
            logger.exception("consent: the one-time code could not be stored")
            return error("The code service is not running, so a code cannot be sent right now. Please try again shortly.")
        label = "your consent on Atomwalk"
        sent = send_otp_email(target, code, label) if "@" in target else send_otp_sms(target, code, label)
        if not sent:
            return error("The code could not be sent just now. Please try again in a minute.")
        return success(data={"sent_to": otp.mask_identifier(target)}, message="Code sent.")


def _answer(raw):
    return raw if isinstance(raw, bool) else None


class ConsentSignView(APIView):
    """POST /api/v1/portal/consent/sign/?patient_awpid= — {agree, typed_name, code, answers: {purpose: true/false}}"""
    permission_classes = [IsPatient]

    def post(self, request):
        from core.auth import otp
        patient, err = _target(request)
        if err:
            return err
        acct = _signer(request)
        if acct is None:
            return error("No patient account found.", status=403)

        pending = consent.pending_items(patient)
        if not pending:
            return success(data={"required": False}, message="Nothing left to sign.")

        data = request.data
        typed = " ".join(str(data.get("typed_name", "")).split())
        answers = data.get("answers") if isinstance(data.get("answers"), dict) else {}

        needs_notice = any(i["code"] == consent.NOTICE for i in pending)
        if needs_notice and data.get("agree") is not True:
            return error("Please tick the box to say you have read and agree to the privacy notice.", status=400)
        if len(typed) < 2:
            return error("Please type your full name to sign.", status=400)
        optional = [i for i in pending if not i["required"]]
        for i in optional:
            if _answer(answers.get(i["code"])) is None:
                return error(f"Please choose Yes or No for: {i['title']}.", status=400)

        now = timezone.now()
        by = acct.awpid
        ip = _ip(request)
        decided = {}
        for i in pending:
            decided[i["code"]] = True if i["required"] else answers[i["code"]]

        # Make the signed copy BEFORE the code is used up, so that if printing or saving it fails the patient can simply press Sign again with the same code.
        try:
            from core.auth.otp import mask_identifier
            pdf = _render_pdf(patient, acct, pending, decided, typed, ip, now, ua=request.META.get("HTTP_USER_AGENT", ""),
                              sent_to=mask_identifier(_contact_of(acct)) if _contact_of(acct) else "")
        except Exception:
            logger.exception("consent: the signed PDF could not be printed for %s", patient.awpid)
            return error("We could not prepare your signed copy just now. Nothing was saved. Please try again in a minute.", status=503)

        try:
            otp.verify_otp(otp.Purpose.CONSENT, _otp_key(acct), data.get("code", ""))
        except otp.OTPError as exc:
            return error(exc.message, status=400)
        except Exception:
            logger.exception("consent: the one-time code could not be checked")
            return error("The code service is not running, so the code cannot be checked. Please try again shortly.", status=503)

        # No consent is recorded without its signed copy: the copy is the evidence.
        try:
            doc = _store_pdf(patient, pdf, now)
        except Exception:
            logger.exception("consent: could not add the signed PDF to %s's reports", patient.awpid)
            return error("We could not save your signed copy. Nothing was recorded. Please request a new code and try again.", status=503)
        for i in pending:
            consent.record_choice(patient, i["code"], decided[i["code"]], by_awpid=by, ip=ip, signed_name=typed, document_id=doc.pk)
        return success(data={"required": bool(consent.pending_items(patient)), "document_id": doc.pk},
                       message="Thank you. A signed copy is in My Reports.")


_NOTICE_REF = {
    "The law that protects you": "sections 5 and 6", "What we collect": "section 5(1)", "Why we use it": "section 5(1)", "Who can see it": "section 5(1)",
    "How long we keep it": "section 8(7)", "Your rights": "sections 6(4), 11, 12, 13 and 14", "If you are signing for someone else": "section 9(1)",
    "Services that handle your information for us": "section 11(1)(b)", "If something goes wrong": "section 8(6)",
}


def _blocks_html(blocks):
    """The notice's paragraphs, lists and tables as HTML for the PDF."""
    from django.utils.html import escape as e
    out = []
    for b in blocks or []:
        kind = b.get("type")
        if kind == "p":
            out.append(f"<p>{e(b['text'])}</p>")
        elif kind == "list":
            out.append("<ul>" + "".join(f"<li>{e(x)}</li>" for x in b["items"]) + "</ul>")
        elif kind == "table":
            head = "".join(f"<th>{e(c)}</th>" for c in b["columns"])
            rows = "".join("<tr>" + "".join(f"<td>{e(c)}</td>" for c in r) + "</tr>" for r in b["rows"])
            out.append(f"<table><tr>{head}</tr>{rows}</table>")
    return "".join(out)
# where in the app each right is used, for the "how to use your rights" table
_RIGHTS_TABLE = [
    ("Get a summary of your information, and see who it was shared with", "Section 11", "Privacy & Consent, Your rights, Get a copy of my information"),
    ("See who has opened your records", "Section 11", "Privacy & Consent, Your rights, See who has opened my records"),
    ("Change or withdraw any choice on this record", "Section 6(4)", "Privacy & Consent, Your choices (it takes effect straight away)"),
    ("Correct, complete or update your information", "Section 12", "Privacy & Consent, Your rights, Correct something that is wrong"),
    ("Ask for your information to be erased", "Section 12", "My Profile, Password & Account, Delete my account"),
    ("Make a complaint or ask a question", "Section 13", "Privacy & Consent, Your rights, Make a complaint or Ask another question"),
    ("Name someone to act for you", "Section 14", "Privacy & Consent, Your rights, Name someone to act for me"),
]


def _record_reference(patient, typed, decided, now):
    """A short reference for this record, worked out from who signed what and when, so it can be quoted when the record is asked for."""
    import hashlib
    basis = f"{patient.awpid}|{typed}|{sorted(decided.items())}|{now.isoformat()}"
    return "CONS-" + hashlib.sha256(basis.encode("utf-8")).hexdigest()[:10].upper()


def _render_pdf(patient, signer, items, decided, typed, ip, now, ua="", sent_to=""):
    """The signed consent as a PDF: who it is about and who signed, what was agreed, the notice as it was shown, the choices as they stand, how to use the
    rights, and exactly how the signing was confirmed."""
    from core.pdf_render import html_to_pdf
    from apps.hospital_master.platform_settings import get_privacy_contact
    when = timezone.localtime(now).strftime("%d %b %Y, %I:%M %p")
    for_self = signer.pk == patient.pk
    ref = _record_reference(patient, typed, decided, now)
    c = get_privacy_contact()
    contact = " · ".join(x for x in (c["name"], c["email"], c["phone"]) if x)

    # the choices as they stand once this record is saved: what was just decided, over what was chosen before
    current = {ch["code"]: ch for ch in consent.choices_for(patient)}
    stands = []
    for spec in consent.PURPOSES:
        now_on = decided[spec["code"]] if spec["code"] in decided else current.get(spec["code"], {}).get("granted", spec["default"])
        just = spec["code"] in decided
        stands.append((spec, now_on, just))

    e = escape
    summary_rows, detail = [], []
    for i in items:
        if i["required"]:
            summary_rows.append(f"<tr><td><b>{e(i['title'])}</b><br><span class='m'>{e(i['summary'])}</span></td><td class='yes'>Agreed</td><td>I have read the notice below and agree to it.</td></tr>")
        else:
            yes = bool(decided[i["code"]])
            effect = "This use is on." if yes else i.get("if_off", "")
            summary_rows.append(f"<tr><td><b>{e(i['title'])}</b><br><span class='m'>{e(i['summary'])}</span></td>"
                                f"<td class='{'yes' if yes else 'no'}'>{'Yes' if yes else 'No'}</td><td>{e(effect)}</td></tr>")
            basis = ", ".join("section " + x for x in i.get("basis", []))
            detail.append(f"<div class='card'><h4>{e(i['title'])}: {'Yes' if yes else 'No'} <span class='ref'>({e(basis)})</span></h4><p>{e(i['summary'])}</p>"
                          f"<table style='margin:2px 0 4px'><tr><td class='k'>Data it covers</td><td>{e(i.get('data', ''))}</td></tr>"
                          f"<tr><td class='k'>Why</td><td>{e(i.get('purpose', ''))}</td></tr>"
                          f"<tr><td class='k'>What it makes possible</td><td>{e(i.get('makes_possible', ''))}</td></tr>"
                          f"<tr><td class='k'>Who can see it</td><td>{e(i.get('who_sees', ''))}</td></tr>"
                          f"<tr><td class='k'>If you say no</td><td>{e(i.get('if_off', ''))}</td></tr>"
                          f"<tr><td class='k'>To change it</td><td>Privacy &amp; Consent, Your choices, at any time. It takes effect straight away (section 6(4)).</td></tr></table></div>")

    notice = next((i for i in items if i["required"]), None)
    notice_html = ""
    if notice:
        parts = "".join(f"<h4>{e(s['heading'])} <span class='ref'>({e(_NOTICE_REF.get(s['heading'], 'section 5(1)'))})</span></h4>{_blocks_html(s.get('blocks'))}" for s in notice.get("sections", []))
        notice_html = f"<h2>The privacy notice, as you read it (version {consent.ITEM[consent.NOTICE]['version']})</h2>{parts}"

    stands_rows = "".join(
        f"<tr><td>{e(spec['title'])}</td><td class='{'yes' if on else 'no'}'>{'Yes' if on else 'No'}</td><td>{'Answered in this record' if just else 'Chosen earlier, unchanged'}</td></tr>"
        for spec, on, just in stands)
    rights_rows = "".join(f"<tr><td>{e(a)}</td><td>{e(b)}</td><td>{e(c2)}</td></tr>" for a, b, c2 in _RIGHTS_TABLE)

    who_signed = (f"{e(signer.full_name)} ({e(signer.awpid)}), the patient" if for_self else
                  f"{e(signer.full_name)} ({e(signer.awpid)}), signing as the parent or lawful guardian of the patient (section 9(1))")
    html = f"""<!doctype html><html><head><meta charset="utf-8"><style>
      @page {{ size: A4; margin: 18mm 17mm 20mm 17mm;
        @bottom-left {{ content: "Atomwalk consent record {e(ref)} · {e(patient.awpid)}"; font: 8pt Helvetica, Arial, sans-serif; color: #66756d; }}
        @bottom-right {{ content: "Page " counter(page) " of " counter(pages); font: 8pt Helvetica, Arial, sans-serif; color: #66756d; }} }}
      body {{ font-family: Helvetica, Arial, sans-serif; font-size: 10pt; color: #1b2a24; line-height: 1.45; }}
      h1 {{ font-size: 19pt; margin: 0; color: #1b5e43; }} .sub {{ color: #4d5f56; margin: 2px 0 10px; font-size: 10pt; }}
      h2 {{ font-size: 12pt; margin: 18px 0 6px; padding-bottom: 3px; border-bottom: 1.5px solid #1b5e43; color: #1b5e43; }}
      h4 {{ font-size: 10pt; margin: 9px 0 2px; }} p {{ margin: 2px 0 5px; }} ul {{ margin: 2px 0 6px 16px; padding: 0; }}
      table {{ width: 100%; border-collapse: collapse; margin: 4px 0 8px; font-size: 9.3pt; }}
      th {{ text-align: left; background: #eef5f1; padding: 5px 7px; border: 1px solid #c9d6cf; }}
      td {{ padding: 5px 7px; border: 1px solid #c9d6cf; vertical-align: top; }}
      td.k {{ width: 28%; background: #f6faf8; font-weight: bold; }}
      .m {{ color: #55665d; font-size: 8.8pt; }} .ref {{ color: #55665d; font-weight: normal; font-size: 8.8pt; }}
      .yes {{ color: #1b5e43; font-weight: bold; }} .no {{ color: #92400e; font-weight: bold; }}
      .card {{ border: 1px solid #c9d6cf; border-radius: 6px; padding: 6px 10px; margin: 6px 0; page-break-inside: avoid; }}
      .box {{ border: 1.5px solid #1b5e43; border-radius: 6px; padding: 8px 12px; margin-top: 12px; page-break-inside: avoid; }}
      .legal {{ font-size: 8.6pt; color: #55665d; }}
    </style></head><body>
      <h1>Consent record</h1>
      <div class="sub">Atomwalk Clinical HMS · given under the Digital Personal Data Protection Act, 2023</div>

      <table>
        <tr><td class="k">Record reference</td><td><b>{e(ref)}</b> (quote this when you ask about this record)</td></tr>
        <tr><td class="k">Signed on</td><td>{e(when)}</td></tr>
        <tr><td class="k">Patient</td><td>{e(patient.full_name)} ({e(patient.awpid)})</td></tr>
        <tr><td class="k">Signed by</td><td>{who_signed}</td></tr>
      </table>

      <h2>What you agreed to in this record</h2>
      <p>Each line below is one separate agreement. Saying no to an optional line never stops you being treated.</p>
      <table><tr><th>Item</th><th style="width:14%">Your answer</th><th style="width:38%">What it means</th></tr>{''.join(summary_rows)}</table>

      <h2>Your choices as they stand after this record</h2>
      <table><tr><th>Use</th><th style="width:14%">Now</th><th style="width:34%">Where it came from</th></tr>{stands_rows}</table>
      <p class="legal">You can change any of these at any time and it takes effect straight away (section 6(4)). If you withdraw, the use stops within a reasonable time (section 6(6)).
      Withdrawing does not undo what was done before you withdrew (section 6(5)).</p>

      {''.join(detail) and '<h2>The choices in detail</h2>' + ''.join(detail)}

      {notice_html}

      <h2>How to use your rights</h2>
      <table><tr><th>Your right</th><th style="width:15%">Where in the Act</th><th style="width:38%">Where to do it in the app</th></tr>{rights_rows}</table>

      <div class="box">
        <h4 style="margin-top:0">How this record was signed and confirmed</h4>
        <table style="margin:4px 0 0">
          <tr><td class="k">Signed by typing</td><td>{e(typed)}</td></tr>
          <tr><td class="k">Confirmed with</td><td>A one-time code sent to {e(sent_to) or "the signer's registered email"}, entered on {e(when)}</td></tr>
          <tr><td class="k">From</td><td>IP address {e(str(ip or 'not recorded'))}{(' · ' + e(ua[:110])) if ua else ''}</td></tr>
          <tr><td class="k">Notice version</td><td>{consent.ITEM[consent.NOTICE]['version']} (the wording above is the wording shown to you)</td></tr>
        </table>
      </div>

      <h2>Questions, complaints and the Data Protection Board</h2>
      <p>{('Write to: <b>' + e(contact) + '</b>. ') if contact else ''}You can also use Privacy &amp; Consent, Your rights, in the app (section 13).
      If you have used our complaints route and are not satisfied, you can complain to the Data Protection Board of India (section 5(1)).</p>

      <p class="legal">This record is kept so that the notice and your consent can be shown if they are ever questioned (section 6(10)). It is kept for as long as your account is open and for the period the law
      requires. A copy is in your My Reports. This is a plain-language record and is not legal advice.</p>
    </body></html>"""
    return html_to_pdf(html)


def _store_pdf(patient, pdf, now):
    """Put the PDF in the patient's folder and add it to their reports as a Consent document the hospital-issued way (so they cannot delete it).
    Raises when it cannot: the caller then records nothing."""
    from apps.documents.lib_documents import create_issued_document
    from apps.documents.models import MedicalDocument
    key = blob_storage.upload_bytes(pdf, prefix=f"patients/{patient.awpid}/consents", mime_type="application/pdf", category="consent")
    stamp = timezone.localtime(now)
    return create_issued_document(
        awpid=patient.awpid, file_path=key, name=f"Atomwalk consent, {stamp:%d %b %Y}.pdf", doc_type="consent", source_hospital_id=None,
        source_type=MedicalDocument.Source.CONSENT, source_id=f"portal-consent:{patient.awpid}:{stamp:%Y%m%d%H%M%S}",
        document_date=stamp.date(), read_facts=False)
