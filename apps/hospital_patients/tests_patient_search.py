"""apps/opd/tests_patient_search.py — the front-desk patient search."""

from core.tests.testing import HospitalDBTestCase, make_branch, make_patient, make_staff, requires_hospital_db

from apps.hospital_patients.views import PatientSearchView


@requires_hospital_db
class PatientSearchTests(HospitalDBTestCase):
    def setUp(self):
        super().setUp()
        db = self.hospital_alias
        self.branch, place = make_branch(db)
        self.staff = make_staff(db, "front_desk", email="fd@example.test", phone="9000000002", place=place)
        make_patient(db, "AWPID-20261021-AAAA1111", uhid="UHID-1", branch=self.branch, full_name="Asha Rao", mobile="9876501234")

    def search(self, q):
        return self.call_view(PatientSearchView.as_view(), "get", "/api/v1/patients/search/", user_id=self.staff.pk, role="front_desk", data={"q": q})

    def test_an_awpid_that_is_not_a_patient_here_finds_nothing_and_does_not_crash(self):
        response = self.search("AWPID-20261021-09WEHMW3")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["data"]["results"], [])

    def test_digits_that_are_not_a_valid_mobile_number_do_not_crash(self):
        self.assertEqual(self.search("1234567").status_code, 200)

    def test_an_awpid_of_a_patient_here_is_found(self):
        self.assertEqual(len(self.search("AWPID-20261021-AAAA1111").data["data"]["results"]), 1)

    def test_a_date_of_birth_is_searched_as_a_date(self):
        from datetime import date
        from apps.patients.models import Patient
        Patient.objects.using("default").filter(awpid="AWPID-20261021-AAAA1111").update(date_of_birth=date(1990, 3, 21))
        for q in ("21-03-1990", "21/03/1990", "1990-03-21", "Asha 21-03-1990"):
            self.assertEqual(len(self.search(q).data["data"]["results"]), 1, q)
        self.assertEqual(self.search("22-03-1990").data["data"]["results"], [])


@requires_hospital_db
class PossibleMatchTests(HospitalDBTestCase):
    """Before saving a new patient the desk is shown who may already be registered: same date of birth and a shared name word, or the
    same full name when the date of birth is not known; a different recorded sex is not a match."""

    def setUp(self):
        super().setUp()
        from datetime import date
        db = self.db = self.hospital_alias
        self.branch, place = make_branch(db)
        self.staff = make_staff(db, "front_desk", email="fd2@example.test", phone="9000000003", place=place)
        make_patient(db, "AWPID-20261208-MATCH001", uhid="UHID-M1", branch=self.branch, full_name="Ravi Kumar Shetty",
                     date_of_birth=date(1971, 5, 2), gender="M")

    def lookup(self, **q):
        from apps.hospital_patients.views import PatientLookupView
        return self.call_view(PatientLookupView.as_view(), "get", "/api/v1/patients/lookup/", user_id=self.staff.pk, role="front_desk", data=q)

    def test_same_birth_date_and_a_name_word_is_a_match(self):
        r = self.lookup(full_name="Ravi Shetty", date_of_birth="1971-05-02", gender="M")
        self.assertEqual([m["uhid"] for m in r.data["data"]["matches"]], ["UHID-M1"])

    def test_no_birth_date_needs_the_same_full_name(self):
        self.assertEqual(len(self.lookup(full_name="ravi kumar shetty").data["data"]["matches"]), 1)
        self.assertEqual(self.lookup(full_name="Ravi Shetty").data["data"]["matches"], [])

    def test_another_birth_date_or_sex_is_not_a_match(self):
        self.assertEqual(self.lookup(full_name="Ravi Shetty", date_of_birth="1971-05-03").data["data"]["matches"], [])
        self.assertEqual(self.lookup(full_name="Ravi Shetty", date_of_birth="1971-05-02", gender="F").data["data"]["matches"], [])

    def test_the_mobile_lookup_still_works(self):
        self.assertFalse(self.lookup(mobile="9123456780").data["data"]["exists_in_network"])
