"""python manage.py seed_hospital_demo [--hospital cp_sphera_hospitals] [--skip-activity]

A realistic demo for one hospital: two branches with floors, departments, consultation rooms, wards and beds; doctors, nurses, front desk and lab
staff (password demo@123) with their places, OPD hours, consultation rooms and ward shifts; user groups; the price list (consultations, bed charges,
nursing, procedures, surgery, radiology, packages), payment modes, medicines and lab tests; the IPD rules. Then the activity: patients, OPD visits
with vitals, consultations, prescriptions, bills and payments (through the API, as the front desk, nurse and doctor would), and inpatient stays in
every state with notes, readings, medicine charts, issues, lab tests, procedures, insurance, discharge summaries and bills.

Setup is matched by name / phone, so running again adds only what is missing; the activity too (patients are reused, a patient with a visit or a
stay is not given another). No message leaves the server: e-mail and SMS are switched off and the LLM is not called while it runs."""
import json
import random
from datetime import datetime, time, timedelta
from decimal import Decimal
from unittest import mock

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import F
from django.test import Client, override_settings
from django.utils import timezone

PASSWORD = "demo@123"
MAIN, SECOND = "Sphera Hospitals", "Sphera Hospitals - Jayanagar"

BRANCHES = {
    MAIN: {"branch_code": "SPH", "address": "Plot 12, Outer Ring Road, Marathahalli", "city": "Bengaluru", "state": "Karnataka", "pincode": "560037",
           "phone": "08041230000"},
    SECOND: {"branch_code": "SPJ", "address": "No. 45, 11th Main, 4th Block, Jayanagar", "city": "Bengaluru", "state": "Karnataka", "pincode": "560011",
             "phone": "08041230500"},
}
FLOORS = {MAIN: [("Ground Floor", 0), ("First Floor", 1), ("Second Floor", 2), ("Third Floor", 3)], SECOND: [("Ground Floor", 0), ("First Floor", 1)]}

# department: (code, branches, floor at the main branch)
DEPARTMENTS = {
    "General Medicine": ("GM", (MAIN, SECOND), "Ground Floor"),
    "General Surgery": ("GS", (MAIN,), "Ground Floor"),
    "Orthopaedics": ("ORT", (MAIN,), "Ground Floor"),
    "Obstetrics & Gynaecology": ("OBG", (MAIN, SECOND), "Ground Floor"),
    "Paediatrics": ("PED", (MAIN, SECOND), "Ground Floor"),
    "Cardiology": ("CAR", (MAIN,), "Ground Floor"),
    "ENT": ("ENT", (MAIN,), "Ground Floor"),
    "Emergency & Trauma": ("ER", (MAIN,), "Ground Floor"),
    "Anaesthesiology": ("ANS", (MAIN,), "Third Floor"),
}

# room type: bed charge per day (None: not a bed room)
ROOM_TYPES = [("General Ward", 1200), ("Semi-Private", 2500), ("Private", 4000), ("Deluxe Suite", 7500), ("ICU", 9000), ("HDU", 6000),
              ("NICU", 8000), ("Day Care", 1500), ("Consultation Room", None), ("Operation Theatre", None)]
DEPOSITS = {"General Ward": 5000, "Semi-Private": 10000, "Private": 20000, "Deluxe Suite": 30000, "ICU": 50000, "HDU": 30000, "NICU": 40000}

# branch, floor, room, room type, department, beds (list of numbers)
def _beds(prefix, n):
    return [f"{prefix}{i}" for i in range(1, n + 1)]


ROOMS = [
    (MAIN, "Ground Floor", "OPD 1", "Consultation Room", "General Medicine", []),
    (MAIN, "Ground Floor", "OPD 2", "Consultation Room", "General Medicine", []),
    (MAIN, "Ground Floor", "OPD 3", "Consultation Room", "General Surgery", []),
    (MAIN, "Ground Floor", "OPD 4", "Consultation Room", "Orthopaedics", []),
    (MAIN, "Ground Floor", "OPD 5", "Consultation Room", "Obstetrics & Gynaecology", []),
    (MAIN, "Ground Floor", "OPD 6", "Consultation Room", "Paediatrics", []),
    (MAIN, "Ground Floor", "OPD 7", "Consultation Room", "Cardiology", []),
    (MAIN, "Ground Floor", "OPD 8", "Consultation Room", "ENT", []),
    (MAIN, "Ground Floor", "Emergency Observation", "General Ward", "Emergency & Trauma", _beds("ER-", 6)),
    (MAIN, "First Floor", "Male General Ward", "General Ward", "General Medicine", _beds("MGW-", 12)),
    (MAIN, "First Floor", "Female General Ward", "General Ward", "General Medicine", _beds("FGW-", 12)),
    (MAIN, "First Floor", "Paediatric Ward", "General Ward", "Paediatrics", _beds("PW-", 8)),
    (MAIN, "First Floor", "Day Care Unit", "Day Care", None, _beds("DC-", 6)),
] + [(MAIN, "Second Floor", f"Room {n}", "Semi-Private", None, [f"{n}-A", f"{n}-B"]) for n in range(201, 207)] \
  + [(MAIN, "Second Floor", f"Room {n}", "Private", None, [f"{n}"]) for n in range(207, 215)] \
  + [(MAIN, "Second Floor", f"Suite {n}", "Deluxe Suite", None, [f"{n}"]) for n in (215, 216)] + [
    (MAIN, "Third Floor", "ICU", "ICU", None, _beds("ICU-", 8)),
    (MAIN, "Third Floor", "HDU", "HDU", None, _beds("HDU-", 6)),
    (MAIN, "Third Floor", "NICU", "NICU", "Paediatrics", _beds("NICU-", 6)),
    (MAIN, "Third Floor", "OT 1", "Operation Theatre", "General Surgery", []),
    (MAIN, "Third Floor", "OT 2", "Operation Theatre", "Orthopaedics", []),
    (MAIN, "Third Floor", "Labour Room", "Operation Theatre", "Obstetrics & Gynaecology", []),
    (SECOND, "Ground Floor", "OPD 1", "Consultation Room", "General Medicine", []),
    (SECOND, "Ground Floor", "OPD 2", "Consultation Room", "Paediatrics", []),
    (SECOND, "Ground Floor", "OPD 3", "Consultation Room", "Obstetrics & Gynaecology", []),
    (SECOND, "First Floor", "General Ward", "General Ward", "General Medicine", _beds("GW-", 10)),
] + [(SECOND, "First Floor", f"Room {n}", "Private", None, [f"J{n}"]) for n in range(101, 105)]

# role, first, last, phone, branch, department, extra
DOCTORS = [
    ("Arvind", "Rao", "9845010001", MAIN, "General Medicine", "MD (General Medicine)", 18, 800, "OPD 1", "Diabetes, hypertension, fever"),
    ("Kavya", "Menon", "9845010002", MAIN, "General Medicine", "MD (General Medicine)", 9, 700, "OPD 2", "Infectious diseases"),
    ("Suresh", "Hegde", "9845010003", MAIN, "General Surgery", "MS (General Surgery)", 20, 1000, "OPD 3", "Laparoscopic surgery, hernia"),
    ("Nikhil", "Shetty", "9845010004", MAIN, "Orthopaedics", "MS (Orthopaedics)", 12, 1000, "OPD 4", "Joint replacement, sports injuries"),
    ("Priya", "Raghavan", "9845010005", MAIN, "Obstetrics & Gynaecology", "MD, DGO", 15, 900, "OPD 5", "High-risk pregnancy"),
    ("Ananya", "Iyer", "9845010006", MAIN, "Paediatrics", "MD (Paediatrics)", 10, 700, "OPD 6", "Newborn care, asthma"),
    ("Rahul", "Kulkarni", "9845010007", MAIN, "Cardiology", "DM (Cardiology)", 14, 1200, "OPD 7", "Heart failure, angioplasty"),
    ("Meera", "Pillai", "9845010008", MAIN, "ENT", "MS (ENT)", 8, 700, "OPD 8", "Sinus surgery"),
    ("Farhan", "Siddiqui", "9845010009", MAIN, "Emergency & Trauma", "MD (Emergency Medicine)", 7, 800, None, "Trauma care"),
    ("Lakshmi", "Narayan", "9845010010", MAIN, "Anaesthesiology", "MD (Anaesthesiology)", 16, 900, None, "Regional anaesthesia"),
    ("Deepa", "Krishnan", "9845010011", SECOND, "General Medicine", "MD (General Medicine)", 11, 700, "OPD 1", "Thyroid, diabetes"),
    ("Vivek", "Bhat", "9845010012", SECOND, "Paediatrics", "MD (Paediatrics)", 6, 600, "OPD 2", "Vaccination, child nutrition"),
]
NURSES = [
    ("Mary", "Joseph", "9845020001", MAIN, "Male General Ward", "Ward Sister"), ("Anitha", "Kumari", "9845020002", MAIN, "Male General Ward", None),
    ("Shalini", "Gowda", "9845020003", MAIN, "Female General Ward", None), ("Reshma", "Banu", "9845020004", MAIN, "Female General Ward", None),
    ("Divya", "Nair", "9845020005", MAIN, "ICU", "Ward Sister"), ("Pooja", "Shetty", "9845020006", MAIN, "ICU", None),
    ("Sunitha", "Rao", "9845020007", MAIN, "Paediatric Ward", None), ("Jincy", "Thomas", "9845020008", MAIN, "Room 201", None),
    ("Kavitha", "Prakash", "9845020009", SECOND, "General Ward", None), ("Rekha", "Murthy", "9845020010", SECOND, "General Ward", None),
]
FRONT_DESK = [("Ramesh", "Kumar", "9845030001", MAIN, None), ("Swathi", "Manjunath", "9845030002", MAIN, "Billing Executive"),
              ("Imran", "Pasha", "9845030003", MAIN, None), ("Harini", "Venkatesh", "9845030004", SECOND, None)]
LAB_TECHS = [("Manjunath", "Swamy", "9845040001", MAIN), ("Nandini", "Prasad", "9845040002", SECOND)]

