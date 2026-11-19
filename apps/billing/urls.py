from django.urls import path
from core.api.permissions import in_module
from apps.billing.money_views import (
    ConsultationChargeView,
    PackageListView,
)
from apps.billing.reports.views import ReportCatalogView, ReportDataView, ReportExportView
from apps.billing.views import (
    BillingServiceListView,
    BillingServiceDetailView,
    BillingServiceUploadView,
    InvoiceListCreateView,
    InvoiceDetailView,
    InvoiceEmailView,
    InvoicePDFView,
    InvoiceItemCreateView,
    InvoiceItemDetailView,
    RegistrationFeeView,
    PaymentCreateView,
    BillingSummaryView,
    RevenueReportView,
    ServiceCategoryListCreateView,
    ServiceCategoryDetailView,
    PaymentModeListCreateView,
    PaymentModeDetailView,
)

urlpatterns = [
    path("services/",              in_module(BillingServiceListView, "billing").as_view(), name="billing-services"),
    path("services/upload/",       in_module(BillingServiceUploadView, "billing").as_view(), name="billing-service-upload"),
    path("services/<int:pk>/",     in_module(BillingServiceDetailView, "billing").as_view(), name="billing-service-detail"),

    path("service-categories/",         in_module(ServiceCategoryListCreateView, "billing").as_view(), name="billing-service-category-list"),
    path("service-categories/<int:pk>/", in_module(ServiceCategoryDetailView, "billing").as_view(),    name="billing-service-category-detail"),
    path("payment-modes/",              in_module(PaymentModeListCreateView, "billing").as_view(),     name="billing-payment-mode-list"),
    path("payment-modes/<int:pk>/",     in_module(PaymentModeDetailView, "billing").as_view(),         name="billing-payment-mode-detail"),

    path("invoices/",              in_module(InvoiceListCreateView, "billing").as_view(),  name="invoice-list"),
    path("invoices/<int:pk>/",     in_module(InvoiceDetailView, "billing").as_view(),      name="invoice-detail"),
    path("invoices/<int:pk>/pdf/", in_module(InvoicePDFView, "billing").as_view(),         name="invoice-pdf"),
    path("invoices/<int:pk>/email/", in_module(InvoiceEmailView, "billing").as_view(),      name="invoice-email"),
    path("invoices/<int:pk>/items/", in_module(InvoiceItemCreateView, "billing").as_view(), name="invoice-item-create"),
    path("invoices/<int:pk>/items/<int:item_id>/", in_module(InvoiceItemDetailView, "billing").as_view(), name="invoice-item-detail"),
    path("registration-fee/",      in_module(RegistrationFeeView, "billing").as_view(),   name="registration-fee"),
    path("consultation-charge/",   in_module(ConsultationChargeView, "billing").as_view(), name="consultation-charge"),
    path("packages/",              in_module(PackageListView, "billing").as_view(),        name="package-list"),
    path("payments/",              in_module(PaymentCreateView, "billing").as_view(),      name="payment-create"),
    path("summary/",               in_module(BillingSummaryView, "billing", "reports").as_view(),     name="billing-summary"),
    path("reports/revenue/",       in_module(RevenueReportView, "billing", "reports").as_view(),      name="billing-revenue-report"),
    # the report pages: hospital admins, and staff whose group was given the "reports" module
    path("reports/",                      in_module(ReportCatalogView, "reports").as_view(), name="billing-reports"),
    path("reports/<slug:name>/",          in_module(ReportDataView, "reports").as_view(),    name="billing-report"),
    path("reports/<slug:name>/export/",   in_module(ReportExportView, "reports").as_view(),  name="billing-report-export"),
]
