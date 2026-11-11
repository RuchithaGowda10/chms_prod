"""apps/opd/services.py"""

import logging

from apps.billing.services import add_line, consultation_charge

logger = logging.getLogger(__name__)


def resolve_doctor_consultation_fee(db, doctor_id, appointment_type=None):
    """The fee the doctor's profile sets for this kind of visit (a follow-up fee when there is one), or None when no fee is set."""
    from apps.hospital_setup.models import StaffUser
    from apps.opd.models import Appointment

    doctor = StaffUser.objects.using(db).filter(pk=doctor_id).first()
    if doctor is None:
        return None
    if appointment_type == Appointment.TYPE_FOLLOWUP and doctor.followup_fee is not None:
        return doctor.followup_fee
    return doctor.consultation_fee


def auto_generate_invoice(encounter, db, user, patient=None, hospital_id=None):
    """Create a draft invoice after encounter sign-off. Never blocks sign-off."""
    from decimal import Decimal
    from apps.billing.models import Invoice
    from apps.opd.models import Appointment
    from apps.hospital_setup.models import NextNumber

    try:
        appointment = encounter.appointment
        if Invoice.objects.using(db).filter(appointment=appointment).exclude(status=Invoice.STATUS_CANCELLED).exists():
            return      # the desk has already billed this visit
        if patient is None:
            patient = appointment.patient
        branch = appointment.branch_department.branch

        appointment_type = appointment.appointment_type
        charge = consultation_charge(appointment, db, hospital_id)
        fee, tax_rate, description = charge["unit_price"], charge["tax_rate"], charge["description"]

        invoice_number, _ = NextNumber.next(branch.pk, "invoice", db)
        invoice = Invoice.objects.using(db).create(
            patient=patient,
            appointment=appointment,
            branch=branch,
            invoice_number=invoice_number,
            status="draft",
            created_by_id=user.pk,
            notes=f"Auto-generated for OPD encounter {encounter.pk}",
        )
        add_line(invoice, db, {"description": description, "quantity": 1, "unit_price": fee, "tax_rate": tax_rate})
        logger.info("Auto-generated invoice %s for encounter %s (type=%s, fee=%s, tax_rate=%s%%)",
                    invoice.invoice_number, encounter.pk, appointment_type, fee, tax_rate)
    except Exception as e:
        logger.warning("Could not auto-generate invoice: %s", e)
