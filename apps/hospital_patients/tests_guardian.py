"""A child is linked to a guardian only once the guardian is confirmed (DPDP Act section 9(1))."""
from django.test import TestCase

from apps.hospital_patients.services import PatientService
from apps.patients.models import Patient


class ConfirmGuardianTests(TestCase):
    databases = {"default"}

    def setUp(self):
        self.guardian = Patient.objects.create(awpid="AWPID-G-0001", full_name="Guardian", mobile="9000000101", email="guardian@example.com")
        self.data = {"full_name": "Little One", "date_of_birth": None}

    def test_no_proof_is_refused_with_what_to_do(self):
        with self.assertRaises(ValueError) as ctx:
            PatientService.confirm_guardian(self.guardian.awpid, self.guardian, self.data)
        self.assertIn("Confirm the guardian", str(ctx.exception))

    def test_the_desk_can_confirm_the_guardian_is_there(self):
        proof = {**self.data, "guardian_proof": {"method": "in_person"}}
        self.assertEqual(PatientService.confirm_guardian(self.guardian.awpid, self.guardian, proof), "in_person")

    def test_an_unknown_method_is_refused(self):
        with self.assertRaises(ValueError):
            PatientService.confirm_guardian(self.guardian.awpid, self.guardian, {**self.data, "guardian_proof": {"method": "trust_me"}})

    def test_a_child_already_linked_to_this_guardian_needs_no_new_confirmation(self):
        from apps.patients.models import PatientRelationship
        kid = Patient.objects.create(awpid="AWPID-K-0001", full_name="Little One", is_dependent=True)
        PatientRelationship.objects.create(dependent=kid, guardian=self.guardian, relationship="child", confirmed_by="code")
        self.assertEqual(PatientService.confirm_guardian(self.guardian.awpid, self.guardian, self.data), "existing")
