"""apps/hospital_patients/tests_patient_edit.py — front desk editing a registered patient (PATCH /api/v1/patients/<id>/)."""
from core.tests.testing import HospitalDBTestCase, requires_hospital_db
from apps.opd.tests_frontdesk_patient import _Helpers


@requires_hospital_db
class PatientEditTests(_Helpers, HospitalDBTestCase):

    def edit(self, hp, data, role="front_desk"):
        from apps.hospital_patients.views import PatientDetailView
        return self.call_view(PatientDetailView.as_view(), "patch", f"/api/v1/patients/{hp.pk}/", user_id=self.desk.pk, role=role, data=data, view_kwargs={"pk": hp.pk})

    def shared(self):
        from apps.patients.models import Patient
        return Patient.objects.using("default").get(pk=self.acct.pk)

    def test_contact_details_save_without_a_reason(self):
        resp = self.edit(self.hp, {"city": "Mysuru", "email": "new@example.test", "blood_group": "O+", "emergency_contact_name": "Anita", "emergency_contact_phone": "9876543210"})
        self.assertEqual(resp.status_code, 200, resp.data)
        p = self.shared()
        self.assertEqual((p.city, p.email, p.blood_group, p.emergency_contact_name), ("Mysuru", "new@example.test", "O+", "Anita"))
        self.assertEqual(resp.data["data"]["city"], "Mysuru")

    def test_identity_change_needs_a_reason(self):
        resp = self.edit(self.hp, {"full_name": "Ruchitha Gowda"})
        self.assertEqual(resp.status_code, 400)
        self.assertIn("reason", resp.data["errors"])
        self.assertEqual(self.shared().full_name, "Ruchitha Test")

    def test_identity_change_with_a_reason_is_saved_and_audited(self):
        from apps.hospital_setup.models import AuditLog
        resp = self.edit(self.hp, {"full_name": "  Ruchitha   Gowda ", "gender": "female", "date_of_birth": "1999-05-04", "reason": "Name spelt wrong at registration"})
        self.assertEqual(resp.status_code, 200, resp.data)
        p = self.shared()
        self.assertEqual((p.full_name, p.gender, str(p.date_of_birth)), ("Ruchitha Gowda", "F", "1999-05-04"))
        row = AuditLog.objects.using(self.hospital_alias).filter(action="patient.update").order_by("-pk").first()
        self.assertIsNotNone(row)
        self.assertEqual(row.metadata["reason"], "Name spelt wrong at registration")
        self.assertEqual(row.metadata["changed"]["full_name"][1], "Ruchitha Gowda")

    def test_the_main_mobile_cannot_be_changed_here(self):
        before = self.shared().mobile
        resp = self.edit(self.hp, {"mobile": "9999999999", "city": "Hubli"})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(self.shared().mobile, before)
        self.assertEqual(self.shared().city, "Hubli")

    def test_bad_values_are_refused(self):
        for data in ({"alternate_mobile": "123"}, {"email": "nope"}, {"blood_group": "Z"}, {"date_of_birth": "2999-01-01", "reason": "typo"}):
            self.assertEqual(self.edit(self.hp, data).status_code, 400, data)

    def test_nothing_changed_is_not_an_error(self):
        resp = self.edit(self.hp, {"full_name": "Ruchitha Test"})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data["message"], "Nothing was changed.")

    def test_doctors_and_nurses_cannot_edit(self):
        for role in ("doctor", "nurse"):
            self.assertEqual(self.edit(self.hp, {"city": "X"}, role=role).status_code, 403, role)

    def test_a_hospital_admin_can_edit(self):
        self.assertEqual(self.edit(self.hp, {"city": "Mandya"}, role="hospital_admin").status_code, 200)

    def test_a_main_mobile_can_be_added_when_there_is_none(self):
        from apps.patients.models import Patient
        Patient.objects.using("default").filter(pk=self.acct.pk).update(mobile=None)
        resp = self.edit(self.hp, {"mobile": "9812345670"})
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(self.shared().mobile, "9812345670")
        # once set, it is the sign-in and is no longer changed here
        self.assertEqual(self.edit(self.hp, {"mobile": "9812345671"}).status_code, 200)
        self.assertEqual(self.shared().mobile, "9812345670")

    def test_a_mobile_someone_else_uses_is_refused(self):
        from apps.patients.models import Patient
        Patient.objects.using("default").create(awpid="AWTESTMOB1", full_name="Other Person", mobile="9812345679")
        Patient.objects.using("default").filter(pk=self.acct.pk).update(mobile=None)
        resp = self.edit(self.hp, {"mobile": "9812345679"})
        self.assertEqual(resp.status_code, 400)
        self.assertIsNone(self.shared().mobile)
