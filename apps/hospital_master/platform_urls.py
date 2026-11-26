from django.urls import path
from apps.hospital_master.breach_views import BreachDetailView, BreachDraftsView, BreachListCreateView
from apps.hospital_master.platform_views import (
    HospitalListCreateView,
    HospitalDetailView,
    HospitalAuditLogView,
    PlatformStatsView,
    HospitalOverviewView,
    HospitalStaffListView,
    HospitalStaffDetailView,
    HospitalStaffResetPasswordView,
    PlatformUserListView,
    PlanListView,
    PrivacyContactSettingsView,
    RightsRequestDetailView,
    RightsRequestListView,
    RetentionSettingsView,
)
from apps.documents.views import (
    VaccinationTemplateListCreateView,
    VaccinationTemplateDetailView,
)
from apps.hospital_master.classification_rule_views import DocumentReportView, DocumentCorrectView, ReclassifyView
from apps.patients.deletion import DeletionRequestAcceptView, DeletionRequestListView, LifecycleBatchListView

urlpatterns = [
    path("records/report/",         DocumentReportView.as_view(), name="platform-records-report"),
    path("records/report/<int:pk>/", DocumentCorrectView.as_view(), name="platform-records-report-detail"),
    path("records/reclassify/", ReclassifyView.as_view(), name="platform-records-reclassify"),
    path("patient-deletion-requests/", DeletionRequestListView.as_view(), name="platform-patient-deletion-requests"),
    path("patient-deletion-requests/<int:pk>/accept/", DeletionRequestAcceptView.as_view(), name="platform-patient-deletion-accept"),
    path("patient-lifecycle-batches/", LifecycleBatchListView.as_view(), name="platform-patient-lifecycle-batches"),
    path("stats/",          PlatformStatsView.as_view(), name="platform-stats"),
    path("settings/privacy-contact/", PrivacyContactSettingsView.as_view(), name="platform-privacy-contact"),
    path("settings/retention/", RetentionSettingsView.as_view(), name="platform-retention"),
    path("breaches/", BreachListCreateView.as_view(), name="platform-breaches"),
    path("breaches/<int:pk>/", BreachDetailView.as_view(), name="platform-breach-detail"),
    path("breaches/<int:pk>/drafts/", BreachDraftsView.as_view(), name="platform-breach-drafts"),
    path("rights-requests/", RightsRequestListView.as_view(), name="platform-rights-requests"),
    path("rights-requests/<int:pk>/", RightsRequestDetailView.as_view(), name="platform-rights-request-detail"),
    path("plans/",          PlanListView.as_view(), name="platform-plans"),
    path("users/",          PlatformUserListView.as_view(), name="platform-users"),

    path("hospitals/",        HospitalListCreateView.as_view(), name="platform-hospital-list"),
    path("hospitals/<int:pk>/", HospitalDetailView.as_view(), name="platform-hospital-detail"),
    path("hospitals/<int:pk>/audit-log/", HospitalAuditLogView.as_view(), name="platform-hospital-audit-log"),
    path("hospitals/<int:pk>/overview/",  HospitalOverviewView.as_view(), name="platform-hospital-overview"),
    path("hospitals/<int:pk>/staff/",     HospitalStaffListView.as_view(), name="platform-hospital-staff-list"),
    path("hospitals/<int:pk>/staff/<int:staff_id>/", HospitalStaffDetailView.as_view(), name="platform-hospital-staff-detail"),
    path("hospitals/<int:pk>/staff/<int:staff_id>/reset-password/",
         HospitalStaffResetPasswordView.as_view(), name="platform-hospital-staff-reset-password"),

    # System-level vaccination schedule templates (owner_hospital_id=None,
    path("vaccination-templates/", VaccinationTemplateListCreateView.as_view(), name="platform-vaccination-template-list-create"),
    path("vaccination-templates/<int:pk>/", VaccinationTemplateDetailView.as_view(), name="platform-vaccination-template-detail"),

    # System-level developmental-milestone schedule templates — same
]
