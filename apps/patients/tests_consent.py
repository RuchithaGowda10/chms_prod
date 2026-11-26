"""The patient's own consent choices: defaults, history, and that the uses they switch off are actually refused."""
from django.test import TestCase

from apps.patients import consent
from apps.patients.emergency_access import EmergencyTokenError, decode_emergency_token, make_emergency_token
from apps.patients.models import Patient, PatientConsent


class ConsentChoicesTests(TestCase):
    databases = {"default"}

    def setUp(self):
        self.patient = Patient.objects.create(awpid="AWPID-TEST-0001", full_name="Test Patient")

    def test_defaults_apply_until_the_patient_chooses(self):
        for spec in consent.PURPOSES:
            self.assertEqual(consent.allows(self.patient.awpid, spec["code"]), spec["default"])
        self.assertFalse(consent.allows(self.patient.awpid, "not_a_purpose"))

    def test_a_patient_without_an_app_account_gets_the_default(self):
        self.assertTrue(consent.allows("", "reminders"))
        self.assertTrue(consent.allows("AWPID-NOBODY", "reminders"))

    def test_a_change_is_a_new_row_and_the_newest_wins(self):
        consent.record_choice(self.patient, "reminders", False)
        consent.record_choice(self.patient, "reminders", True)
        consent.record_choice(self.patient, "reminders", False)
        self.assertEqual(PatientConsent.objects.filter(patient=self.patient, purpose="reminders").count(), 3)
        self.assertFalse(consent.allows(self.patient.awpid, "reminders"))

    def test_repeating_the_current_answer_adds_nothing(self):
        consent.record_choice(self.patient, "reminders", False)
        self.assertIsNone(consent.record_choice(self.patient, "reminders", False))
        self.assertEqual(PatientConsent.objects.filter(patient=self.patient).count(), 1)

    def test_choosing_an_unknown_purpose_is_refused(self):
        with self.assertRaises(ValueError):
            consent.record_choice(self.patient, "sell_my_data", True)

    def test_history_records_who_changed_it(self):
        consent.record_choice(self.patient, "ai_reading", False, by_awpid="AWPID-GUARDIAN")
        row = consent.history_for(self.patient)[0]
        self.assertTrue(row["by_guardian"])
        self.assertFalse(row["granted"])


class PendingItemsTests(TestCase):
    databases = {"default"}

    def setUp(self):
        self.patient = Patient.objects.create(awpid="AWPID-TEST-0003", full_name="New Patient")

    def test_a_new_patient_must_answer_everything(self):
        with self.settings(CONSENT_REQUIRED_FROM="2000-01-01"):
            self.assertEqual({i["code"] for i in consent.pending_items(self.patient)}, {i["code"] for i in consent.ITEMS})

    def test_a_patient_from_before_the_start_day_is_not_asked(self):
        with self.settings(CONSENT_REQUIRED_FROM="2999-01-01"):
            self.assertEqual(consent.pending_items(self.patient), [])

    def test_signing_everything_leaves_nothing_pending(self):
        with self.settings(CONSENT_REQUIRED_FROM="2000-01-01"):
            for item in consent.ITEMS:
                consent.record_choice(self.patient, item["code"], True if item["required"] else False)
            self.assertEqual(consent.pending_items(self.patient), [])

    def test_a_declined_notice_is_still_pending(self):
        with self.settings(CONSENT_REQUIRED_FROM="2000-01-01"):
            consent.record_choice(self.patient, consent.NOTICE, False)
            self.assertIn(consent.NOTICE, [i["code"] for i in consent.pending_items(self.patient)])

    def test_only_the_item_whose_wording_changed_is_asked_again(self):
        with self.settings(CONSENT_REQUIRED_FROM="2000-01-01"):
            for item in consent.ITEMS:
                consent.record_choice(self.patient, item["code"], True)
            original = consent.ITEM["reminders"]["version"]
            consent.ITEM["reminders"]["version"] = original + 1
            try:
                self.assertEqual([i["code"] for i in consent.pending_items(self.patient)], ["reminders"])
            finally:
                consent.ITEM["reminders"]["version"] = original


class EmergencyQrSwitchTests(TestCase):
    databases = {"default"}

    def test_switching_the_qr_off_stops_a_code_that_was_already_made(self):
        patient = Patient.objects.create(awpid="AWPID-TEST-0002", full_name="QR Patient")
        token = make_emergency_token(patient.awpid)
        self.assertEqual(decode_emergency_token(token), patient.awpid)
        consent.record_choice(patient, "emergency_qr", False)
        with self.assertRaises(EmergencyTokenError):
            decode_emergency_token(token)
        consent.record_choice(patient, "emergency_qr", True)
        self.assertEqual(decode_emergency_token(token), patient.awpid)