# group, role key, modules
GROUPS = [("Ward Sister", "nurse", ["patients", "opd", "ipd", "reports"]),
          ("Billing Executive", "front_desk", ["patients", "opd", "billing", "compliance", "reports", "ipd"]),
          ("Duty Medical Officer", "doctor", ["patients", "opd", "lab", "ipd", "reports"])]

CATEGORIES = ["Registration", "Consultation", "Bed Charges", "Nursing & Ward", "Procedures", "Surgery", "Laboratory", "Radiology", "Packages", "Other"]
# category, code, name, price, tax
SERVICES = [
    ("Registration", "REG-NEW", "Registration Fee", 150, 0),
    ("Consultation", "CON-GEN", "General Consultation", 700, 0), ("Consultation", "CON-SPL", "Specialist Consultation", 1000, 0),
    ("Consultation", "CON-SUP", "Super-specialist Consultation", 1200, 0), ("Consultation", "CON-FUP", "Follow-up Consultation", 400, 0),
    ("Consultation", "CON-ER", "Emergency Consultation", 1000, 0), ("Consultation", "CON-IPV", "Doctor's Visit (Inpatient)", 600, 0),
    ("Nursing & Ward", "NUR-DAY", "Nursing Charges (per day)", 800, 0), ("Nursing & Ward", "NUR-ICU", "ICU Monitoring (per day)", 2500, 0),
    ("Nursing & Ward", "NUR-O2", "Oxygen (per hour)", 150, 0), ("Nursing & Ward", "NUR-DIET", "Dietitian Consultation", 400, 0),
    ("Procedures", "PRC-DRS", "Wound Dressing", 300, 0), ("Procedures", "PRC-INJ", "Injection Administration", 100, 0),
    ("Procedures", "PRC-NEB", "Nebulisation", 250, 0), ("Procedures", "PRC-CATH", "Urinary Catheterisation", 500, 0),
    ("Procedures", "PRC-SUT", "Suturing (minor)", 800, 0), ("Procedures", "PRC-ECG", "ECG", 300, 0), ("Procedures", "PRC-PHY", "Physiotherapy Session", 500, 0),
    ("Procedures", "PRC-ECHO", "2D Echocardiography", 2500, 0), ("Procedures", "PRC-TMT", "Treadmill Test (TMT)", 2000, 0),
    ("Surgery", "SUR-APP", "Laparoscopic Appendicectomy", 55000, 0), ("Surgery", "SUR-CHOL", "Laparoscopic Cholecystectomy", 65000, 0),
    ("Surgery", "SUR-HER", "Inguinal Hernia Repair (Mesh)", 45000, 0), ("Surgery", "SUR-LSCS", "Caesarean Section (LSCS)", 50000, 0),
    ("Surgery", "SUR-NVD", "Normal Delivery", 25000, 0), ("Surgery", "SUR-ORIF", "ORIF - Fracture Fixation", 70000, 0),
    ("Surgery", "SUR-TKR", "Total Knee Replacement (one knee)", 185000, 0), ("Surgery", "SUR-TONS", "Tonsillectomy", 30000, 0),
    ("Surgery", "SUR-OT", "Operation Theatre Charges", 8000, 0),
    ("Radiology", "RAD-CXR", "X-Ray Chest PA", 450, 0), ("Radiology", "RAD-XEXT", "X-Ray Extremity (2 views)", 600, 0),
    ("Radiology", "RAD-USGA", "Ultrasound Abdomen", 1500, 0), ("Radiology", "RAD-USGO", "Obstetric Ultrasound", 1800, 0),
    ("Radiology", "RAD-CTB", "CT Brain (plain)", 3500, 0), ("Radiology", "RAD-MRIK", "MRI Knee", 7500, 0),
    ("Other", "OTH-MRC", "Medical Records Copy", 200, 18), ("Other", "OTH-AMB", "Ambulance (within city)", 1500, 0),
]
PACKAGES = [("PKG-PHY5", "Physiotherapy - 5 Sessions", 2200, "PRC-PHY", 5, 60), ("PKG-FUP3", "Follow-up Pack - 3 Visits", 1000, "CON-FUP", 3, 90)]
PAYMENT_MODES = ["Cash", "Card", "UPI", "Net Banking", "Cheque", "Insurance"]

# name, generic, strength, form, price
MEDICINES = [
    ("Dolo 650", "Paracetamol", "650 mg", "TB", 3), ("Calpol Syrup", "Paracetamol", "120 mg/5 ml", "SY", 45), ("Augmentin 625", "Amoxicillin + Clavulanic acid", "625 mg", "TB", 22),
    ("Azithral 500", "Azithromycin", "500 mg", "TB", 24), ("Pan 40", "Pantoprazole", "40 mg", "TB", 9), ("Pan IV", "Pantoprazole", "40 mg", "IN", 55),
    ("Ondem 4", "Ondansetron", "4 mg", "TB", 7), ("Emeset Injection", "Ondansetron", "4 mg/2 ml", "IN", 18), ("Glycomet 500", "Metformin", "500 mg", "TB", 2),
    ("Amlong 5", "Amlodipine", "5 mg", "TB", 3), ("Telma 40", "Telmisartan", "40 mg", "TB", 8), ("Ecosprin 75", "Aspirin", "75 mg", "TB", 1),
    ("Atorva 20", "Atorvastatin", "20 mg", "TB", 9), ("Clopilet 75", "Clopidogrel", "75 mg", "TB", 6), ("Lasix 40", "Furosemide", "40 mg", "TB", 2),
    ("Lasix Injection", "Furosemide", "20 mg/2 ml", "IN", 14), ("Monocef 1 g", "Ceftriaxone", "1 g", "IN", 62), ("Taxim 1 g", "Cefotaxime", "1 g", "IN", 48),
    ("Metrogyl IV", "Metronidazole", "500 mg/100 ml", "IF", 32), ("Normal Saline 500 ml", "Sodium chloride 0.9%", "500 ml", "IF", 35),
    ("Ringer Lactate 500 ml", "Compound sodium lactate", "500 ml", "IF", 40), ("DNS 500 ml", "Dextrose 5% + NaCl 0.9%", "500 ml", "IF", 38),
    ("Actrapid", "Insulin (regular)", "40 IU/ml", "IN", 160), ("Tramazac 50", "Tramadol", "50 mg", "CP", 6), ("Dynapar AQ", "Diclofenac", "75 mg/ml", "IN", 25),
    ("Asthalin Inhaler", "Salbutamol", "100 mcg", "IH", 145), ("Budecort Respules", "Budesonide", "0.5 mg", "OT", 28), ("Duolin Respules", "Levosalbutamol + Ipratropium", "2.5 ml", "OT", 22),
    ("Betadine Ointment", "Povidone-iodine", "5% w/w", "OI", 85), ("Moxicip Eye Drops", "Moxifloxacin", "0.5%", "DR", 95),
    ("Enoxa 40", "Enoxaparin", "40 mg/0.4 ml", "IN", 380), ("Shelcal 500", "Calcium + Vitamin D3", "500 mg", "TB", 7), ("Ferrous Sulphate", "Ferrous sulphate", "200 mg", "TB", 1),
]
# code, name, sample, turnaround hours, price
LAB_TESTS = [
    ("LAB-CBC", "Complete Blood Count (CBC)", "blood", 4, 350), ("LAB-ESR", "ESR", "blood", 4, 150), ("LAB-FBS", "Blood Sugar - Fasting", "blood", 2, 100),
    ("LAB-PPBS", "Blood Sugar - Post Prandial", "blood", 2, 100), ("LAB-RBS", "Blood Sugar - Random", "blood", 1, 90), ("LAB-HBA1C", "HbA1c", "blood", 24, 550),
    ("LAB-LFT", "Liver Function Test", "blood", 6, 700), ("LAB-KFT", "Renal Function Test", "blood", 6, 650), ("LAB-LIP", "Lipid Profile", "blood", 6, 650),
    ("LAB-TSH", "Thyroid Profile (T3, T4, TSH)", "blood", 24, 600), ("LAB-ELEC", "Serum Electrolytes", "blood", 4, 450), ("LAB-CRP", "C-Reactive Protein", "blood", 4, 450),
    ("LAB-NS1", "Dengue NS1 Antigen", "blood", 6, 650), ("LAB-WID", "Widal Test", "blood", 6, 250), ("LAB-PTINR", "PT / INR", "blood", 4, 400),
    ("LAB-TROP", "Troponin I", "blood", 2, 1100), ("LAB-BGRP", "Blood Group & Rh", "blood", 2, 150), ("LAB-VIRAL", "HIV / HBsAg / HCV Screening", "blood", 24, 900),
    ("LAB-BCS", "Blood Culture & Sensitivity", "blood", 72, 1200), ("LAB-URM", "Urine Routine & Microscopy", "urine", 3, 200),
    ("LAB-UCS", "Urine Culture & Sensitivity", "urine", 72, 800), ("LAB-STOOL", "Stool Routine", "stool", 6, 250), ("LAB-SPUT", "Sputum AFB", "sputum", 24, 400),
]

