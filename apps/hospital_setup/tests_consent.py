"""Consent: the rules a hospital's form must keep, the answers it accepts, and the signed link. These need no database."""
from datetime import date, timedelta

from django.core import signing
from django.test import SimpleTestCase

from apps.hospital_setup import consent_services as consent
from apps.hospital_setup.consent_defaults import ConsentProblem, default_config


def valid_config():
    config = default_config()
    config["grievance"] = {"name": "Grievance Officer", "email": "grievance@example.org", "phone": ""}
    return config


class FormRulesTests(SimpleTestCase):
    def test_the_default_form_is_valid_once_a_grievance_contact_is_given(self):
        cleaned = consent.clean_config(valid_config())
        self.assertEqual(len(cleaned["questions"]), 7)           # six fixed (DPDP) questions and the hospital's one of its own

    def test_the_fixed_questions_cannot_be_changed_hidden_or_removed(self):
        config = valid_config()
        config["questions"][0]["text"] = "Changed"
        config["questions"][3]["enabled"] = False
        config["questions"][3]["required"] = True
        config["questions"] = [q for q in config["questions"] if q["code"] != "emergency_qr"]
        cleaned = consent.clean_config(config)
        fixed = cleaned["questions"][:6]
        self.assertEqual([q["code"] for q in fixed], ["care_records", "medical_emergency", "emergency_qr", "reminders", "report_reading", "network_link"])
        self.assertTrue(all(q["locked"] and q["enabled"] for q in fixed))
        self.assertNotEqual(fixed[0]["text"], "Changed")
        self.assertFalse(fixed[3]["required"])

    def test_a_hospital_can_add_its_own_questions_after_the_fixed_ones(self):
        config = valid_config()
        config["questions"].append({"code": "photos", "text": "I agree to photos", "data": "My photo", "purpose": "To record my treatment",
                                    "service": "Photo records", "ground": "consent", "required": False, "enabled": True})
        cleaned = consent.clean_config(config)
        self.assertEqual([q["code"] for q in cleaned["questions"][-2:]], ["consultation_recording", "photos"])
        self.assertFalse(cleaned["questions"][-1]["locked"])

    def test_a_form_without_a_grievance_contact_is_refused(self):
        config = valid_config()
        config["grievance"] = {"name": "Someone", "email": "", "phone": ""}
        with self.assertRaises(ConsentProblem) as ctx:
            consent.clean_config(config)
        self.assertTrue(any("grievance" in p.lower() for p in ctx.exception.problems))

    def test_a_question_must_say_its_data_purpose_and_service(self):
        for field in ("data", "purpose", "service", "text"):
            config = valid_config()
            config["questions"][-1][field] = " "                  # the hospital's own question (the fixed ones are not read from the screen)
            with self.assertRaises(ConsentProblem, msg=field):
                consent.clean_config(config)

    def test_an_information_only_question_cannot_be_required(self):
        config = valid_config()
        config["questions"][-1].update(ground="legitimate_use", required=True)           # the hospital's own question, made information-only
        with self.assertRaises(ConsentProblem):
            consent.clean_config(config)

    def test_short_names_must_be_unique(self):
        config = valid_config()
        config["questions"][-1]["code"] = "care_records"      # a name a fixed question already has
        with self.assertRaises(ConsentProblem):
            consent.clean_config(config)

    def test_at_least_one_way_of_taking_consent_must_be_on(self):
        config = valid_config()
        config["channels"] = {"phone": False, "tablet": False, "assisted": False}
        with self.assertRaises(ConsentProblem):
            consent.clean_config(config)


class AnswerTests(SimpleTestCase):
    def setUp(self):
        self.config = consent.clean_config(valid_config())
        self.asked = [q["code"] for q in self.config["questions"] if q["enabled"] and q["ground"] == "consent"]

    def answers(self, **overrides):
        return {**{code: True for code in self.asked}, **overrides}

    def test_every_question_must_be_answered_yes_or_no(self):
        partial = self.answers()
        del partial["reminders"]
        with self.assertRaises(ConsentProblem) as ctx:
            consent._snapshot(self.config, partial)
        self.assertEqual(ctx.exception.code, "unanswered")

    def test_declining_a_required_question_is_refused_but_an_optional_one_is_kept(self):
        with self.assertRaises(ConsentProblem) as ctx:
            consent._snapshot(self.config, self.answers(care_records=False))
        self.assertEqual(ctx.exception.code, "required_declined")
        rows = consent._snapshot(self.config, self.answers(reminders=False))
        self.assertIs({r["code"]: r["answer"] for r in rows}["reminders"], False)

    def test_the_wording_is_copied_into_the_record(self):
        rows = consent._snapshot(self.config, self.answers())
        care = next(r for r in rows if r["code"] == "care_records")
        self.assertEqual(care["question"], self.config["questions"][0]["text"])
        self.assertTrue(care["data"] and care["purpose"] and care["service"])

    def test_the_switched_off_question_is_not_asked(self):
        self.assertNotIn("consultation_recording", [r["code"] for r in consent._snapshot(self.config, self.answers())])


