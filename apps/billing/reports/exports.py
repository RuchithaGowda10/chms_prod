"""apps/billing/reports/exports.py — a report table as an Excel file or a PDF. Built when asked for and sent straight to the browser; nothing is stored."""
from datetime import datetime
from decimal import Decimal
from io import BytesIO

from django.utils import timezone

MONEY_FORMAT = '"₹" #,##0.00'


def _number(value):
    return float(value) if isinstance(value, Decimal) else value


def _indian(value):
    """12345678.5 -> '1,23,45,678.50' (lakh and crore grouping, as people read money in India)."""
    negative = value < 0
    whole, _, cents = f"{abs(Decimal(value)):.2f}".partition(".")
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        whole = ",".join(groups + [tail])
    return ("-" if negative else "") + whole + "." + cents


def text_of(value, kind):
    """A cell as text for a printed page."""
    if value is None or value == "":
        return ""
    if kind == "money":
        return _indian(value)
    if kind == "percent":
        return f"{float(value) * 100:.1f}%"
    if kind == "int":
        return f"{int(value):,}"
    return str(value)


def filename(table, f, extension):
    return f"payment-ledger-{f.date_from:%Y%m%d}-to-{f.date_to:%Y%m%d}.{extension}"


# ── Excel ───────────────────────────────────────────────────────────────────────────────────────
def to_xlsx(table, meta):
    """meta: hospital (name), generated_by, generated_at (datetime), filters ([(label, text)])."""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

    font = lambda **k: Font(name="Arial", size=k.pop("size", 10), **k)
    green = PatternFill("solid", fgColor="1F6F5C")
    line = Side(style="thin", color="B8C4C0")
    formats = {"money": MONEY_FORMAT, "int": "#,##0", "percent": "0.0%"}

    wb = Workbook()
    ws = wb.active
    ws.title = "Report"
    ws["A1"], ws["A1"].font = meta["hospital"], font(size=14, bold=True)
    ws["A2"], ws["A2"].font = table["title"], font(size=12, bold=True)
    ws["A3"] = f"Made {timezone.localtime(meta['generated_at']):%d %b %Y, %I:%M %p}" + (f" by {meta['generated_by']}" if meta.get("generated_by") else "")
    ws["A3"].font = font(italic=True, color="555555")

    first = 5
    columns = table["columns"]
    for c, col in enumerate(columns, 1):
        cell = ws.cell(row=first, column=c, value=col["label"])
        cell.font, cell.fill = font(bold=True, color="FFFFFF"), green
        cell.alignment = Alignment(horizontal="left" if col["kind"] == "text" else "right", vertical="center", wrap_text=True)
    widths = [len(col["label"]) for col in columns]
    for r, row in enumerate(table["rows"], first + 1):
        for c, col in enumerate(columns, 1):
            value = row.get(col["key"])
            cell = ws.cell(row=r, column=c, value=_number(value))
            cell.font = font()
            if col["kind"] in formats:
                cell.number_format = formats[col["kind"]]
                cell.alignment = Alignment(horizontal="right")
            widths[c - 1] = max(widths[c - 1], len(text_of(value, col["kind"])))
    last = first + len(table["rows"])
    if table.get("totals"):
        last += 1
        for c, col in enumerate(columns, 1):
            value = table["totals"].get(col["key"])
            cell = ws.cell(row=last, column=c, value=_number(value))
            cell.font = font(bold=True)
            cell.border = Border(top=line)
            if col["kind"] in formats:
                cell.number_format = formats[col["kind"]]
                cell.alignment = Alignment(horizontal="right")
    for c, w in enumerate(widths, 1):
        ws.column_dimensions[ws.cell(row=first, column=c).column_letter].width = min(max(w + 3, 10), 48)
    ws.freeze_panes = ws.cell(row=first + 1, column=1)
    if table["rows"]:
        ws.auto_filter.ref = f"A{first}:{ws.cell(row=first + len(table['rows']), column=len(columns)).coordinate}"
    ws.sheet_view.showGridLines = False
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_title_rows = f"{first}:{first}"

    extra = wb.create_sheet("Filters and notes")
    extra["A1"], extra["A1"].font = "Filters used", font(bold=True, size=12)
    row = 2
    for label, text in meta["filters"]:
        extra.cell(row=row, column=1, value=label).font = font(bold=True)
        extra.cell(row=row, column=2, value=text).font = font()
        row += 1
    if table["cards"]:
        row += 1
        extra.cell(row=row, column=1, value="Headline numbers").font = font(bold=True, size=12)
        row += 1
        for card in table["cards"]:
            extra.cell(row=row, column=1, value=card["label"]).font = font(bold=True)
            cell = extra.cell(row=row, column=2, value=_number(card["value"]))
            cell.font = font()
            if card["kind"] in formats and card["value"] is not None:
                cell.number_format = formats[card["kind"]]
            cell.alignment = Alignment(horizontal="left")
            row += 1
    notes = list(table["notes"]) + ([f"Only the first {table['truncated']['shown']} of {table['truncated']['total']} rows are included."] if table.get("truncated") else [])
    if notes:
        row += 1
        extra.cell(row=row, column=1, value="Notes").font = font(bold=True, size=12)
        for note in notes:
            row += 1
            extra.cell(row=row, column=1, value=note).font = font()
    extra.column_dimensions["A"].width = 34
    extra.column_dimensions["B"].width = 70
    extra.sheet_view.showGridLines = False

    out = BytesIO()
    wb.save(out)
    return out.getvalue()


# ── PDF ─────────────────────────────────────────────────────────────────────────────────────────
def to_pdf(db, hospital, branch, table, meta):
    """The table printed through the hospital's "report" template (the built-in one unless the hospital uploaded its own)."""
    from apps.hospital_setup.document_templates import hospital_block, render_document

    def cells(row, keep_blank=False):
        return [{"text": text_of(row.get(col["key"]), col["kind"]), "align": "left" if col["kind"] == "text" else "right"} for col in table["columns"]]

    notes = list(table["notes"]) + ([f"Only the first {table['truncated']['shown']} of {table['truncated']['total']} rows are shown."] if table.get("truncated") else [])
    context = {
        **hospital_block(hospital.name, branch),
        "report_title": table["title"], "filter_lines": [f"{label}: {text}" for label, text in meta["filters"]],
        "generated_at": f"{timezone.localtime(meta['generated_at']):%d %b %Y, %I:%M %p}", "generated_by": meta.get("generated_by", ""),
        "cards": [{"label": c["label"], "value": text_of(c["value"], c["kind"]) or "-", "hint": c.get("hint", "")} for c in table["cards"]],
        "columns": [{"label": col["label"], "align": "left" if col["kind"] == "text" else "right"} for col in table["columns"]],
        "rows": [cells(r) for r in table["rows"]], "totals": cells(table["totals"]) if table.get("totals") else [],
        "notes": notes,
    }
    return render_document(db, "report", context)
