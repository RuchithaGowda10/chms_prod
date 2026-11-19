"""Account deletion and the nightly lifecycle batch (apps/patients/deletion.py, patient_lifecycle.py)."""

from datetime import timedelta
from unittest import mock

from django.utils import timezone

from core.tests.testing import HospitalDBTestCase, make_branch, make_patient, requires_hospital_db

from apps.documents.models import MedicalDocument
from apps.documents.tests.tests import make_doc
from apps.hospital_master.models import Hospital
from apps.patients import patient_lifecycle
from apps.patients.deletion import request_deletion
from apps.patients.models import Patient, PatientDeletionRequest, PatientLifecycleBatch, PatientRelationship


@requires_hospital_db
class AccountDeletionTests(HospitalDBTestCase):
    def setUp(self):
        super().setUp()
        db = self.hospital_alias
        self.hospital = Hospital.objects.using("default").update_or_create(
            pk=1, defaults={"name": "Del Hospital", "hospital_code": "del-1", "db_name": db, "is_active": True})[0]
        self.branch, _place = make_branch(db)
        self.patient = Patient.objects.using("default").create(awpid="AW-DEL-1", full_name="Closing Person", mobile="9111111101", gender="F", date_of_birth="1990-02-03")
        self.row = make_patient(db, "AW-DEL-1", uhid="U-DEL-1", branch=self.branch)
        patient_lifecycle.link_hospital("AW-DEL-1", self.hospital.pk)

    def accept(self, request):
        PatientDeletionRequest.objects.using("default").filter(pk=request.pk).update(status="AC", reviewed_at=timezone.now(), reviewed_by_email="admin@example.test")

    def test_asking_blocks_sign_in_and_queues_the_patient_and_the_children_only_they_look_after(self):
        child = Patient.objects.using("default").create(awpid="AW-DEL-C", full_name="Child", is_dependent=True)
        shared_child = Patient.objects.using("default").create(awpid="AW-DEL-S", full_name="Shared Child", is_dependent=True)
        other = Patient.objects.using("default").create(awpid="AW-DEL-O", full_name="Other Parent", mobile="9111111102")
        PatientRelationship.objects.using("default").create(dependent=child, guardian=self.patient)
        PatientRelationship.objects.using("default").create(dependent=shared_child, guardian=self.patient)
        PatientRelationship.objects.using("default").create(dependent=shared_child, guardian=other)
        made = request_deletion(self.patient)
        self.assertEqual(sorted(r.patient.awpid for r in made), ["AW-DEL-1", "AW-DEL-C"])
        gone = Patient.objects.using("default").get(awpid="AW-DEL-1")
        self.assertEqual(gone.account_status, "DR")
        self.assertEqual(Patient.objects.using("default").get(awpid="AW-DEL-S").account_status, "A")

    def test_one_night_copies_verifies_and_closes_an_accepted_request(self):
        own = make_doc("AW-DEL-1", status="completed", name="mine.pdf")
        issued = make_doc("AW-DEL-1", status="completed", name="rx.pdf", created_by_type="H", source_hospital_id=self.hospital.pk)
        self.accept(request_deletion(self.patient)[0])
        with mock.patch("apps.documents.lib_documents._safe_delete") as delete:
            result = patient_lifecycle.run()
        self.assertEqual(result["errors"], [])
        patient = Patient.objects.using("default").get(awpid="AW-DEL-1")
        self.assertEqual(patient.account_status, "CL")
        self.assertEqual(PatientDeletionRequest.objects.using("default").get(patient=patient).status, "CO")
        self.row.refresh_from_db(using=self.hospital_alias)
        self.assertEqual({k: self.row.patient_identity_snapshot[k] for k in ("awpid", "full_name", "gender", "mobile", "date_of_birth")},
                         {"awpid": "AW-DEL-1", "full_name": "Closing Person", "gender": "F", "mobile": "9111111101", "date_of_birth": "1990-02-03"})
        self.assertFalse(MedicalDocument.objects.using("default").filter(pk=own.pk).exists())      # what the patient uploaded is gone
        self.assertTrue(MedicalDocument.objects.using("default").filter(pk=issued.pk).exists())    # what a hospital issued stays
        delete.assert_called()                                                                     # the stored file of the upload was removed
        self.assertEqual(PatientLifecycleBatch.objects.using("default").get().status, "CO")

    def test_a_request_nobody_accepted_is_left_alone(self):
        request_deletion(self.patient)
        patient_lifecycle.run()
        self.assertEqual(Patient.objects.using("default").get(awpid="AW-DEL-1").account_status, "DR")
        self.row.refresh_from_db(using=self.hospital_alias)
        self.assertIsNone(self.row.patient_identity_snapshot)

    def test_a_dry_run_changes_nothing_and_leaves_no_batch(self):
        self.accept(request_deletion(self.patient)[0])
        result = patient_lifecycle.run(dry_run=True)
        self.assertIsNone(result["batch"])
        self.assertEqual(Patient.objects.using("default").get(awpid="AW-DEL-1").account_status, "DR")
        self.assertFalse(PatientLifecycleBatch.objects.using("default").exists())

    def test_only_one_run_at_a_time(self):
        PatientLifecycleBatch.objects.using("default").create()
        self.assertEqual(patient_lifecycle.run()["errors"], ["another run is already in progress"])

    def test_a_patient_with_no_visit_for_a_year_becomes_inactive_and_active_again_on_a_new_visit(self):
        from apps.hospital_patients.models import HospitalPatient
        db = self.hospital_alias
        HospitalPatient.objects.using(db).filter(pk=self.row.pk).update(registered_at=timezone.now() - timedelta(days=500))
        from apps.hospital_patients.models import HospitalEvent
        HospitalEvent.objects.using(db).filter(patient_id=self.row.pk).update(created_at=timezone.now() - timedelta(days=500))      # registering a patient is itself an event, dated now
        patient_lifecycle.run()
        self.assertEqual(HospitalPatient.objects.using(db).get(pk=self.row.pk).activity_status, "NA")
        HospitalPatient.objects.using(db).filter(pk=self.row.pk).update(last_activity_on=timezone.localdate())      # what a reactivation does
        patient_lifecycle.run()
        self.assertEqual(HospitalPatient.objects.using(db).get(pk=self.row.pk).activity_status, "A")
