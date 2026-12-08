/** api/ipd.js — /api/v1/ipd/ (beds, stays, ward work, procedures, discharge, IPD setup). Every call returns the response's inner `data`. */
import { http, unwrap } from "./http";

const BASE = "/api/v1/ipd";
const get  = (url, params) => http.get(`${BASE}${url}`, { params }).then(unwrap);
const post = (url, body)   => http.post(`${BASE}${url}`, body || {}).then(r => ({ data: unwrap(r), message: r?.data?.message }));
const patch = (url, body)  => http.patch(`${BASE}${url}`, body || {}).then(r => ({ data: unwrap(r), message: r?.data?.message }));
const put  = (url, body)   => http.put(`${BASE}${url}`, body || {}).then(r => ({ data: unwrap(r), message: r?.data?.message }));
const del  = (url, params) => http.delete(`${BASE}${url}`, { params }).then(r => ({ message: r?.data?.message }));

export const ipdApi = {
  options:        ()             => get("/options/"),
  settings:       ()             => get("/settings/"),
  saveSettings:   (body)         => patch("/settings/", body),
  beds:           (params)       => get("/beds/", params),
  addBed:         (body)         => post("/beds/", body),
  updateBed:      (id, body)     => patch(`/beds/${id}/`, body),
  wards:          ()             => get("/wards/"),
  addShift:       (body)         => post("/wards/", body),
  removeShift:    (block)        => del("/wards/", { block }),
  setBedPrice:    (id, service)  => patch(`/room-types/${id}/`, { bed_charge: service || null }),
  medicines:      (params)       => get("/medicines/", params),
  addMedicine:    (body)         => post("/medicines/", body),
  updateMedicine: (id, body)     => patch(`/medicines/${id}/`, body),

  admissions:     (params)       => get("/admissions/", params),
  requestAdmission: (body)       => post("/admissions/", body),
  admission:      (id)           => get(`/admissions/${id}/`),
  admit:          (id, body)     => post(`/admissions/${id}/admit/`, body),
  cancel:         (id, body)     => post(`/admissions/${id}/cancel/`, body),
  askDoctor:      (body)         => post("/admissions/ask/", body),
  confirmAsk:     (id, body)     => post(`/admissions/${id}/confirm/`, body),
  saveDetails:    (id, body)     => post(`/admissions/${id}/details/`, body),
  reserveBed:     (id, bed)      => post(`/admissions/${id}/reserve/`, { bed }),
  moveBed:        (id, body)     => post(`/admissions/${id}/bed/`, body),
  moveDepartment: (id, body)     => post(`/admissions/${id}/department/`, body),
  startDischarge: (id, body)     => post(`/admissions/${id}/discharge/start/`, body),
  discharge:      (id, body)     => post(`/admissions/${id}/discharge/`, body),

  notes:          (id, type)     => get(`/admissions/${id}/notes/`, type ? { type } : undefined),
  addNote:        (id, body)     => post(`/admissions/${id}/notes/`, body),
  voidNote:       (noteId, reason) => post(`/notes/${noteId}/void/`, { reason }),
  vitals:         (id)           => get(`/admissions/${id}/vitals/`),
  addVitals:      (id, body)     => post(`/admissions/${id}/vitals/`, body),
  voidVitals:     (vid, reason)  => post(`/vitals/${vid}/void/`, { reason }),
  orders:         (id)           => get(`/admissions/${id}/orders/`),
  addOrder:       (id, body)     => post(`/admissions/${id}/orders/`, body),
  stopOrder:      (oid, reason)  => post(`/orders/${oid}/stop/`, { reason }),
  giveAsNeeded:   (oid, note)    => post(`/orders/${oid}/give/`, { note }),
  chart:          (id, date)     => get(`/admissions/${id}/chart/`, date ? { date } : undefined),
  chartDose:      (doseId, body) => post(`/doses/${doseId}/`, body),
  issues:         (id)           => get(`/admissions/${id}/issues/`),
  issue:          (id, body)     => post(`/admissions/${id}/issues/`, body),
  bill:           (id)           => get(`/admissions/${id}/bill/`),
  refreshBill:    (id)           => post(`/admissions/${id}/bill/`).then(r => r.data),
  lab:            (id)           => get(`/admissions/${id}/lab/`),
  orderLab:       (id, body)     => post(`/admissions/${id}/lab/`, body),
  summary:        (id)           => get(`/admissions/${id}/summary/`),
  saveSummary:    (id, body)     => patch(`/admissions/${id}/summary/`, body),
  signSummary:    (id)           => post(`/admissions/${id}/summary/sign/`),
  summaryPdf:     (id)           => get(`/admissions/${id}/summary/pdf/`),
  summaryTemplate: (id, template) => post(`/admissions/${id}/summary/template/`, { template }),
  generateSummary: (id, body)    => post(`/admissions/${id}/summary/generate/`, body),
  insurance:      (id)           => get(`/admissions/${id}/insurance/`),
  saveInsurance:  (id, body)     => put(`/admissions/${id}/insurance/`, body),

  procedures:     (params)       => get("/procedures/", params),
  addProcedure:   (body)         => post("/procedures/", body),
  updateProcedure: (id, body)    => patch(`/procedures/${id}/`, body),
};

export const STAY_STATUS = {
  AQ: { label: "Pending physician confirmation", badge: "badge--error" },
  RQ: { label: "Requested", badge: "badge--warning" }, AD: { label: "Admitted", badge: "badge--success" },
  DI: { label: "Discharging", badge: "badge--primary" },
  DC: { label: "Discharged", badge: "badge--neutral" }, CN: { label: "Cancelled", badge: "badge--error" },
};

export const PROCEDURE_STATUS = {
  SC: { label: "Scheduled", badge: "badge--info" }, PR: { label: "In progress", badge: "badge--warning" },
  DN: { label: "Done", badge: "badge--success" }, CN: { label: "Cancelled", badge: "badge--error" },
};

export const fmtDateTime = (iso) => iso ? new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
export const fmtTime = (iso) => iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "—";

export const TRIAGE = {
  R: { label: "Red (immediate)", short: "Red", badge: "badge--error" },
  A: { label: "Amber (urgent)", short: "Amber", badge: "badge--warning" },
  G: { label: "Green (non-urgent)", short: "Green", badge: "badge--success" },
};
export const ARRIVAL_MODES = { walk_in: "Walk-in", ambulance: "Ambulance", police: "Police", referred: "Referral" };
