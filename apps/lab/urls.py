"""/api/v1/lab/"""
from django.urls import path

from apps.lab.views import (
    LabCatalogView, LabReportUploadView, LabRequestListCreateView, LabRequestLookupView, LabRequestStatusView, LabServicesView, LabTestDetailView,
    SampleTypeDetailView, SampleTypeListCreateView,
)

urlpatterns = [
    path("catalog/",                  LabCatalogView.as_view(),            name="lab-catalog"),
    path("catalog/services/",         LabServicesView.as_view(),           name="lab-catalog-services"),
    path("catalog/<int:pk>/",         LabTestDetailView.as_view(),         name="lab-catalog-detail"),
    path("sample-types/",             SampleTypeListCreateView.as_view(),  name="lab-sample-type-list"),
    path("sample-types/<int:pk>/",    SampleTypeDetailView.as_view(),      name="lab-sample-type-detail"),
    path("requests/",                 LabRequestListCreateView.as_view(),  name="lab-request-list"),
    path("requests/lookup/",          LabRequestLookupView.as_view(),      name="lab-request-lookup"),
    path("requests/<int:pk>/status/", LabRequestStatusView.as_view(),      name="lab-request-status"),
    path("requests/<int:pk>/report/", LabReportUploadView.as_view(),       name="lab-request-report"),
]