# patients: name, gender, age (years), blood group, area
PATIENTS = [
    ("Ravi Shankar", "M", 58, "B+", "Whitefield"), ("Lakshmi Devi", "F", 64, "O+", "Marathahalli"), ("Mohammed Irfan", "M", 35, "A+", "Bellandur"),
    ("Sneha Reddy", "F", 28, "B+", "HSR Layout"), ("Arjun Nair", "M", 42, "O-", "Indiranagar"), ("Fathima Begum", "F", 51, "AB+", "Shivajinagar"),
    ("Venkatesh Murthy", "M", 71, "A+", "Jayanagar"), ("Priyanka Sharma", "F", 31, "O+", "Koramangala"), ("Karthik Subramanian", "M", 46, "B-", "BTM Layout"),
    ("Geetha Ramesh", "F", 55, "A-", "Banashankari"), ("Rohan Desai", "M", 23, "O+", "Electronic City"), ("Anjali Verma", "F", 26, "B+", "Sarjapur Road"),
    ("Basavaraj Patil", "M", 67, "O+", "Rajajinagar"), ("Nirmala Shetty", "F", 48, "A+", "Malleshwaram"), ("Suresh Babu", "M", 39, "AB-", "KR Puram"),
    ("Aisha Khan", "F", 33, "O+", "Frazer Town"), ("Manoj Kumar", "M", 29, "B+", "Brookefield"), ("Kavitha Srinivas", "F", 37, "A+", "JP Nagar"),
    ("Thomas Mathew", "M", 61, "O+", "Kalyan Nagar"), ("Deepika Hegde", "F", 30, "B+", "Hebbal"), ("Shivakumar Gowda", "M", 54, "A+", "Yelahanka"),
    ("Pushpa Rani", "F", 69, "O+", "Basavanagudi"), ("Aditya Joshi", "M", 8, "B+", "Whitefield"), ("Myra Kapoor", "F", 3, "O+", "Marathahalli"),
    ("Vihaan Rao", "M", 1, "A+", "Bellandur"), ("Saanvi Iyer", "F", 11, "B+", "Jayanagar"), ("Harish Chandra", "M", 45, "O+", "Hoodi"),
    ("Rekha Nagaraj", "F", 41, "A-", "Vijayanagar"), ("Imtiaz Ahmed", "M", 50, "B+", "RT Nagar"), ("Usha Kiran", "F", 59, "O+", "Domlur"),
    ("Naveen Prakash", "M", 34, "A+", "Mahadevapura"), ("Bhavana Rao", "F", 24, "O+", "Kadugodi"), ("Ganesh Pai", "M", 76, "B+", "Jayanagar"),
    ("Shruti Menon", "F", 29, "AB+", "Varthur"), ("Prakash Jain", "M", 63, "O+", "Chickpet"), ("Leela Krishnan", "F", 72, "A+", "Sadashivanagar"),
    ("Sanjay Gupta", "M", 47, "B+", "Bannerghatta Road"), ("Meghana Gowda", "F", 22, "O+", "Kengeri"), ("Abdul Rahman", "M", 57, "A+", "Tannery Road"),
    ("Chitra Balaji", "F", 44, "B-", "Jayanagar"),
]

# OPD complaints by department: complaint, assessment, ICD, plan, medicines [(drug, dose, freq, days)]
OPD_CASES = {
    "General Medicine": [("Fever with body ache for 3 days", "Acute febrile illness, likely viral", "R50.9", "CBC, NS1; fluids and rest",
                          [("Dolo 650", "650 mg", "td", 3)]),
                         ("Follow-up for diabetes and BP", "Type 2 diabetes mellitus with hypertension, controlled", "E11.9", "Continue medicines; HbA1c in 3 months",
                          [("Glycomet 500", "500 mg", "bd", 30), ("Telma 40", "40 mg", "od", 30)]),
                         ("Burning epigastric pain after meals", "Acid peptic disease", "K30", "PPI for 2 weeks, avoid spicy food", [("Pan 40", "40 mg", "od", 14)])],
    "General Surgery": [("Swelling in right groin for 2 months", "Right inguinal hernia", "K40.9", "Elective mesh repair advised", []),
                        ("Pain right upper abdomen after fatty food", "Symptomatic cholelithiasis", "K80.2", "USG abdomen; surgery planned", [("Pan 40", "40 mg", "od", 7)])],
    "Orthopaedics": [("Left knee pain while climbing stairs", "Osteoarthritis left knee", "M17.1", "Physiotherapy, weight loss", [("Shelcal 500", "500 mg", "od", 30)]),
                     ("Low back pain for 1 week after lifting", "Mechanical low back pain", "M54.5", "Rest, physiotherapy", [("Tramazac 50", "50 mg", "bd", 5)])],
    "Obstetrics & Gynaecology": [("Antenatal check-up, 28 weeks", "Intrauterine pregnancy 28 weeks, uneventful", "Z34.9", "Iron and calcium, review in 2 weeks",
                                  [("Ferrous Sulphate", "200 mg", "od", 30), ("Shelcal 500", "500 mg", "od", 30)])],
    "Paediatrics": [("Cough and cold for 2 days", "Acute upper respiratory infection", "J06.9", "Steam, fluids; review if fever persists",
                     [("Calpol Syrup", "5 ml", "td", 3)]),
                    ("Wheezing at night", "Mild intermittent asthma", "J45.20", "Inhaler technique taught", [("Asthalin Inhaler", "2 puffs", "sos", 30)])],
    "Cardiology": [("Breathlessness on exertion", "Hypertensive heart disease", "I11.9", "ECHO, TMT; salt restriction",
                    [("Amlong 5", "5 mg", "od", 30), ("Atorva 20", "20 mg", "nocte", 30)])],
    "ENT": [("Ear pain and blocked nose", "Acute otitis media with rhinitis", "H66.9", "Antibiotic for 5 days", [("Augmentin 625", "625 mg", "bd", 5)])],
}
VITALS_ADULT = {"systolic_bp": 128, "diastolic_bp": 82, "pulse_rate": 84, "temperature": "98.6", "spo2": 98, "respiratory_rate": 16}

# inpatient stays: patient index, department, doctor index, room, state, days in, reason, admission type, source, diagnosis, ICD
STAYS = [
    (0, "General Medicine", 0, "Male General Ward", "AD", 3, "Dengue fever with thrombocytopenia", "emergency", "emergency", "Dengue fever", "A90"),
    (1, "Cardiology", 6, "ICU", "AD", 2, "Acute decompensated heart failure", "emergency", "emergency", "Heart failure", "I50.9"),
    (2, "General Surgery", 2, "Room 207", "AD", 1, "Acute appendicitis for laparoscopic appendicectomy", "emergency", "emergency", "Acute appendicitis", "K35.80"),
    (5, "General Medicine", 1, "Female General Ward", "AD", 4, "Community-acquired pneumonia", "emergency", "referral", "Pneumonia", "J18.9"),
    (6, "Orthopaedics", 3, "Room 208", "AD", 5, "Fracture neck of femur (right) after fall", "emergency", "emergency", "Fracture neck of femur", "S72.0"),
    (12, "General Medicine", 0, "HDU", "AD", 2, "Uncontrolled diabetes with diabetic ketoacidosis", "emergency", "emergency", "Diabetic ketoacidosis", "E10.1"),
    (7, "Obstetrics & Gynaecology", 4, "Room 201", "AD", 1, "Term pregnancy in labour", "maternity", "opd", "Term pregnancy", "O80"),
    (23, "Paediatrics", 5, "Paediatric Ward", "AD", 2, "Acute gastroenteritis with moderate dehydration", "emergency", "emergency", "Acute gastroenteritis", "A09"),
    (18, "General Medicine", 0, None, "AD", 0, "Hypertensive urgency for observation", "emergency", "emergency", "Hypertensive urgency", "I16.0"),
    (4, "General Surgery", 2, "Room 209", "DI", 3, "Symptomatic gallstones - laparoscopic cholecystectomy", "planned", "opd", "Cholelithiasis", "K80.2"),
    (9, "General Medicine", 1, "Female General Ward", "DI", 4, "Urinary tract infection with sepsis", "emergency", "emergency", "Urosepsis", "N39.0"),
    (14, "General Surgery", 2, "Room 202", "DC", 3, "Inguinal hernia - elective mesh repair", "planned", "opd", "Inguinal hernia", "K40.9"),
    (21, "Cardiology", 6, "ICU", "DC", 5, "Unstable angina", "emergency", "emergency", "Unstable angina", "I20.0"),
    (25, "Paediatrics", 5, "Paediatric Ward", "DC", 3, "Bronchiolitis", "emergency", "opd", "Acute bronchiolitis", "J21.9"),
    (10, "Orthopaedics", 3, None, "RQ", 0, "Left knee total replacement (planned)", "planned", "opd", "", ""),
    (16, "ENT", 7, None, "RQ", 0, "Chronic tonsillitis for tonsillectomy", "planned", "opd", "", ""),
    (19, "Obstetrics & Gynaecology", 4, None, "RQ", 0, "Hyperemesis gravidarum", "emergency", "emergency", "", ""),
    (28, "General Medicine", 0, None, "CN", 0, "Gastritis - observation", "emergency", "emergency", "", ""),
    (36, "General Medicine", 10, "General Ward", "AD", 2, "Viral fever with dehydration", "emergency", "emergency", "Viral fever", "B34.9"),
]
ORDERS = {   # by diagnosis: (medicine, dose, frequency, route)
    "Dengue fever": [("Dolo 650", "650 mg", "td", "oral"), ("Normal Saline 500 ml", "500 ml", "bd", "iv"), ("Pan IV", "40 mg", "od", "iv")],
    "Heart failure": [("Lasix Injection", "40 mg", "bd", "iv"), ("Ecosprin 75", "75 mg", "od", "oral"), ("Atorva 20", "20 mg", "nocte", "oral")],
    "Acute appendicitis": [("Monocef 1 g", "1 g", "bd", "iv"), ("Metrogyl IV", "500 mg", "td", "iv"), ("Pan IV", "40 mg", "od", "iv")],
    "Pneumonia": [("Monocef 1 g", "1 g", "bd", "iv"), ("Azithral 500", "500 mg", "od", "oral"), ("Duolin Respules", "2.5 ml", "td", "inhaled")],
    "Fracture neck of femur": [("Enoxa 40", "40 mg", "od", "sc"), ("Tramazac 50", "50 mg", "bd", "oral"), ("Shelcal 500", "500 mg", "od", "oral")],
    "Diabetic ketoacidosis": [("Actrapid", "6 IU", "qid", "sc"), ("Normal Saline 500 ml", "500 ml", "qid", "iv"), ("Pan IV", "40 mg", "od", "iv")],
    "Term pregnancy": [("Ringer Lactate 500 ml", "500 ml", "bd", "iv")],
    "Acute gastroenteritis": [("Ringer Lactate 500 ml", "250 ml", "td", "iv"), ("Emeset Injection", "1 mg", "td", "iv")],
    "Cholelithiasis": [("Monocef 1 g", "1 g", "bd", "iv"), ("Pan IV", "40 mg", "od", "iv"), ("Dynapar AQ", "75 mg", "bd", "im")],
    "Urosepsis": [("Monocef 1 g", "1 g", "bd", "iv"), ("Dolo 650", "650 mg", "td", "oral"), ("DNS 500 ml", "500 ml", "bd", "iv")],
    "Inguinal hernia": [("Taxim 1 g", "1 g", "bd", "iv"), ("Dynapar AQ", "75 mg", "bd", "im")],
    "Unstable angina": [("Ecosprin 75", "75 mg", "od", "oral"), ("Clopilet 75", "75 mg", "od", "oral"), ("Enoxa 40", "40 mg", "bd", "sc")],
    "Acute bronchiolitis": [("Duolin Respules", "1 ml", "td", "inhaled"), ("Calpol Syrup", "5 ml", "td", "oral")],
    "Viral fever": [("Dolo 650", "650 mg", "td", "oral"), ("DNS 500 ml", "500 ml", "bd", "iv")],
    "Hypertensive urgency": [("Amlong 5", "5 mg", "od", "oral")],
}
LABS = {"Dengue fever": ["LAB-CBC", "LAB-NS1", "LAB-LFT"], "Heart failure": ["LAB-TROP", "LAB-KFT", "LAB-ELEC"], "Acute appendicitis": ["LAB-CBC", "LAB-PTINR"],
        "Pneumonia": ["LAB-CBC", "LAB-CRP", "LAB-BCS"], "Fracture neck of femur": ["LAB-CBC", "LAB-KFT", "LAB-PTINR"],
        "Diabetic ketoacidosis": ["LAB-RBS", "LAB-ELEC", "LAB-KFT", "LAB-HBA1C"], "Term pregnancy": ["LAB-CBC", "LAB-BGRP", "LAB-VIRAL"],
        "Acute gastroenteritis": ["LAB-ELEC", "LAB-STOOL"], "Cholelithiasis": ["LAB-LFT", "LAB-CBC"], "Urosepsis": ["LAB-UCS", "LAB-CBC", "LAB-KFT"],
        "Inguinal hernia": ["LAB-CBC", "LAB-VIRAL"], "Unstable angina": ["LAB-TROP", "LAB-LIP"], "Acute bronchiolitis": ["LAB-CBC"], "Viral fever": ["LAB-CBC", "LAB-NS1"]}
