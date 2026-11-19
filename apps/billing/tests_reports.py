"""The Payment Ledger: the filters, how money is written, and the Excel and PDF files. These need no database."""
from datetime import date, datetime, timezone as tz
from decimal import Decimal
from io import BytesIO

from django.http import QueryDict
from django.test import SimpleTestCase

from apps.billing.reports import exports, queries
from apps.billing.reports.filters import Filters, ReportProblem, parse


def query(text):
    return QueryDict(text)


class FilterTests(SimpleTestCase):
    def test_no_filters_means_the_last_days_and_everything(self):
        f = parse(query(""))
        self.assertEqual((f.date_to - f.date_from).days + 1, 30)
        self.assertEqual((f.doctor, f.payment_mode, f.payer, f.q), ([], [], "all", ""))

    def test_a_list_can_be_repeated_or_comma_separated(self):
        self.assertEqual(parse(query("doctor=1&doctor=2")).doctor, [1, 2])
        self.assertEqual(parse(query("doctor=1,2,2")).doctor, [1, 2])

    def test_bad_values_are_refused_with_a_message(self):
        for text in ("date_from=2026-05-01&date_to=2026-01-01", "date_from=2020-01-01&date_to=2026-11-30", "date_to=12/11/2026",
                     "doctor=abc", "payer=bank", "status=lost", "visit_type=surgery", "patient_type=old", "q=" + "x" * 81):
            with self.assertRaises(ReportProblem, msg=text):
                parse(query(text))

    def test_every_filter_the_ledger_names_is_a_filter_that_exists(self):
        known = set(Filters.__dataclass_fields__)
        for name, spec in queries.REPORTS.items():
            self.assertTrue(set(spec["filters"]) <= known, name)

    def test_the_audit_log_copy_leaves_out_empty_filters(self):
        out = parse(query("date_from=2026-11-01&date_to=2026-11-30&doctor=3")).as_dict()
        self.assertEqual(out["doctor"], [3])
        self.assertNotIn("payment_mode", out)

    def test_the_ledger_is_the_only_report(self):
        self.assertEqual(list(queries.REPORTS), ["ledger"])


class WritingTests(SimpleTestCase):
    def test_money_is_written_the_indian_way(self):
        self.assertEqual(exports._indian(Decimal("1234567.5")), "12,34,567.50")
        self.assertEqual(exports._indian(Decimal("999")), "999.00")

    def test_cells_by_kind(self):
        self.assertEqual(exports.text_of(12345, "int"), "12,345")
        self.assertEqual(exports.text_of(None, "money"), "")
        self.assertEqual(exports.text_of("Cash", "text"), "Cash")


def sample_table():
    return {
        "key": "ledger", "title": "Payment ledger", "description": "", "notes": ["Payments are listed by the day they were taken."], "truncated": None, "modes": [],
        "columns": [{"key": "when", "label": "When", "kind": "text"}, {"key": "invoice", "label": "Bill", "kind": "text"}, {"key": "amount", "label": "Amount", "kind": "money"}],
        "rows": [{"when": "17 Nov 2026, 04:02 PM", "invoice": "INV-000012", "amount": Decimal("885.00")}, {"when": "10 Nov 2026, 03:48 PM", "invoice": "INV-000011", "amount": Decimal("500.00")}],
        "totals": {"when": "Total (all payments)", "amount": Decimal("1385.00")},
        "cards": [{"label": "Collected", "value": Decimal("1385.00"), "kind": "money", "hint": "2 payments"}],
    }


META = {"hospital": "Sample Hospital", "generated_by": "Admin", "generated_at": datetime(2026, 11, 30, 12, 0, tzinfo=tz.utc), "filters": [("Period", "01 Nov 2026 to 30 Nov 2026")]}


class FileTests(SimpleTestCase):
    def test_the_excel_file_has_the_table_the_total_and_the_filters(self):
        from openpyxl import load_workbook
        wb = load_workbook(BytesIO(exports.to_xlsx(sample_table(), META)))
        self.assertEqual(wb.sheetnames, ["Report", "Filters and notes"])
        ws = wb["Report"]
        self.assertEqual([c.value for c in ws[5]], ["When", "Bill", "Amount"])
        self.assertEqual([c.value for c in ws[6]][1:], ["INV-000012", 885.0])
        self.assertEqual([c.value for c in ws[8]][0], "Total (all payments)")
        self.assertIn("₹", ws["C6"].number_format)
        self.assertEqual(wb["Filters and notes"]["A2"].value, "Period")

    def test_the_file_name_names_the_ledger_and_the_days(self):
        f = Filters(date_from=date(2026, 11, 1), date_to=date(2026, 11, 30))
        self.assertEqual(exports.filename({"key": "ledger"}, f, "xlsx"), "payment-ledger-20261101-to-20261130.xlsx")
