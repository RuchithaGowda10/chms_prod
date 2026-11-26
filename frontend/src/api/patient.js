/** api/patient.js
 *  The one place patient-portal requests live. Pages and hooks call these functions instead of building
 *  `apiClient` + `API_ENDPOINTS.PORTAL.*` requests themselves. URLs, methods, params and response shapes are
 *  exactly the ones the backend already serves; this layer only adds shared response unwrapping, the
 *  `patient_awpid` scoping rule, request sharing (api/queryCache.js) and cache invalidation after writes.
 */
import { apiClient, API_ENDPOINTS, unwrap } from "./http";
import { fetchQuery, invalidateQueries, queryKey } from "./queryCache";

const P = API_ENDPOINTS.PORTAL;

/** `{ patient_awpid }` for a family member, `{}` for the signed-in patient. Accepts the selected patient object or a bare awpid. */
export function scopeToPatient(who) {
  const awpid = typeof who === "string" ? who : who?.awpid;
  return awpid ? { patient_awpid: awpid } : {};
}

// ── cache invalidation: what a write makes stale ─────────────────────────────
export const invalidate = {
  bookings:      () => invalidateQueries("/portal/my-bookings/"),
  slots:         () => invalidateQueries("/slots/"),
  profile:       () => invalidateQueries("/portal/profile/"),
  family:        () => invalidateQueries("/portal/family/"),
  notifications: () => invalidateQueries("/portal/notifications/"),
  documents:     () => invalidateQueries("/portal/documents/"),
  privacy:       () => invalidateQueries("/portal/records-privacy/"),
};

/** The `file_data` link of a document response (a signed URL or a data URI). */
export const fileLinkOf = (doc) => doc?.file_data || "";