SURGERY = {"Acute appendicitis": ("SUR-APP", "GA", "Inflamed appendix, no perforation", "Appendix removed laparoscopically"),
           "Fracture neck of femur": ("SUR-ORIF", "SA", "Displaced fracture", "Fracture fixed with cannulated screws"),
           "Cholelithiasis": ("SUR-CHOL", "GA", "Multiple gallstones, thick-walled gallbladder", "Gallbladder removed laparoscopically"),
           "Inguinal hernia": ("SUR-HER", "SA", "Indirect sac", "Lichtenstein mesh repair done")}


def _ago(days=0, hours=0, minutes=0):
    return timezone.now() - timedelta(days=days, hours=hours, minutes=minutes)


def _shift(qs, delta, *fields):
    """Move these date-time fields of the rows back by `delta` (the demo's history is made now, then dated in the past). It goes by way of a time
    far back, so a row never lands on a time another row of the same set still holds (doses are unique per order and time)."""
    names = [f for f in fields if f in {x.name for x in qs.model._meta.get_fields()}]
    if not names:
        return
    far = timedelta(days=3650)
    pks = list(qs.values_list("pk", flat=True))
    rows = qs.model.objects.using(qs.db).filter(pk__in=pks)
    rows.update(**{f: F(f) - delta - far for f in names})
    rows.update(**{f: F(f) + far for f in names})


class Api:
    """The front desk, nurse and doctor using the app through its HTTP API, as the browser would."""

    def __init__(self, out, db):
        self.client, self.out, self.tokens, self.failures, self.db = Client(raise_request_exception=False), out, {}, [], db

    def _back(self):
        from core.db_router import set_hospital_db
        set_hospital_db(self.db)                               # a request clears the hospital database when it ends

    def login(self, phone):
        if phone not in self.tokens:
            r = self.client.post("/api/v1/auth/login/staff/", json.dumps({"mobile": phone, "password": PASSWORD}), content_type="application/json")
            self._back()
            body = r.json() if r.content else {}
            token = (body.get("data") or body).get("access")
            if not token:
                raise CommandError(f"Could not sign in as {phone}: {body}")
            self.tokens[phone] = token
        return self.tokens[phone]

    def call(self, phone, method, url, body=None, what=""):
        headers = {"HTTP_AUTHORIZATION": f"Bearer {self.login(phone)}"}
        fn = getattr(self.client, method)
        r = fn(url, body or {}, **headers) if method == "get" else fn(url, json.dumps(body or {}), content_type="application/json", **headers)
        data = r.json() if r.content and r.get("Content-Type", "").startswith("application/json") else {}
        self._back()
        if r.status_code >= 400:
            self.failures.append(f"{what or url}: {r.status_code} {str(data.get('message') or data)[:160]}")
            return None
        return data.get("data", data) if isinstance(data, dict) else data