class GuardianTests(SimpleTestCase):
    config = {"age_of_majority": 18}

    def person(self, years, dependent=False):
        born = date.today() - timedelta(days=int(years * 365.25) + 2) if years is not None else None
        return {"age": consent._age(born), "is_dependent": dependent, "mobile": "9000000001", "guardian_mobile": "9000000002"}

    def test_a_child_needs_a_guardian_and_the_code_goes_to_the_guardian(self):
        child = self.person(6)
        self.assertTrue(consent.needs_guardian(child, self.config))
        self.assertEqual(consent.code_target(child, self.config), "9000000002")

    def test_an_adult_answers_for_themselves(self):
        adult = self.person(30)
        self.assertFalse(consent.needs_guardian(adult, self.config))
        self.assertEqual(consent.code_target(adult, self.config), "9000000001")

    def test_a_dependent_with_no_birth_date_still_needs_a_guardian(self):
        self.assertTrue(consent.needs_guardian(self.person(None, dependent=True), self.config))


class LinkTests(SimpleTestCase):
    def test_a_tampered_link_is_not_accepted(self):
        token = signing.dumps({"h": 1, "p": 2, "n": "abc", "c": "phone"}, salt="consent-session")
        with self.assertRaises(signing.BadSignature):
            signing.loads(token[:-2] + "xx", salt="consent-session")

    def test_a_link_made_for_something_else_is_not_a_consent_link(self):
        token = signing.dumps({"h": 1, "p": 2, "n": "abc", "c": "phone"}, salt="some-other-purpose")
        with self.assertRaises(signing.BadSignature):
            signing.loads(token, salt="consent-session")


class CodeGoesToEmailFirstTests(SimpleTestCase):
    """Text messages are not switched on yet, so a code and a link go to the email address when there is one, and to the mobile number when there is not."""
    CONFIG = {"age_of_majority": 18}

    def person(self, **fields):
        return {"age": 40, "is_dependent": False, "mobile": "9000000001", "guardian_mobile": "", "email": "", "guardian_email": "", **fields}

    def test_an_adult_with_an_email_gets_it_there(self):
        self.assertEqual(consent.code_target(self.person(email="a@example.com"), self.CONFIG), "a@example.com")

    def test_without_an_email_it_goes_to_the_mobile(self):
        self.assertEqual(consent.code_target(self.person(), self.CONFIG), "9000000001")

    def test_for_a_child_it_goes_to_the_guardian_first(self):
        child = self.person(age=6, email="child@example.com", guardian_email="parent@example.com", guardian_mobile="9000000002")
        self.assertEqual(consent.code_target(child, self.CONFIG), "parent@example.com")
        self.assertEqual(consent.code_target(self.person(age=6, guardian_mobile="9000000002"), self.CONFIG), "9000000002")

    def test_with_neither_there_is_nowhere_to_send(self):
        self.assertEqual(consent.code_target(self.person(mobile=""), self.CONFIG), "")


class PatientCopyTests(SimpleTestCase):
    """A signed consent is also kept in the patient's own records, one dated document per record."""
    def setUp(self):
        from datetime import datetime, timezone as tz
        from types import SimpleNamespace
        self.hospital = SimpleNamespace(pk=7, name="Test Hospital")
        self.patient = SimpleNamespace(awpid="AWP1")
        self.record = SimpleNamespace(pk=3, form_id=1, form=SimpleNamespace(version=2), created_at=datetime(2026, 11, 19, 6, 0, tzinfo=tz.utc), file=SimpleNamespace(name="k"))

    def _run(self, existing=None):
        from unittest import mock
        with mock.patch("apps.documents.models.MedicalDocument.objects") as objects, \
                mock.patch("core.storage.upload_bytes", return_value="patients/AWP1/consents/consent-x.pdf") as upload, \
                mock.patch("apps.documents.lib_documents.create_issued_document", return_value="DOC") as create:
            objects.using.return_value.filter.return_value.first.return_value = existing
            out = consent.share_with_patient("h_db", self.hospital, self.patient, self.record, pdf=b"%PDF")
        return out, upload, create

    def test_the_patient_gets_a_consent_document_in_their_own_folder(self):
        out, upload, create = self._run()
        self.assertEqual(out, "DOC")
        self.assertEqual(upload.call_args.kwargs["prefix"], "patients/AWP1/consents")
        kwargs = create.call_args.kwargs
        self.assertEqual((kwargs["doc_type"], kwargs["source_hospital_id"], kwargs["read_facts"]), ("consent", 7, False))
        self.assertEqual(kwargs["document_date"], date(2026, 11, 19))

    def test_a_record_is_shared_only_once(self):
        out, upload, create = self._run(existing="ALREADY")
        self.assertEqual(out, "ALREADY")
        upload.assert_not_called()
        create.assert_not_called()

    def test_a_failure_never_breaks_the_consent(self):
        from unittest import mock
        with mock.patch("core.storage.upload_bytes", side_effect=RuntimeError("s3 down")), \
                mock.patch("apps.documents.models.MedicalDocument.objects") as objects:
            objects.using.return_value.filter.return_value.first.return_value = None
            self.assertIsNone(consent.share_with_patient("h_db", self.hospital, self.patient, self.record, pdf=b"%PDF"))