export const patientApi = {
  // ── appointments ────────────────────────────────────────────────────────────
  /** Open slots for a doctor on a date → the `results` array. `fresh: true` skips the short-lived cache (live polling). */
  async listSlots(hospitalId, doctorId, date, { fresh = false } = {}) {
    const url = P.SLOTS(hospitalId, doctorId);
    const key = queryKey(url, { date });
    const body = await fetchQuery(key, () => apiClient.get(url, { params: { date } }).then(unwrap), { staleMs: 5_000, force: fresh });
    return body?.results || [];
  },
  /** The token number the next booking with this doctor on this date would get (null when it can't be told). */
  async nextToken(hospitalId, doctorId, date) {
    const res = await apiClient.get(P.NEXT_TOKEN(hospitalId, doctorId), { params: { date } });
    return unwrap(res)?.next_token ?? null;
  },
  async book(payload) {
    const res = await apiClient.post(P.BOOK, payload);
    invalidate.bookings(); invalidate.slots();
    return res;
  },
  async cancelBooking(id) {
    const res = await apiClient.post(P.CANCEL_BOOKING(id));
    invalidate.bookings(); invalidate.slots();
    return res;
  },
  async rescheduleBooking(id, payload) {
    const res = await apiClient.post(P.RESCHEDULE_BOOKING(id), payload);
    invalidate.bookings(); invalidate.slots();
    return res;
  },

  /** Doctors of one hospital (shares its cache entry with useHospitalDoctors, so no duplicate request). */
  listHospitalDoctors: (hospitalId) => fetchQuery(queryKey(P.DOCTORS(hospitalId), {}), () => apiClient.get(P.DOCTORS(hospitalId)).then(unwrap), { staleMs: 30_000 }),

  // ── profile and family ──────────────────────────────────────────────────────
  async updateProfile(body) {
    const res = await apiClient.patch(P.PROFILE, body);
    invalidate.profile();
    invalidateQueries("/portal/health-summary/");   // the Health Summary shows the blood group
    return res;
  },
  async createFamilyMember(body) {
    const res = await apiClient.post(P.FAMILY, body);
    invalidate.family();
    return res;
  },
  async updateFamilyMember(awpid, body) {
    const res = await apiClient.patch(P.FAMILY_DETAIL(awpid), body);
    invalidate.family();
    return res;
  },
  async deleteFamilyMember(awpid) {
    const res = await apiClient.delete(P.FAMILY_DETAIL(awpid));
    invalidate.family();
    return res;
  },

  // ── documents ───────────────────────────────────────────────────────────────
  /** Document metadata plus a signed file link. `download: true` asks for the download variant. */
  async getDocument(id, { patient, download = false } = {}) {
    const res = await apiClient.get(P.DOCUMENT(id), { params: { ...scopeToPatient(patient), ...(download ? { download: 1 } : {}) } });
    return unwrap(res);
  },
  async updateDocument(id, payload, { patient } = {}) {
    const res = await apiClient.patch(P.DOCUMENT(id), payload, { params: scopeToPatient(patient) });
    invalidate.documents();
    return res;
  },
  async deleteDocument(id, { patient } = {}) {
    const res = await apiClient.delete(P.DOCUMENT(id), { params: scopeToPatient(patient) });
    invalidate.documents();
    return res;
  },

  // ── report types and upload batches ─────────────────────────────────────────
  /** { code: name } for every type a report can be filed under; changes rarely, so it is kept for ten minutes. */
  async documentTypes() {
    const url = API_ENDPOINTS.RECORDS.TYPES;
    const body = await fetchQuery(queryKey(url, {}), () => apiClient.get(url).then(unwrap), { staleMs: 10 * 60_000 });
    return Object.fromEntries((body?.types || []).map((t) => [t.code, t.label]));
  },
  /** One upload batch: { total_files, progress_percent, status: "processing" | "completed", counts, documents }. */
  async uploadBatch(id, { patient } = {}) {
    const res = await apiClient.get(API_ENDPOINTS.RECORDS.BATCH(id), { params: scopeToPatient(patient) });
    return unwrap(res);
  },

  // ── notifications ───────────────────────────────────────────────────────────
  async markNotificationRead(hospitalDb, id) {
    const res = await apiClient.post(P.NOTIFICATION_READ(hospitalDb, id));
    invalidate.notifications();
    return res;
  },

  // ── shared-records privacy ──────────────────────────────────────────────────
  getPrivacy: (params) => apiClient.get(P.RECORDS_PRIVACY, { params }).then(r => unwrap(r) ?? {}),
  async updatePrivacy(patch) {
    const res = await apiClient.put(P.RECORDS_PRIVACY, patch);
    invalidate.privacy();
    return res;
  },
  async togglePrivacy(docId, makePrivate) {
    const res = await apiClient.post(P.RECORDS_PRIVACY_TOGGLE, { doc_id: docId, private: makePrivate });
    invalidate.privacy();
    return res;
  },
  // ── privacy & consent (DPDP) ────────────────────────────────────────────────
  getConsentStatus: (who) => apiClient.get(P.CONSENT_STATUS, { params: scopeToPatient(who) }).then(r => unwrap(r) ?? {}),
  sendConsentCode: () => apiClient.post(P.CONSENT_SEND_CODE).then(r => unwrap(r) ?? {}),
  async signConsent(who, body) {
    const res = await apiClient.post(P.CONSENT_SIGN, body, { params: scopeToPatient(who) });
    invalidate.documents();
    return res;
  },
  getConsents: (who) => apiClient.get(P.CONSENTS, { params: scopeToPatient(who) }).then(r => unwrap(r) ?? {}),
  saveConsent: (who, purpose, granted) => apiClient.post(P.CONSENTS, { purpose, granted }, { params: scopeToPatient(who) }).then(r => unwrap(r) ?? {}),
  getAccessHistory: (who) => apiClient.get(P.ACCESS_HISTORY, { params: scopeToPatient(who) }).then(r => unwrap(r) ?? {}),
  getSharedWith: (who) => apiClient.get(P.SHARED_WITH, { params: scopeToPatient(who) }).then(r => unwrap(r) ?? {}),
  getRightsRequests: (who) => apiClient.get(P.RIGHTS_REQUESTS, { params: scopeToPatient(who) }).then(r => unwrap(r) ?? []),
  sendRightsRequest: (who, kind, message) => apiClient.post(P.RIGHTS_REQUESTS, { kind, message }, { params: scopeToPatient(who) }).then(r => unwrap(r) ?? {}),
  getPrivacyContact: () => apiClient.get(P.PRIVACY_CONTACT).then(r => unwrap(r) ?? {}),
  /** The patient's data as a JSON file → { blob, filename }. */
  async downloadMyData(who) {
    const res = await apiClient.get(P.MY_DATA, { params: scopeToPatient(who), responseType: "blob" });
    const name = /filename="?([^";]+)"?/.exec(res.headers?.["content-disposition"] || "")?.[1] || "my-data.json";
    return { blob: res.data, filename: name };
  },
  async revealDocuments(token, docIds, scope) {
    const res = await apiClient.post(P.RECORDS_SHARE_REVEAL(token), { doc_ids: Array.isArray(docIds) ? docIds : [docIds], scope });
    invalidate.privacy();
    return res;
  },
};

/** Open a patient document's file in a new tab (best effort: does nothing when there is no preview). */
export async function openPatientDocument(id, options) {
  try {
    const link = fileLinkOf(await patientApi.getDocument(id, options));
    if (link) window.open(link, "_blank", "noopener");
  } catch {
    // no preview available
  }
}

/** Keeps only the bookings that belong to the person selected in the sidebar (Myself = the signed-in patient's own record). */
export function bookingsForPatient(bookings, selectedPatient, ownAwpid) {
  return (bookings || []).filter(b => (selectedPatient?.isSelf
    ? !b.patient_awpid || !ownAwpid || b.patient_awpid === ownAwpid
    : b.patient_awpid === selectedPatient?.awpid));
}