class Command(BaseCommand):
    help = "Fill one hospital with realistic demo data: setup screens, staff, price list, OPD visits and inpatient stays."

    def add_arguments(self, parser):
        parser.add_argument("--hospital", default="cp_sphera_hospitals", help="The hospital's database name.")
        parser.add_argument("--skip-activity", action="store_true", help="Only the setup screens: no patients, visits or stays.")

    def handle(self, *args, **options):
        import logging
        from apps.hospital_master.models import Hospital
        from apps.hospital_master.services import ensure_hospital_db

        hospital = Hospital.objects.using("default").filter(db_name=options["hospital"]).first()
        if hospital is None:
            raise CommandError(f"No hospital with database {options['hospital']}.")
        ensure_hospital_db(hospital.db_name)
        self.db, self.hospital, self.rng = hospital.db_name, hospital, random.Random(9)
        from core.db_router import set_hospital_db
        set_hospital_db(self.db)                               # what a request to this hospital would set (services read it)
        logging.getLogger("django.db.backends").setLevel(logging.WARNING)
        quiet = override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend", SMS_BACKEND="log", SMS_FALLBACK_BACKEND="",
                                  LLM_API_URL="", ALLOWED_HOSTS=["*"], CELERY_TASK_ALWAYS_EAGER=True, CELERY_TASK_EAGER_PROPAGATES=False)
        with quiet, mock.patch("core.messaging.send_sms", return_value=True), mock.patch("core.messaging.send_email", return_value=True), \
                mock.patch("core.messaging.send_email_with_attachments", return_value=True),                 mock.patch("rest_framework.throttling.SimpleRateThrottle.allow_request", return_value=True):     # many staff sign in, one after another
            with transaction.atomic(using=self.db):
                self.setup()
            self.stdout.write(self.style.SUCCESS("Setup done."))
            if options["skip_activity"]:
                return
            self.activity()

    # ── setup ──────────────────────────────────────────────────────────────────────────────────────────────

    def setup(self):
        self.branches()
        self.price_list()
        self.rooms()
        self.staff()
        self.groups()
        self.ipd_rules()

    def branches(self):
        from apps.hospital_setup.branch_utils import ensure_default_place
        from apps.hospital_setup.models import Branch, BranchDepartment, Department, Floor
        db = self.db
        main = Branch.objects.using(db).order_by("pk").first() or Branch.objects.using(db).create(name=MAIN)
        main.name = MAIN
        for k, v in BRANCHES[MAIN].items():
            if k != "branch_code" or not Branch.objects.using(db).filter(branch_code=v).exclude(pk=main.pk).exists():
                setattr(main, k, v)
        main.save(using=db)
        second = Branch.objects.using(db).filter(name=SECOND).first() or Branch.objects.using(db).create(name=SECOND, **BRANCHES[SECOND])
        self.branch = {MAIN: main, SECOND: second}
        for b in (main, second):
            ensure_default_place(db, b)
        self.floor = {}
        for name, branch in self.branch.items():
            for floor_name, level in FLOORS[name]:
                floor = (Floor.objects.using(db).filter(branch=branch, level=level).first()
                         or Floor.objects.using(db).create(branch=branch, name=floor_name, level=level))
                if floor.name != floor_name and not Floor.objects.using(db).filter(branch=branch, name=floor_name).exists():
                    floor.name = floor_name
                    floor.save(using=db)
                self.floor[(name, floor_name)] = floor
        self.dept, self.place = {}, {}
        for dname, (code, branches, floor_name) in DEPARTMENTS.items():
            dept = Department.objects.using(db).filter(name=dname).first() or Department.objects.using(db).create(name=dname, department_code=code)
            self.dept[dname] = dept
            for bname in branches:
                floor = self.floor[(bname, floor_name if bname == MAIN else "Ground Floor")]
                place = BranchDepartment.objects.using(db).filter(branch=self.branch[bname], department=dept).first() or \
                    BranchDepartment.objects.using(db).create(branch=self.branch[bname], department=dept, floor=floor)
                self.place[(bname, dname)] = place
        self.stdout.write(f"  branches: {len(self.branch)}, floors: {len(self.floor)}, departments: {len(self.dept)}")

    def price_list(self):
        from apps.billing.models import BillingService, ServiceCategory
        from apps.hospital_setup.models import OptionList
        from apps.lab.models import LabTest
        db = self.db
        cats = {}
        for order, name in enumerate(CATEGORIES):
            cats[name] = ServiceCategory.objects.using(db).get_or_create(name=name, defaults={"sort_order": order})[0]
        cats["Medicines"] = ServiceCategory.objects.using(db).get_or_create(name=BillingService.MEDICINE_CATEGORY, defaults={"sort_order": 50})[0]

        def service(code, name, price, category, tax=0, **extra):
            row = BillingService.objects.using(db).filter(code=code).first()
            if row is None:
                row = BillingService.objects.using(db).create(code=code, name=name, unit_price=Decimal(price), tax_rate=Decimal(tax), category=category, **extra)
            return row

        self.svc = {}
        for cat, code, name, price, tax in SERVICES:
            self.svc[code] = service(code, name, price, cats[cat], tax)
        BillingService.objects.using(db).filter(code="REG-NEW").update(is_registration_fee=True)
        for code, name, price, covers, uses, days in PACKAGES:
            self.svc[code] = service(code, name, price, cats["Packages"], package_service=self.svc[covers], package_uses=uses, package_valid_days=days)
        for rt, charge in ROOM_TYPES:
            if charge:
                self.svc[f"BED-{rt}"] = service(f"BED-{rt.upper().replace(' ', '')[:8]}", f"Bed Charges - {rt} (per day)", charge, cats["Bed Charges"])
        self.med = {}
        for i, (name, generic, strength, form, price) in enumerate(MEDICINES, 1):
            row = BillingService.objects.using(db).filter(name=name).exclude(form="").first() or BillingService.objects.using(db).create(
                code=f"MED-{i:03d}", name=name, generic_name=generic, strength=strength, form=form, unit_price=Decimal(price), category=cats["Medicines"])
            self.med[name] = row
        self.lab = {}
        for order, (value, label) in enumerate([("blood", "Blood"), ("urine", "Urine"), ("stool", "Stool"), ("sputum", "Sputum"), ("swab", "Swab"), ("other", "Other")]):
            OptionList.objects.using(db).get_or_create(list_type=OptionList.LIST_SAMPLE_TYPE, value=value, defaults={"label": label, "is_system": True, "sort_order": order})
        for code, name, sample, hours, price in LAB_TESTS:
            svc = service(code, name, price, cats["Laboratory"])
            self.lab[code] = LabTest.objects.using(db).filter(service=svc).first() or LabTest.objects.using(db).create(
                name=name, code=code, service=svc, sample_type=sample, turnaround_hours=hours)
        for order, mode in enumerate(PAYMENT_MODES):
            OptionList.objects.using(db).get_or_create(list_type=OptionList.LIST_PAYMENT_MODE, value=mode, defaults={"label": mode, "is_system": True, "sort_order": order})
        from apps.ipd.services import ensure_lists
        ensure_lists(db)
        self.stdout.write(f"  price list: {BillingService.objects.using(db).count()} services ({len(self.med)} medicines, {len(self.lab)} lab tests)")

    def rooms(self):
        from apps.hospital_setup.models import Bed, Room, RoomType
        db = self.db
        self.room_type = {}
        for order, (name, charge) in enumerate(ROOM_TYPES):
            rt = RoomType.objects.using(db).filter(name=name).first() or RoomType.objects.using(db).create(name=name, sort_order=order + 10)
            if charge and rt.bed_charge_id is None:
                rt.bed_charge = self.svc[f"BED-{name}"]
                rt.save(using=db)
            self.room_type[name] = rt
        self.room, beds = {}, 0
        for bname, floor_name, rname, rtype, dname, bed_numbers in ROOMS:
            floor = self.floor[(bname, floor_name)]
            room = Room.objects.using(db).filter(floor__branch=self.branch[bname], name=rname).first() or Room.objects.using(db).create(
                floor=floor, name=rname, room_type=self.room_type[rtype], branch_department=self.place.get((bname, dname)) if dname else None)
            self.room[(bname, rname)] = room
            for number in bed_numbers:
                if not Bed.objects.using(db).filter(room=room, bed_number=number).exists():
                    Bed.objects.using(db).create(room=room, bed_number=number)
                beds += 1
        # a few beds being cleaned or out of use, as on any ward
        Bed.objects.using(db).filter(room=self.room[(MAIN, "Male General Ward")], bed_number="MGW-12").update(status=Bed.STATUS_CLEANING)
        Bed.objects.using(db).filter(room=self.room[(MAIN, "ICU")], bed_number="ICU-8").update(status=Bed.STATUS_BLOCKED)
        self.stdout.write(f"  rooms: {len(self.room)}, beds: {beds}")

    def _staff(self, role, first, last, phone, bname, dname=None, **profile):
        from apps.hospital_setup.branch_utils import set_primary_place
        from apps.hospital_setup.models import StaffUser
        from apps.hospital_setup.staff_services import create_staff, set_login_password
        db = self.db
        staff = StaffUser.objects.using(db).filter(phone=phone).first()
        if staff is None:
            # a run that failed after the shared login was made (the hospital rows rolled back, the shared ones did not): drop the demo leftovers
            from django.contrib.auth.models import User
            from apps.hospital_master.models import GlobalStaffUserIndexCatalog
            email = f"{first.lower()}.{last.lower()}@sphera-demo.test"
            left = User.objects.using("default").filter(email=email)
            GlobalStaffUserIndexCatalog.objects.using("default").filter(user_id__in=left.values("pk")).delete()
            left.delete()
            staff = create_staff(db, self.hospital.pk, role, password=PASSWORD, first_name=first, last_name=last, phone=phone,
                                 email=f"{first.lower()}.{last.lower()}@sphera-demo.test", must_change_password=False,
                                 department=self.dept.get(dname), gender="F" if first in FEMALE else "M", **profile)
            place = self.place.get((bname, dname)) or self.place.get((bname, "General Medicine"))
            set_primary_place(staff, place, db)
        else:
            set_login_password(staff, PASSWORD)
        return staff

    def staff(self):
        from apps.hospital_setup.room_utils import save_block, schedule_of, set_hours
        db = self.db
        self.doctors, self.nurses, self.desk, self.labtech = [], [], [], []
        for i, (first, last, phone, bname, dname, qual, years, fee, room, known) in enumerate(DOCTORS):
            doc = self._staff("doctor", first, last, phone, bname, dname, qualification=qual, experience_years=years, consultation_fee=Decimal(fee),
                              followup_fee=Decimal(fee // 2), followup_free_days=7, specialisation=dname, known_for=known,
                              registration_no=f"KMC-{68000 + i * 137}", council_name="Karnataka Medical Council", languages="English, Kannada, Hindi",
                              employee_id=f"SPH-D{i + 1:03d}")
            self.doctors.append((doc, bname, dname))
            schedule = schedule_of(doc.pk, db, branch_id=self.branch[bname].pk)
            if schedule is not None and not [w for w in schedule.weekly_hours if not w.get("room_id")]:
                days = [{"day_of_week": d, "is_available": d < 6, "start_time": time(9), "end_time": time(17) if d < 5 else time(13)} for d in range(7)]
                set_hours(schedule, 15, days, db)
                if room:
                    for d in range(6):
                        save_block(db, self.room[(bname, room)], doc, d, time(9), time(17) if d < 5 else time(13))
        for i, (first, last, phone, bname, ward, _group) in enumerate(NURSES):
            nurse = self._staff("nurse", first, last, phone, bname, "General Medicine", employee_id=f"SPH-N{i + 1:03d}")
            self.nurses.append((nurse, bname, ward))
            schedule = schedule_of(nurse.pk, db, branch_id=self.branch[bname].pk)
            if schedule is not None and not [w for w in schedule.weekly_hours if w.get("room_id")]:
                start, end = (time(7), time(14)) if i % 2 == 0 else (time(14), time(21))
                for d in range(7):
                    save_block(db, self.room[(bname, ward)], nurse, d, start, end)
        for i, (first, last, phone, bname, _group) in enumerate(FRONT_DESK):
            self.desk.append((self._staff("front_desk", first, last, phone, bname, "General Medicine", employee_id=f"SPH-F{i + 1:03d}"), bname))
        for i, (first, last, phone, bname) in enumerate(LAB_TESTS and LAB_TECHS):
            self.labtech.append((self._staff("lab_tech", first, last, phone, bname, "General Medicine", employee_id=f"SPH-L{i + 1:03d}"), bname))
        self.stdout.write(f"  staff: {len(self.doctors)} doctors, {len(self.nurses)} nurses, {len(self.desk)} front desk, {len(self.labtech)} lab")

    def groups(self):
        from apps.hospital_setup.models import BranchDepartment, StaffUser, UserGroup, UserPermission
        from apps.hospital_setup.rbac import GROUP_ROLE
        db = self.db
        made = {}
        for name, role, modules in GROUPS:
            group = UserGroup.objects.using(db).filter(name=name).first() or UserGroup.objects.using(db).create(name=name, role=GROUP_ROLE[role])
            for place in BranchDepartment.objects.using(db).filter(is_active=True):
                UserPermission.objects.using(db).get_or_create(user_group=group, branch_department=place, defaults={"modules": modules})
            made[name] = group
        members = {**{phone: g for _f, _l, phone, _b, _w, g in NURSES if g}, **{phone: g for _f, _l, phone, _b, g in FRONT_DESK if g},
                   "9845010009": "Duty Medical Officer"}
        for phone, gname in members.items():
            StaffUser.objects.using(db).filter(phone=phone).update(user_group=made[gname])
        self.stdout.write(f"  user groups: {', '.join(made)}")

    def ipd_rules(self):
        from apps.hospital_master.models import HospitalParameters
        from apps.ipd.services import DEFAULT_DISCHARGE_TEMPLATES
        params = HospitalParameters.objects.using("default").filter(hospital_id=self.hospital.pk).first()
        if params is None:
            self.stdout.write("  IPD rules: the hospital has no parameters row; skipped.")
            return
        rules = dict(params.ipd_settings or {})
        rules.update({
            "bed_day": "midnight", "discharge_cutoff": "11:00",
            "deposit": {"required": True, "by_room_type": {str(self.room_type[k].pk): v for k, v in DEPOSITS.items()}},
            "daily_charges": [self.svc["NUR-DAY"].pk, self.svc["CON-IPV"].pk],
            "dose_times": {"od": ["09:00"], "bd": ["09:00", "21:00"], "td": ["08:00", "14:00", "20:00"], "qid": ["06:00", "12:00", "18:00", "00:00"],
                           "nocte": ["21:00"], "mane": ["08:00"]},
            "missed_dose_after_minutes": 60,
            "pre_op_checklist": ["Consent signed", "Fasting confirmed (6 hours)", "Site marked", "Allergies checked", "Pre-anaesthesia check done",
                                 "Blood arranged", "Jewellery and dentures removed"],
            "readmission_days": 30,
        })
        rules.setdefault("discharge_templates", [dict(t, sections=[dict(x) for x in t["sections"]]) for t in DEFAULT_DISCHARGE_TEMPLATES])
        params.ipd_settings = rules
        params.save(update_fields=["ipd_settings"])
        self.stdout.write("  IPD rules: deposit by room type, daily nursing and doctor's visit, dose times, pre-op checklist")

    # ── activity ───────────────────────────────────────────────────────────────────────────────────────────

    def activity(self):
        self.api = Api(self.stdout, self.db)
        self.patients = self.register_patients()
        self.opd()
        self.inpatients()
        for line in self.api.failures:
            self.stdout.write(self.style.WARNING(f"  API: {line}"))
        self.stdout.write(self.style.SUCCESS("Activity done."))

    def register_patients(self):
        from apps.hospital_patients.serializers import PatientRegisterSerializer
        from apps.hospital_patients.services import PatientService
        from apps.hospital_patients.models import HospitalPatient
        out = []
        today = timezone.localdate()
        known = list(HospitalPatient.objects.using(self.db).order_by("pk"))      # a run that stopped half-way: its patients are used again
        for i, (name, gender, age, blood, area) in enumerate(PATIENTS):
            bname = SECOND if area in ("Jayanagar", "Banashankari", "Basavanagudi") else MAIN
            if i < len(known):
                out.append((known[i], bname, age))
                continue
            data = {"full_name": name, "mobile": f"63630{i + 10:05d}", "branch_id": self.branch[bname].pk, "gender": gender,
                    "date_of_birth": str(today.replace(year=today.year - age) - timedelta(days=37 * (i % 9))), "blood_group": blood,
                    "address_line1": f"{10 + i}, {area} Main Road", "city": "Bengaluru", "state": "Karnataka", "pincode": "5600" + f"{30 + i % 60:02d}",
                    "email": f"{name.split()[0].lower()}{i}@patient-demo.test", "emergency_name": "Family member", "emergency_phone": f"63631{i + 10:05d}"}
            s = PatientRegisterSerializer(data=data)
            s.is_valid(raise_exception=True)
            out.append((PatientService.register(data=s.validated_data, hospital_id=self.hospital.pk, db_name=self.db), bname, age))
        self.stdout.write(f"  patients: {len(out)}")
        return out

    def _doctor_for(self, dname, bname):
        rows = [d for d in self.doctors if d[2] == dname and d[1] == bname] or [d for d in self.doctors if d[2] == "General Medicine" and d[1] == bname]
        return rows[0][0]                                      # a doctor of this branch (General Medicine when the branch has no such department)

    def opd(self):
        """OPD visits through the API: book, check in, vitals, consultation, prescription, sign, bill and pay. Two thirds are then dated in the past
        weeks; the rest are today's queue in every state."""
        from apps.billing.models import Invoice, Payment
        from apps.hospital_patients.models import Vitals
        from apps.opd.models import Appointment, OPDEncounter, Prescription
        db, api, rng = self.db, self.api, self.rng
        desk_main = next(s for s, b in self.desk if b == MAIN).phone
        desk_second = next(s for s, b in self.desk if b == SECOND).phone
        nurse_of = {MAIN: self.nurses[0][0].phone, SECOND: next(n for n, b, _w in self.nurses if b == SECOND).phone}
        visits = 0
        departments = list(OPD_CASES)
        for i, (patient, bname, age) in enumerate(self.patients):
            dname = "Paediatrics" if age < 14 else departments[i % len(departments)] if bname == MAIN else ("General Medicine", "Obstetrics & Gynaecology")[i % 2]
            if dname == "Obstetrics & Gynaecology" and patient.get_patient_details().get("gender") not in ("F", "female"):
                dname = "General Medicine"
            if dname not in OPD_CASES:
                dname = "General Medicine"
            doctor = self._doctor_for(dname, bname)
            if Appointment.objects.using(db).filter(patient=patient).exists():
                continue                                       # seen in a run that stopped half-way
            complaint, assessment, icd, plan, meds = OPD_CASES[dname][i % len(OPD_CASES[dname])]
            desk = desk_main if bname == MAIN else desk_second
            appt = api.call(desk, "post", f"/api/v1/opd/appointments/?branch_id={self.branch[bname].pk}",
                            {"patient_id": patient.pk, "doctor_id": doctor.pk, "scheduled_date": str(timezone.localdate()), "chief_complaint": complaint,
                             "appointment_type": "opd"}, what=f"book {patient.uhid}")
            if not appt:
                continue
            aid = appt.get("appointment_id")
            stage = "done" if i % 3 != 2 else ("scheduled", "waiting", "vitals_done", "in_progress")[i % 4]
            visits += 1
            if stage == "scheduled":
                continue
            if Appointment.objects.using(db).filter(pk=aid, status="scheduled").exists():      # a same-day booking is already waiting
                api.call(desk, "post", f"/api/v1/opd/appointments/{aid}/status/", {"status": "waiting"}, what="check in")
            if stage == "waiting":
                continue
            vit = dict(VITALS_ADULT, systolic_bp=110 + rng.randint(0, 40), pulse_rate=70 + rng.randint(0, 30), temperature=f"{98.2 + rng.random() * 2.4:.1f}")
            if age < 14:
                vit = {"pulse_rate": 100 + rng.randint(0, 20), "temperature": f"{98.6 + rng.random() * 2:.1f}", "spo2": 98, "weight_kg": f"{3 + age * 2.6:.1f}",
                       "height_cm": f"{50 + age * 7}", "respiratory_rate": 24}
            api.call(nurse_of[bname], "post", f"/api/v1/opd/appointments/{aid}/vitals/", vit, what="vitals")
            if stage == "vitals_done":
                continue
            if Appointment.objects.using(db).filter(pk=aid).exclude(status="in_progress").exists():
                api.call(doctor.phone, "post", f"/api/v1/opd/appointments/{aid}/status/", {"status": "in_progress"}, what="start consultation")
            if stage == "in_progress":
                continue
            enc = api.call(doctor.phone, "post", "/api/v1/opd/encounters/", {
                "appointment_id": aid, "patient_id": patient.pk, "subjective": complaint, "objective": "General condition fair, vitals as recorded.",
                "assessment": assessment, "plan": plan, "advice_to_patient": "Take medicines as advised. Return if symptoms worsen.",
                "follow_up_in_days": 7, "diagnoses": [{"code": icd, "description": assessment}]}, what="encounter")
            eid = (enc or {}).get("opd_encounter_id")
            if eid and meds:
                rx = api.call(doctor.phone, "post", "/api/v1/opd/prescriptions/", {"encounter_id": eid}, what="prescription")
                rid = (rx or {}).get("opd_prescription_id")
                for drug, dose, freq, days in meds if rid else []:
                    med = self.med.get(drug)
                    api.call(doctor.phone, "post", f"/api/v1/opd/prescriptions/{rid}/items/", {
                        "drug_name": drug, "medicine": med.pk if med else None, "dosage": dose, "frequency": freq, "duration_days": days,
                        "quantity": days * {"od": 1, "bd": 2, "td": 3, "qid": 4}.get(freq, 1), "route": "inhaled" if "Inhaler" in drug else "oral"}, what="rx item")
            if eid:
                api.call(doctor.phone, "post", f"/api/v1/opd/encounters/{eid}/sign/", {}, what="sign")
            if Appointment.objects.using(db).filter(pk=aid, status="in_progress").exists():         # signing may already have closed it
                api.call(doctor.phone, "post", f"/api/v1/opd/appointments/{aid}/status/", {"status": "done"}, what="finish visit")
            self._bill_visit(aid, desk, doctor, dname, i)
            # date the finished visit in the past weeks (today's queue keeps the rest)
            if i % 3 == 0 or i % 3 == 1:
                delta = timedelta(days=1 + (i * 7) % 26, hours=rng.randint(0, 3))
                Appointment.objects.using(db).filter(pk=aid).update(scheduled_date=F("scheduled_date") - timedelta(days=delta.days))
                _shift(Appointment.objects.using(db).filter(pk=aid), delta, "created_at", "checked_in_at", "started_at", "completed_at")
                _shift(OPDEncounter.objects.using(db).filter(appointment_id=aid), delta, "created_at", "signed_at")
                _shift(Prescription.objects.using(db).filter(encounter__appointment_id=aid), delta, "created_at")
                _shift(Vitals.objects.using(db).filter(appointment_id=aid), delta, "recorded_at", "created_at")
                _shift(Invoice.objects.using(db).filter(appointment_id=aid), delta, "created_at", "issued_at")
                _shift(Payment.objects.using(db).filter(invoice__appointment_id=aid), delta, "paid_at", "created_at")
        # upcoming bookings (once)
        later = Appointment.objects.using(db).filter(scheduled_date__gt=timezone.localdate()).exists()
        for j, (patient, bname, age) in enumerate([] if later else self.patients[:8]):
            dname = "Paediatrics" if age < 14 else ("General Medicine", "Orthopaedics", "Cardiology")[j % 3] if bname == MAIN else "General Medicine"
            day = timezone.localdate() + timedelta(days=1 + j % 5)
            if day.weekday() == 6:
                day += timedelta(days=1)
            api.call(desk_main if bname == MAIN else desk_second, "post", f"/api/v1/opd/appointments/?branch_id={self.branch[bname].pk}",
                     {"patient_id": patient.pk, "doctor_id": self._doctor_for(dname, bname).pk, "scheduled_date": str(day),
                      "chief_complaint": "Review visit", "appointment_type": "followup"}, what="upcoming booking")
        self.stdout.write(f"  OPD visits: {visits} (plus 8 upcoming)")

    def _bill_visit(self, aid, desk, doctor, dname, i):
        """The visit's bill: the consultation (and a test or procedure now and then), paid in full, in part, or left due."""
        from apps.billing.models import Invoice
        code = "CON-SUP" if dname == "Cardiology" else "CON-SPL" if dname in ("General Surgery", "Orthopaedics", "Obstetrics & Gynaecology", "ENT") else "CON-GEN"
        items = [{"service": self.svc[code].pk, "description": self.svc[code].name, "quantity": 1, "unit_price": str(self.svc[code].unit_price)}]
        extra = {0: "LAB-CBC", 3: "PRC-ECG", 5: "RAD-CXR", 7: "LAB-LIP"}.get(i % 8)
        if extra:
            svc = self.svc.get(extra) or self.lab[extra].service
            items.append({"service": svc.pk, "description": svc.name, "quantity": 1, "unit_price": str(svc.unit_price)})
        existing = Invoice.objects.using(self.db).filter(appointment_id=aid).exclude(status="cancelled").first()
        if existing is None:
            inv = self.api.call(desk, "post", "/api/v1/billing/invoices/", {"appointment_id": aid, "items": items}, what="visit bill")
        else:
            for item in items:
                self.api.call(desk, "post", f"/api/v1/billing/invoices/{existing.pk}/items/", item, what="bill line")
            inv = self.api.call(desk, "get", f"/api/v1/billing/invoices/{existing.pk}/", what="bill")
        if not inv:
            return
        total = Decimal(str(inv.get("total_amount") or "0")) - Decimal(str(inv.get("paid_amount") or "0"))
        if total <= 0 or i % 9 == 4:
            return                                         # left for the patient to pay
        amount = total if i % 7 else (total / 2).quantize(Decimal("1"))
        self.api.call(desk, "post", "/api/v1/billing/payments/", {"invoice": inv["invoice_id"], "amount": str(amount),
                                                                 "payment_mode": ("Cash", "UPI", "Card")[i % 3], "transaction_ref": f"DEMO{i:04d}"}, what="payment")

    # ── inpatients ──

    def _bed(self, room):
        from apps.hospital_setup.models import Bed
        from apps.ipd.models import Admission
        busy = Admission.objects.using(self.db).filter(bed__isnull=False).values_list("bed_id", flat=True)
        return Bed.objects.using(self.db).filter(room=room, is_active=True, status=Bed.STATUS_AVAILABLE).exclude(pk__in=list(busy)).order_by("bed_number").first()

    def inpatients(self):
        from apps.ipd.models import Admission
        made = 0
        for spec in STAYS:
            if Admission.objects.using(self.db).filter(patient=self.patients[spec[0]][0]).exists():
                continue                                       # made in an earlier run
            try:
                with transaction.atomic(using=self.db):
                    self.stay(*spec)
                made += 1
            except Exception as exc:                          # one stay that does not fit is reported, the others go on
                self.stdout.write(self.style.WARNING(f"  stay for patient {spec[0]} ({spec[6]}): {type(exc).__name__}: {exc}"))
        self.stdout.write(f"  inpatient stays: {made}")

    def stay(self, p_index, dname, d_index, room_name, state, days, reason, adm_type, source, diagnosis, icd):
        from apps.ipd import charges, services
        from apps.ipd.models import Admission, AdmissionMovement
        db, hid, rng = self.db, self.hospital.pk, self.rng
        patient, bname, age = self.patients[p_index]
        doctor = self.doctors[d_index][0]
        bname = self.doctors[d_index][1]
        place = self.place[(bname, dname)] if (bname, dname) in self.place else self.place[(bname, "General Medicine")]
        desk = next(s for s, b in self.desk if b == bname)
        nurses = [n for n, b, _w in self.nurses if b == bname]
        from apps.opd.models import Appointment
        visit = Appointment.objects.using(db).filter(patient=patient).order_by("-scheduled_date").first()
        if source == "opd" and visit is None:
            source = "emergency"                               # no OPD visit to come from
        stay = services.request_admission(db, hid, patient=patient, branch_department=place, requested_by_id=doctor.pk, data={
            "source_appointment": visit.pk if source == "opd" else None, "admission_type": adm_type, "admission_source": source, "reason": reason, "attendant_name": "Spouse" if age > 18 else "Mother",
            "attendant_phone": f"63632{p_index + 10:05d}", "expected_discharge_date": timezone.localdate() + timedelta(days=max(2, 5 - days))})
        if state == "RQ":
            return
        if state == "CN":
            services.cancel(db, stay, desk.pk, "treated_opd", "Settled with medicines, sent home from emergency.")
            return
        room = self.room.get((bname, room_name)) if room_name else None
        bed = self._bed(room) if room else None
        deposit = None
        if bed is not None:
            asked = charges.deposit_asked(services.ipd_settings(hid), bed)
            if asked > 0:
                deposit = {"amount": str(asked), "payment_mode": ("Cash", "UPI", "Card")[p_index % 3], "transaction_ref": f"DEP{p_index:04d}"}
        stay = services.admit(db, hid, stay, desk.pk, bed=bed, deposit=deposit)
        if state == "AD" and bed is None:
            return                                             # admitted, waiting for a bed
        # the stay began `days` ago (for a discharged stay: some days before that)
        back = days + (rng.randint(3, 12) if state == "DC" else 0)
        began = timedelta(days=back, hours=rng.randint(1, 8))
        rows = Admission.objects.using(db).filter(pk=stay.pk)
        _shift(rows, began, "created_at", "admitted_at")
        _shift(AdmissionMovement.objects.using(db).filter(admission=stay), began, "moved_at")
        from apps.billing.models import Invoice, Payment
        _shift(Invoice.objects.using(db).filter(admission=stay), began, "created_at")
        _shift(Payment.objects.using(db).filter(invoice__admission=stay), began, "paid_at", "created_at")
        stay = Admission.objects.using(db).get(pk=stay.pk)
        self.ward_work(stay, doctor, nurses, desk, diagnosis, age)
        if diagnosis in SURGERY:
            self.surgery(stay, doctor, diagnosis, done=state != "AD" or days >= 1)
        if p_index in (1, 6, 4):
            services.save_insurance(db, stay, {"mode": "CL", "insurer": ("Star Health", "HDFC ERGO", "Niva Bupa")[p_index % 3], "tpa": "Medi Assist",
                                               "policy_number": f"POL{p_index:03d}-{2026}-{48211 + p_index}", "member_id": f"MBR{p_index:05d}",
                                               "policy_holder": "Self", "relation": "self", "valid_till": str(timezone.localdate() + timedelta(days=200)),
                                               "pre_auth_number": f"PA{p_index:06d}", "pre_auth_status": ("PN", "AP", "PA")[p_index % 3],
                                               "requested_amount": "150000", "approved_amount": "" if p_index % 3 == 0 else "120000"}, desk.pk)
        charges.sync_stay_charges(db, stay, services.ipd_settings(hid), desk.pk)
        if state in ("DI", "DC"):
            self.discharge(stay, doctor, desk, diagnosis, icd, finish=state == "DC", extra=back - days)

    def ward_work(self, stay, doctor, nurses, desk, diagnosis, age):
        """Notes, readings, the medicine chart, issues and lab tests over the stay's days."""
        from apps.hospital_patients.models import Vitals
        from apps.ipd import services
        from apps.ipd.models import IPDNote, MedicationDose, MedicineIssue
        db, hid, rng = self.db, self.hospital.pk, self.rng
        began, now = stay.admitted_at, timezone.now()
        nurse = nurses[0] if nurses else desk
        hours = max(2, int((now - began).total_seconds() // 3600))

        def note(kind, text, at, who, sections=None):
            n = services.add_note(db, stay, kind, text, who.pk, sections=sections)
            IPDNote.objects.using(db).filter(pk=n.pk).update(written_at=at, created_at=at)

        note(IPDNote.TYPE_ADMISSION, "", began + timedelta(minutes=40), doctor, sections={
            "chief_complaints": stay.reason, "history_of_present_illness": f"{stay.reason}. Symptoms for the last few days, worse since yesterday.",
            "past_history": "Known hypertensive on regular medicines." if age > 50 else "No significant past illness.",
            "general_examination": "Conscious, oriented. Afebrile at present. Pallor absent. Hydration fair.",
            "systemic_examination": "CVS: S1 S2 heard. RS: bilateral air entry present. P/A: soft.", "provisional_diagnosis": diagnosis,
            "plan": "Admit, investigations, IV medicines as charted, monitor vitals 4-hourly."})
        for d in range(0, hours // 24 + 1):
            at = began + timedelta(days=d, hours=10)
            if at < now:
                note(IPDNote.TYPE_DOCTOR, ("Patient comfortable, vitals stable. Continue same treatment." if d else
                                           "Seen on admission. Investigations sent. Started on IV medicines."), at, doctor)
            for shift, h in (("morning", 7), ("evening", 19)):
                at = began + timedelta(days=d, hours=h)
                if at < now:
                    note(IPDNote.TYPE_NURSING, f"Patient seen on {shift} round. Medicines given as charted. Intake and output recorded.", at,
                         nurses[(d + (h > 12)) % len(nurses)] if nurses else desk)
                    note(IPDNote.TYPE_HANDOVER, f"Handover ({shift}): IV line patent, no fresh complaints. Watch temperature and urine output.",
                         at + timedelta(hours=6), nurses[(d + 1) % len(nurses)] if nurses else desk)
        for k in range(0, hours, 6):
            at = began + timedelta(hours=k + 1)
            values = {"systolic_bp": 118 + rng.randint(-8, 22), "diastolic_bp": 76 + rng.randint(-6, 12), "pulse_rate": 76 + rng.randint(0, 28),
                      "temperature": f"{98.4 + rng.random() * (2.2 if k < 24 else 0.8):.1f}", "spo2": 94 + rng.randint(0, 5), "respiratory_rate": 16 + rng.randint(0, 6)}
            if age < 14:
                values = {"pulse_rate": 100 + rng.randint(0, 25), "temperature": f"{98.6 + rng.random() * 1.6:.1f}", "spo2": 96 + rng.randint(0, 3), "respiratory_rate": 26}
            v = services.record_vitals(db, hid, stay, nurse.pk, values)
            Vitals.objects.using(db).filter(pk=v.pk).update(recorded_at=at)
        for drug, dose, freq, route in ORDERS.get(diagnosis, []):
            med = self.med[drug]
            order = services.order_medicine(db, stay, {"medicine": med.pk, "dosage": dose, "frequency": freq, "route": route,
                                                       "start_at": began + timedelta(hours=1)}, doctor.pk)
            issue = services.issue_medicine(db, hid, stay, med, {"IF": 4, "IN": 6}.get(med.form, 10), desk.pk, order=order)
            MedicineIssue.objects.using(db).filter(pk=issue.pk).update(issued_at=began + timedelta(hours=2))
        services.ensure_doses(db, hid, stay)
        missed_after = timedelta(minutes=60)
        for dose in MedicationDose.objects.using(db).filter(order__admission=stay, status=MedicationDose.STATUS_DUE, due_at__lt=now - timedelta(minutes=20)).order_by("due_at"):
            if rng.random() < 0.06:
                services.record_dose(db, dose, MedicationDose.STATUS_HELD, nurse.pk, "nil_by_mouth", "Nil by mouth before procedure")
            elif rng.random() < 0.04 and dose.due_at < now - missed_after:
                continue                                       # one left uncharted: shows as overdue
            else:
                services.record_dose(db, dose, MedicationDose.STATUS_GIVEN, nurse.pk)
                MedicationDose.objects.using(db).filter(pk=dose.pk).update(given_at=dose.due_at + timedelta(minutes=rng.randint(0, 25)))
        self.lab_tests(stay, doctor, diagnosis)

    def lab_tests(self, stay, doctor, diagnosis):
        from apps.billing.services import add_line
        from apps.hospital_setup.models import NextNumber
        from apps.ipd import charges
        from apps.lab.models import LabReport, LabRequest
        db = self.db
        tech = next((t for t, b in self.labtech if b == stay.branch_department.branch.name), self.labtech[0][0])
        charges._lock_stay(db, stay)
        invoice = charges.stay_invoice(db, stay, doctor.pk)
        for n, code in enumerate(LABS.get(diagnosis, [])):
            test = self.lab[code]
            line = add_line(invoice, db, {"quantity": 1, "description": test.name}, test.service, doctor.pk)
            req = LabRequest.objects.using(db).filter(invoice_item=line).first()
            if req is None:
                continue
            at = stay.admitted_at + timedelta(hours=1, minutes=10 * n)
            done = timezone.now() - at > timedelta(hours=test.turnaround_hours + 2)
            LabRequest.objects.using(db).filter(pk=req.pk).update(
                admission=stay, requested_by=doctor, urgency="urgent" if n == 0 else "routine", clinical_notes=diagnosis, ordered_at=at,
                status="completed" if done else ("collected" if n == 0 else "ordered"), collected_at=at + timedelta(minutes=30) if done or n == 0 else None)
            if done:
                LabReport.objects.using(db).create(
                    request=req, patient_id=stay.patient_id, report_number=NextNumber.next(req.branch_id, "lab_report", db)[0], status="delivered",
                    result_summary=RESULTS.get(code, "Within normal limits."), performed_by=tech, verified_by=tech,
                    delivered_at=at + timedelta(hours=test.turnaround_hours))

    def surgery(self, stay, doctor, diagnosis, done):
        from apps.ipd import services
        from apps.ipd.models import Procedure
        db, hid = self.db, self.hospital.pk
        code, anaesthesia, findings, notes = SURGERY[diagnosis]
        theatre = self.room[(MAIN, "OT 2" if diagnosis == "Fracture neck of femur" else "OT 1")]
        anaesthetist = next(d for d, _b, dn in self.doctors if dn == "Anaesthesiology")
        when = stay.admitted_at + timedelta(hours=20) if done else timezone.now() + timedelta(hours=18)
        p = services.schedule_procedure(db, hid, {"admission": stay.pk, "service": self.svc[code].pk, "scheduled_at": when, "surgeon": doctor.pk,
                                                  "anaesthetist": anaesthetist.pk, "anaesthesia_type": anaesthesia, "room": theatre.pk,
                                                  "team": [{"name": "Sister Divya Nair", "role": "Scrub nurse"}]}, doctor.pk)
        if not done:
            services.update_procedure(db, p, {"pre_op_checklist": {"Consent signed": True, "Allergies checked": True}}, doctor.pk)
            return
        services.update_procedure(db, p, {"pre_op_checklist": {k: True for k in p.pre_op_checklist}, "action": "start"}, doctor.pk)
        services.update_procedure(db, p, {"findings": findings, "procedure_notes": notes, "complications": "None",
                                          "post_op_instructions": "Nil by mouth for 6 hours, then liquids. Ambulate next morning.", "blood_loss_ml": 50,
                                          "action": "finish"}, doctor.pk)
        Procedure.objects.using(db).filter(pk=p.pk).update(started_at=when + timedelta(minutes=20), ended_at=when + timedelta(minutes=95))

    def discharge(self, stay, doctor, desk, diagnosis, icd, finish, extra):
        """Start the discharge with the summary written; a finished one is signed, discharged and paid, then dated `extra` days back."""
        from apps.billing.models import Invoice, Payment
        from apps.billing.services import add_payment
        from apps.ipd import services
        from apps.ipd.models import Admission, AdmissionMovement, DischargeSummary, IPDNote, MedicationDose, MedicationOrder, MedicineIssue, Procedure
        from apps.hospital_patients.models import Vitals
        from apps.lab.models import LabReport, LabRequest
        db, hid = self.db, self.hospital.pk
        summary = services.start_discharge(db, stay, doctor.pk, timezone.localdate(), hid)
        texts = {s["key"]: SUMMARY_TEXT.get(s["key"], f"{s['title']}: as documented in the case sheet.").format(d=diagnosis, r=stay.reason)
                 for s in summary.sections}
        meds = [{"drug_text": d, "generic": self.med[d].generic_name, "dose": dose, "frequency": f, "route": r, "duration_days": 5, "status": "continue"}
                for d, dose, f, r in ORDERS.get(diagnosis, [])[:2] if r == "oral"] or [{"drug_text": "Dolo 650", "generic": "Paracetamol", "dose": "650 mg",
                                                                                     "frequency": "sos", "route": "oral", "duration_days": 3, "status": "new"}]
        services.update_summary(db, summary, {"diagnoses": [{"condition": diagnosis, "icd10_guess": icd, "is_primary": True}], "medications": meds,
                                              "sections": texts, "follow_up_in_days": 7})
        if not finish:
            return
        summary = DischargeSummary.objects.using(db).get(pk=summary.pk)
        services.sign_summary(db, hid, summary, doctor.pk)
        stay, invoice = services.complete_discharge(db, hid, Admission.objects.using(db).get(pk=stay.pk), desk.pk, Admission.DISCHARGE_NORMAL)
        invoice = Invoice.objects.using(db).select_for_update().get(pk=invoice.pk)
        due = invoice.total_amount - invoice.paid_amount - invoice.payer_amount
        if due > 0:
            add_payment(invoice, db, due, "Card", f"FINAL{str(stay.pk)[:6]}", desk.pk)
        # the whole stay happened `extra` days ago
        delta = timedelta(days=extra)
        _shift(Admission.objects.using(db).filter(pk=stay.pk), delta, "created_at", "admitted_at", "discharged_at")
        _shift(AdmissionMovement.objects.using(db).filter(admission=stay), delta, "moved_at")
        _shift(IPDNote.objects.using(db).filter(admission=stay), delta, "written_at", "created_at")
        _shift(Vitals.objects.using(db).filter(admission=stay), delta, "recorded_at", "created_at")
        _shift(MedicationOrder.objects.using(db).filter(admission=stay), delta, "start_at", "stop_at", "created_at")
        _shift(MedicationDose.objects.using(db).filter(order__admission=stay), delta, "due_at", "given_at")
        _shift(MedicineIssue.objects.using(db).filter(admission=stay), delta, "issued_at", "created_at")
        _shift(Procedure.objects.using(db).filter(admission=stay), delta, "scheduled_at", "started_at", "ended_at", "created_at")
        _shift(LabRequest.objects.using(db).filter(admission=stay), delta, "ordered_at", "collected_at")
        _shift(LabReport.objects.using(db).filter(request__admission=stay), delta, "delivered_at", "created_at")
        _shift(DischargeSummary.objects.using(db).filter(admission=stay), delta, "signed_at", "created_at")
        _shift(Invoice.objects.using(db).filter(admission=stay), delta, "created_at", "issued_at")
        _shift(Payment.objects.using(db).filter(invoice__admission=stay), delta, "paid_at", "created_at")


FEMALE = {"Kavya", "Priya", "Ananya", "Meera", "Lakshmi", "Deepa", "Mary", "Anitha", "Shalini", "Reshma", "Divya", "Pooja", "Sunitha", "Jincy",
          "Kavitha", "Rekha", "Swathi", "Harini", "Nandini"}
RESULTS = {"LAB-CBC": "Hb 12.4 g/dl, TLC 11,200/cumm, platelets 1.6 lakh/cumm.", "LAB-NS1": "Dengue NS1 antigen: Positive.",
           "LAB-TROP": "Troponin I: 0.02 ng/ml (normal).", "LAB-KFT": "Urea 32 mg/dl, creatinine 1.1 mg/dl.", "LAB-ELEC": "Na 136, K 4.1, Cl 101 mmol/l.",
           "LAB-LFT": "Bilirubin 0.9 mg/dl, SGOT 42, SGPT 38 U/l.", "LAB-CRP": "CRP 48 mg/l (raised).", "LAB-PTINR": "PT 13.2 s, INR 1.05.",
           "LAB-RBS": "Random blood sugar 312 mg/dl.", "LAB-HBA1C": "HbA1c 9.8%.", "LAB-UCS": "E. coli > 10^5 CFU/ml, sensitive to ceftriaxone.",
           "LAB-LIP": "Total cholesterol 228, LDL 152, HDL 38, TG 190 mg/dl.", "LAB-BGRP": "B positive.", "LAB-VIRAL": "Non-reactive."}
SUMMARY_TEXT = {
    "presenting_complaints": "{r}.", "history": "Admitted with {r}. No known drug allergies.",
    "examination": "On admission: conscious, oriented, vitals stable apart from the presenting illness.",
    "investigations": "Blood tests and imaging as listed in the case sheet; key results reviewed.",
    "course": "Treated for {d} with IV medicines and supportive care. Improved steadily; afebrile and comfortable for the last 24 hours.",
    "procedure": "Procedure done as per the operation notes; post-operative period uneventful.",
    "condition_at_discharge": "Stable. Tolerating oral diet, ambulant.",
    "advice": "Take medicines as prescribed. Plenty of oral fluids. Return immediately if fever, pain or breathlessness.",
    "follow_up": "Review in the OPD after 7 days with reports.",
}
