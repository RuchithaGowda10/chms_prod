"""apps/billing/pdf.py — the invoice PDF: the data below is filled into the hospital's invoice template (or the built-in default) and printed."""
from decimal import Decimal

from django.utils.dateparse import parse_datetime

from apps.hospital_setup.document_templates import hospital_block, patient_block, render_document
from core.pdf_render import qr_data_uri


def _money(v):
    return f"Rs. {Decimal(v or 0):,.2f}"


def _status(value):
    return (value or "").replace("_", " ").title()


def invoice_context(invoice, items, payments, patient, branch, hospital_name):
    """Everything an invoice template may use (the variables are listed in apps/hospital_setup/document_templates.py)."""
    who = patient_block(patient)
    date = invoice.created_at.strftime("%d %b %Y") if invoice.created_at else "—"
    try:    # the QR receipt is a nice-to-have, not the reason the PDF exists
        qr = qr_data_uri(f"{hospital_name or 'Hospital'}\nInvoice: {invoice.invoice_number}\nPatient: {who['name']} ({who['uhid'] or '—'})\n"
                         f"Amount: {_money(invoice.total_amount)}\nStatus: {_status(invoice.status)}\nDate: {date}")
    except Exception:
        qr = ""
    balance = Decimal(invoice.total_amount or 0) - Decimal(invoice.paid_amount or 0)
    return {
        **hospital_block(hospital_name, branch),
        "invoice_number": invoice.invoice_number, "date": date, "status": _status(invoice.status), "qr_image": qr, "patient": who,
        "items": [{"description": i["description"], "quantity": i["quantity"], "unit_price": _money(i["unit_price"]), "tax_rate": i["tax_rate"],
                   "total": _money(i["total"])} for i in items],
        "subtotal": _money(invoice.subtotal), "tax": _money(invoice.tax_amount) if invoice.tax_amount else "",
        "discount": _money(invoice.discount_amount) if invoice.discount_amount else "", "total": _money(invoice.total_amount),
        "paid": _money(invoice.paid_amount), "balance": _money(balance),
        "payments": [{"when": parse_datetime(p["paid_at"]).strftime("%d %b %Y, %I:%M %p") if p.get("paid_at") else "—", "amount": _money(p["amount"]),
                      "mode": p["payment_mode"], "reference": p["transaction_ref"]} for p in payments],
    }


def generate_invoice_pdf(invoice, items, payments, patient, branch, hospital_name, db=None):
    """invoice: billing.Invoice instance; `db` is the hospital's database alias, where its own invoice template is looked up."""
    return render_document(db, "invoice", invoice_context(invoice, items, payments, patient, branch, hospital_name))
