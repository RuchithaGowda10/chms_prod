"""A hospital's own database login: the password rules and the encryption. These need no database."""
from django.test import SimpleTestCase

from apps.hospital_master import db_access


class PasswordRuleTests(SimpleTestCase):
    def test_a_good_password_is_accepted(self):
        db_access.check_password_rules("Good-password-2026")

    def test_a_weak_one_is_refused_with_a_message(self):
        for bad in ("short1", "alllettersnodigits", "1234567890123", "aaaaaaaaaaaa1", " leading-space1x", "tab\there-12345", "x" * 200 + "1"):
            with self.assertRaises(db_access.PasswordProblem, msg=bad):
                db_access.check_password_rules(bad)


class EncryptionTests(SimpleTestCase):
    def test_it_round_trips_and_hides_the_text(self):
        token = db_access.encrypt("secret-password-123")
        self.assertNotIn("secret", token)
        self.assertEqual(db_access.decrypt(token), "secret-password-123")

    def test_the_login_name_is_made_from_the_hospital_id_only(self):
        self.assertEqual(db_access.login_name(7), "hosp_7")
        with self.assertRaises(ValueError):
            db_access.login_name("1; DROP ROLE x")


class NoLeakTests(SimpleTestCase):
    """A hospital's database login and password must never reach a response: only the code that makes and uses them may mention those columns."""
    ALLOWED = {"hospital_master/db_access.py", "hospital_master/models.py", "hospital_setup/database_access_views.py", "hospital_master/tests_db_access.py"}

    def _python_files(self):
        import pathlib
        root = pathlib.Path(__file__).resolve().parents[2]
        for folder in ("apps", "core"):
            for path in (root / folder).rglob("*.py"):
                if "migrations" in path.parts:
                    continue
                yield path, path.relative_to(root / folder).as_posix() if folder == "apps" else path.relative_to(root).as_posix()

    def test_only_the_login_code_mentions_the_password_columns(self):
        found = []
        for path, rel in self._python_files():
            text = path.read_text(encoding="utf8", errors="ignore")
            if ("db_password_enc" in text or "db_login" in text) and rel not in self.ALLOWED:
                found.append(rel)
        self.assertEqual(found, [], "These files mention the database login columns: " + ", ".join(found))

    def test_no_serializer_hands_out_every_column_of_the_hospital_settings(self):
        offenders = []
        for path, rel in self._python_files():
            text = path.read_text(encoding="utf8", errors="ignore")
            if rel != "hospital_master/tests_db_access.py" and "HospitalParameters" in text and ("fields = \"__all__\"" in text or "fields = '__all__'" in text or "model_to_dict" in text):
                offenders.append(rel)
        self.assertEqual(offenders, [])
