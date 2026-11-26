/** components/hospital-admin/staffConfig.js — what the staff form needs to know about roles, qualifications and working days. */

export const ROLE_LABELS = {
  hospital_admin: { label: "Hospital Admin", color: "#7c3aed" },
  doctor:         { label: "Doctor",         color: "#0ea5e9" },
  nurse:          { label: "Nurse",          color: "#16a34a" },
  front_desk:     { label: "Front Desk",     color: "#B07C24" },
  lab_tech:       { label: "Lab Technician", color: "#0891b2" },
};

export const ROLES = Object.keys(ROLE_LABELS);

/** Which professional details to ask for, per non-doctor role. */
export const ROLE_BASICS = {
  nurse:          { license: true,  licenseLabel: "Nursing Council Registration No." },
  front_desk:     { license: false },
  lab_tech:       { license: true,  licenseLabel: "Professional Registration No. (if applicable)" },
  hospital_admin: { license: false },
};

export const SPECIALISATIONS = [
  "General Physician", "General Medicine", "Family Medicine", "Cardiology",
  "Dermatology", "ENT (Otorhinolaryngology)", "Gynaecology & Obstetrics",
  "Orthopedics", "Pediatrics", "Psychiatry", "Neurology", "Nephrology",
  "Urology", "Gastroenterology", "Endocrinology", "Pulmonology",
  "Oncology", "Ophthalmology", "General Surgery", "Anesthesiology",
  "Radiology", "Pathology", "Emergency Medicine", "Rheumatology",
  "Infectious Disease", "Nutrition & Dietetics", "Dentistry",
  "Physiotherapy", "Diabetology", "Geriatrics",
];

export const QUALIFICATIONS_BY_ROLE = {
  doctor: [
    "MBBS", "MBBS, MD (General Medicine)", "MBBS, MS (General Surgery)",
    "MBBS, MD (Pediatrics)", "MBBS, MD (Dermatology)", "MBBS, MS (Orthopedics)",
    "MBBS, MD (Obstetrics & Gynaecology)", "MBBS, MD (Psychiatry)",
    "MBBS, MD, DM (Cardiology)", "MBBS, MD, DM (Neurology)",
    "MBBS, MD, DM (Nephrology)", "MBBS, MS, MCh", "MBBS, DNB",
    "BDS", "BDS, MDS", "BAMS", "BHMS", "BUMS",
  ],
  nurse: ["ANM", "GNM", "BSc Nursing", "Post Basic BSc Nursing", "MSc Nursing"],
  lab_tech: ["DMLT", "BSc MLT", "MSc MLT", "BSc Biotechnology", "DMRT"],
  front_desk: ["12th Pass", "Graduate (Any Discipline)", "BBA", "Diploma in Hospital Management"],
  hospital_admin: ["Graduate (Any Discipline)", "MBA (Hospital Administration)", "MHA", "PGDHM"],
};

export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Mon-Fri 9 to 5, used as the starting point for a doctor's working hours. */
export function defaultSchedule() {
  return DAYS.map((_, i) => ({ day_of_week: i, is_available: i < 5, start_time: "09:00", end_time: "17:00" }));
}

/** How a staff member's role is shown: a label and a colour (a custom role takes the colour of the role it acts as). */
export function roleDisplay(staff) {
  if (staff.role !== "custom") {
    return ROLE_LABELS[staff.role] || (staff.role === "all" ? { label: "Solo Practitioner", color: "#0f766e" } : { label: staff.role, color: "#64748b" });
  }
  const actsAs = staff.custom_role_acts_as || [];
  const color = actsAs.length === 1 ? ROLE_LABELS[actsAs[0]]?.color : "#64748b";
  return { label: staff.custom_role_name || "Custom Role", color: color || "#64748b" };
}

/** True when this staff member (or the role being chosen) works as a doctor. */
export const actsAsDoctor = (staff) => staff.role === "doctor" || staff.role === "all" || (staff.custom_role_acts_as || []).includes("doctor");
