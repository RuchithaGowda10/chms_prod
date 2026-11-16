/** hooks/usePatientData.js
 *  Shared, cached reads for the patient portal. Every page that needs the same data calls the same hook and the
 *  request is made once (see api/queryCache.js); writes in api/patient.js invalidate the right entries.
 */
import API_ENDPOINTS from "../config/api.config";
import { scopeToPatient } from "../api/patient";
import { usePortalQuery } from "./usePortalQuery";

const P = API_ENDPOINTS.PORTAL;

/** The signed-in patient's own profile. Pass `skip` when it isn't needed (e.g. viewing a family member). */
export const usePatientProfile = (opts) => usePortalQuery(P.PROFILE, opts);

/** Hospitals available to the patient; `params` may carry `lat` / `lng` for distance sorting. */
export const useHospitals = (params = {}, opts) => usePortalQuery(P.HOSPITALS, { params, ...opts });

export const useSpecialties = () => usePortalQuery(P.SPECIALTIES, { staleMs: 5 * 60_000 });

export const usePlatformStats = () => usePortalQuery(P.STATS, { staleMs: 60_000 });

export const useHospitalDoctors = (hospitalId, opts) => usePortalQuery(hospitalId ? P.DOCTORS(hospitalId) : null, opts);

export const useDoctor = (hospitalId, doctorId) => usePortalQuery(P.DOCTOR_DETAIL(hospitalId, doctorId));

/** The first page of the patient's bookings (every family member's); polls so queue status stays live. */
export const useMyBookings = (opts) => usePortalQuery(P.MY_BOOKINGS, { pollMs: 20_000, ...opts });

/** Notification list plus `unread_count`; the top-bar bell and the Notifications page share it. */
export const useNotificationSummary = (who, opts) => usePortalQuery(P.NOTIFICATIONS, { params: scopeToPatient(who), pollMs: 60_000, ...opts });

export const useDocumentCounts = (who) => usePortalQuery(P.DOCUMENT_COUNTS, { params: scopeToPatient(who) });

export const useTimeline = (who, limit = 50, opts) => usePortalQuery(P.TIMELINE, { params: { ...scopeToPatient(who), limit }, ...opts });

export const useHealthSummary = (who) => usePortalQuery(P.HEALTH_SUMMARY, { params: scopeToPatient(who) });
