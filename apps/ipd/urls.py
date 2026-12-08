"""/api/v1/ipd/ — open to staff whose user group was granted the "ipd" module too; the licence must include IPD either way."""
from django.urls import path

from apps.ipd import views as v
from core.api.permissions import in_module


def view(cls):
    return in_module(cls, "ipd").as_view()


urlpatterns = [
    path("options/",                                  view(v.OptionsView),          name="ipd-options"),
    path("settings/",                                 view(v.SettingsView),         name="ipd-settings"),
    path("beds/",                                     view(v.BedListView),          name="ipd-beds"),
    path("beds/<int:pk>/",                            view(v.BedDetailView),        name="ipd-bed"),
    path("wards/",                                    view(v.WardListView),         name="ipd-wards"),
    path("room-types/<int:pk>/",                      view(v.RoomTypeChargeView),   name="ipd-room-type"),
    path("medicines/",                                view(v.MedicineListView),     name="ipd-medicines"),
    path("medicines/<int:pk>/",                       view(v.MedicineDetailView),   name="ipd-medicine"),
    path("admissions/",                               view(v.AdmissionListView),    name="ipd-admissions"),
    path("admissions/ask/",                           view(v.AskDoctorView),        name="ipd-ask-doctor"),
    path("admissions/<uuid:pk>/",                     view(v.AdmissionDetailView),  name="ipd-admission"),
    path("admissions/<uuid:pk>/confirm/",             view(v.ConfirmAskView),       name="ipd-confirm-ask"),
    path("admissions/<uuid:pk>/details/",             view(v.StayDetailsView),      name="ipd-stay-details"),
    path("admissions/<uuid:pk>/reserve/",             view(v.ReserveBedView),       name="ipd-reserve-bed"),
    path("admissions/<uuid:pk>/admit/",               view(v.AdmitView),            name="ipd-admit"),
    path("admissions/<uuid:pk>/cancel/",              view(v.CancelView),           name="ipd-cancel"),
    path("admissions/<uuid:pk>/bed/",                 view(v.BedMoveView),          name="ipd-bed-move"),
    path("admissions/<uuid:pk>/department/",          view(v.DepartmentMoveView),   name="ipd-department-move"),
    path("admissions/<uuid:pk>/discharge/start/",     view(v.StartDischargeView),   name="ipd-discharge-start"),
    path("admissions/<uuid:pk>/discharge/",           view(v.DischargeView),        name="ipd-discharge"),
    path("admissions/<uuid:pk>/notes/",               view(v.NotesView),            name="ipd-notes"),
    path("admissions/<uuid:pk>/vitals/",              view(v.VitalsView),           name="ipd-vitals"),
    path("admissions/<uuid:pk>/orders/",              view(v.OrdersView),           name="ipd-orders"),
    path("admissions/<uuid:pk>/chart/",               view(v.ChartView),            name="ipd-chart"),
    path("admissions/<uuid:pk>/issues/",              view(v.IssuesView),           name="ipd-issues"),
    path("admissions/<uuid:pk>/bill/",                view(v.BillView),             name="ipd-bill"),
    path("admissions/<uuid:pk>/lab/",                 view(v.LabView),              name="ipd-lab"),
    path("admissions/<uuid:pk>/summary/",             view(v.SummaryView),          name="ipd-summary"),
    path("admissions/<uuid:pk>/summary/sign/",        view(v.SummarySignView),      name="ipd-summary-sign"),
    path("admissions/<uuid:pk>/summary/template/",    view(v.SummaryTemplateView),  name="ipd-summary-template"),
    path("admissions/<uuid:pk>/summary/generate/",    view(v.SummaryGenerateView),  name="ipd-summary-generate"),
    path("admissions/<uuid:pk>/insurance/",           view(v.InsuranceView),        name="ipd-insurance"),
    path("admissions/<uuid:pk>/summary/pdf/",         view(v.SummaryPdfView),       name="ipd-summary-pdf"),
    path("notes/<uuid:pk>/void/",                     view(v.NoteVoidView),         name="ipd-note-void"),
    path("vitals/<int:pk>/void/",                    view(v.VitalsVoidView),       name="ipd-vitals-void"),
    path("orders/<uuid:pk>/<str:action>/",            view(v.OrderActionView),      name="ipd-order-action"),
    path("doses/<uuid:pk>/",                          view(v.DoseView),             name="ipd-dose"),
    path("procedures/",                               view(v.ProcedureListView),    name="ipd-procedures"),
    path("procedures/<uuid:pk>/",                     view(v.ProcedureDetailView),  name="ipd-procedure"),
]
