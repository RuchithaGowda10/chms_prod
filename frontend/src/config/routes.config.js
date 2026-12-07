/** config/routes.config.js */

export const ROUTES = {
  // Public
  LOGIN:                "/login",
  SETUP_PASSWORD:       "/setup-password",
  // Separate flow/page per audience (not a shared tab-switcher) — see
  FORGOT_PASSWORD_STAFF:   "/forgot-password/staff",
  FORGOT_PASSWORD_PATIENT: "/forgot-password/patient",
  // Emergency QR scan target — deliberately outside every ProtectedRoute/
  EMERGENCY_VIEW: (token) => `/emergency/${token}`,
  // Consultation scratchpad — opened by scanning a patient's permanent
  CONSULT_PAD: (token) => `/consult-pad/${token}`,
  // The consent form a patient answers on their own phone (or the desk tablet) from the link front desk gives them
  CONSENT_PAD: (token) => `/consent/${token}`,
  // What the QR printed on a prescription/lab report opens when scanned by
  VIEW_REPORT: (token) => `/view-report/${token}`,
  // "Share Records" break-glass — the doctor-has-a-laptop flow. The
  SHARE_RECORDS:          "/share-records",
  SHARE_RECORDS_TOKEN: (token) => `/share-records/${token}`,
  // Front door the patient reads out: the doctor opens this and types the
  SHARE_RECORDS_ENTRY:    "/share",
  SHARE_RECORDS_ENTRY_ALT: "/s",

  // Platform Admin
  PLATFORM: {
    DASHBOARD:          "/platform/dashboard",
    HOSPITALS:          "/platform/hospitals",
    HOSPITAL:    (id) => `/platform/hospitals/${id}`,
    SUBSCRIPTIONS:      "/platform/subscriptions",
    USERS:              "/platform/users",
    PATIENT_DELETIONS:  "/platform/patient-deletions",
    USAGE:              "/platform/usage",
    VACCINATION_TEMPLATES: "/platform/vaccination-templates",
    CLASSIFICATION_RULES: "/platform/classification-rules",
    DATA_PROTECTION:    "/platform/data-protection",
  },

  // Hospital Admin
  ADMIN: {
    DASHBOARD:          "/admin/dashboard",
    STAFF:              "/admin/staff",
    BRANCHES:           "/admin/branches",
    DEPARTMENTS:        "/admin/departments",
    SERVICES:           "/admin/services",
    PAYMENT_LEDGER:     "/admin/payment-ledger",
    COMPLIANCE:         "/admin/compliance",
    ROOMS:              "/admin/rooms",
    ROLES:              "/admin/roles",
    VACCINATION_SCHEDULE: "/admin/vaccination-schedule",
    DOCUMENT_TEMPLATES: "/admin/document-templates",
    CONSENT_FORM:       "/admin/consent-form",
    EMAIL_SETUP:        "/admin/email-setup",
    SETTINGS:           "/admin/settings",
    MY_PROFILE:         "/admin/my-profile",
  },

  // Doctor
  DOCTOR: {
    DASHBOARD:          "/doctor/dashboard",
    QUEUE:              "/doctor/queue",
    ENCOUNTER:   (id) => `/doctor/encounter/${id}`,
    PATIENTS:           "/doctor/patients",
    PATIENT:     (id) => `/doctor/patients/${id}`,
    SCHEDULE:           "/doctor/schedule",
    HISTORY:            "/doctor/history",
    MY_PROFILE:         "/doctor/my-profile",
  },

  // Lab technician
  LAB: {
    DASHBOARD:          "/lab/dashboard",
    REQUESTS:           "/lab/requests",
    REPORTS:            "/lab/reports",
    CATALOG:            "/lab/catalog",
    SAMPLE_TYPE_SETUP:  "/lab/sample-types",
    MY_PROFILE:         "/lab/my-profile",
  },

  // Nurse
  NURSE: {
    DASHBOARD:          "/nurse/dashboard",
    VITALS:             "/nurse/vitals",
    TASKS:              "/nurse/tasks",
    HISTORY:            "/nurse/history",
    MY_PROFILE:         "/nurse/my-profile",
  },

  // IPD: shared by doctors, nurses, front desk and the admin; shown only when the licence includes IPD
  IPD: {
    BEDS:       "/ipd/beds",
    ADMISSIONS: "/ipd/admissions",
    STAY:       (id) => `/ipd/stay/${id}`,
    THEATRE:    "/ipd/theatre",
    SETUP:      "/ipd/setup",
  },

  // Front Desk
  FRONT_DESK: {
    DASHBOARD:          "/front-desk/dashboard",
    ARRIVAL:            "/front-desk/arrival",
    OPD:                "/front-desk/opd",
    TRIAGE:             "/front-desk/triage",
    REGISTER_PATIENT:   "/front-desk/register-patient",
    PATIENTS:           "/front-desk/patients",
    APPOINTMENTS:       "/front-desk/appointments",
    QUEUE:              "/front-desk/queue",
    BILLING:            "/front-desk/billing",
    HISTORY:            "/front-desk/history",
    MY_PROFILE:         "/front-desk/my-profile",
  },



  // Patient Portal
  PATIENT: {
    DASHBOARD:          "/patient/dashboard",
    APPOINTMENTS:       "/patient/appointments",
    FIND:               "/patient/find",
    HOSPITALS:          "/patient/hospitals",
    HOSPITAL_DOCTORS:   (hospitalId) => `/patient/hospitals/${hospitalId}/doctors`,
    DOCTOR_PROFILE:     (hospitalId, doctorId) => `/patient/hospitals/${hospitalId}/doctors/${doctorId}`,
    RECORDS:            "/patient/records",
    MY_REPORTS:         "/patient/my-reports",
    SHARED_RECORDS_PRIVACY: "/patient/shared-records-privacy",
    PRIVACY_CONSENT:    "/patient/privacy-consent",
    HEALTH_SUMMARY:     "/patient/health-summary",
    NOTIFICATIONS:      "/patient/notifications",
    MY_PROFILE:         "/patient/my-profile",
    CORRECTION_REQUESTS: "/patient/correction-requests",
    EMERGENCY_QR:       "/patient/emergency-qr",
  },
};

export default ROUTES;
