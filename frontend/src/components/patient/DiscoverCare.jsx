/** components/patient/DiscoverCare.jsx
 *  Find doctors and hospitals, inside the dashboard: Doctors / Hospitals tabs that share a search box, city,
 *  specialization and (for doctors) experience, fee, nearby and sort filters. The search text, specialization and
 *  tab are controlled by the dashboard hero so its search box drives this list.
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Building2, Search } from "lucide-react";
import { useHospitals } from "../../hooks/usePatientData";
import { patientApi } from "../../api/patient";
import apiClient from "../../services/api.client";
import { useGeolocation } from "../../hooks/useGeolocation";
import API_ENDPOINTS from "../../config/api.config";
import ROUTES from "../../config/routes.config";

const chip = (on) => ({
  padding: "7px 14px", fontSize: "var(--font-size-base)", borderRadius: 999, cursor: "pointer", whiteSpace: "nowrap",
  border: `1px solid ${on ? "var(--color-primary)" : "var(--color-border)"}`,
  background: on ? "var(--color-primary)" : "var(--color-surface, #fff)",
  color: on ? "#fff" : "var(--color-text-secondary)", fontWeight: on ? 600 : 500,
});
const input = { padding: "10px 12px", fontSize: "var(--font-size-base)", borderRadius: 10, border: "1px solid var(--color-border)", background: "var(--color-surface, #fff)" };

export default function DiscoverCare({ q, setQ, spec, setSpec, tab, setTab }) {
  const navigate = useNavigate();

  const geo = useGeolocation();
  const near = geo.coords ? { lat: geo.coords.lat, lng: geo.coords.lng } : null;
  const { data: hospData, isLoading: loadingHosp } = useHospitals(near || {});
  const hospitals = useMemo(() => hospData?.results || [], [hospData]);

  // Doctors of every hospital the patient can book with, combined into one list.
  const [doctors, setDoctors] = useState([]);
  const [loadingDocs, setLoadingDocs] = useState(true);
  useEffect(() => {
    if (loadingHosp) return undefined;
    let live = true;
    Promise.all(hospitals.map(h =>
      patientApi.listHospitalDoctors(h.hospital_id)
        .then((data) => (data?.results || []).map(d => ({ ...d, hospital_id: h.hospital_id, hospital: h.name, hospital_city: h.city, distance_km: h.distance_km })))
        .catch(() => []),
    )).then(lists => { if (live) { setDoctors(lists.flat()); setLoadingDocs(false); } });
    return () => { live = false; };
  }, [hospitals, loadingHosp]);

  const [city, setCity] = useState("");
  const [minExp, setMinExp] = useState("");
  const [maxFee, setMaxFee] = useState("");
  const [sort, setSort] = useState("");

  const cities = useMemo(() => [...new Set(hospitals.map(h => h.city).filter(Boolean))].sort(), [hospitals]);
  const specs = useMemo(() => [...new Set(doctors.map(d => (d.specialisation || "").trim()).filter(Boolean))].sort(), [doctors]);
  const clear = () => { setQ(""); setCity(""); setSpec(""); setMinExp(""); setMaxFee(""); setSort(""); };

  const needle = q.trim().toLowerCase();
  const shownDoctors = useMemo(() => {
    const list = doctors.filter(d =>
      (!city || d.hospital_city === city)
      && (!spec || (d.specialisation || "").trim() === spec)
      && (minExp === "" || (d.experience_years || 0) >= Number(minExp))
      && (maxFee === "" || (d.consultation_fee != null && Number(d.consultation_fee) <= Number(maxFee)))
      && (!needle || [d.name, d.specialisation, d.hospital].some(f => (f || "").toLowerCase().includes(needle))));
    if (sort === "experience") list.sort((a, b) => (b.experience_years || 0) - (a.experience_years || 0));
    if (sort === "fee") list.sort((a, b) => Number(a.consultation_fee || 0) - Number(b.consultation_fee || 0));
    if (sort === "distance") list.sort((a, b) => (a.distance_km ?? Infinity) - (b.distance_km ?? Infinity));
    if (sort === "name") list.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    return list;
  }, [doctors, city, spec, minExp, maxFee, needle, sort]);

  const specsByHospital = useMemo(() => {
    const m = new Map();
    doctors.forEach(d => { if (d.specialisation) { const s = m.get(d.hospital_id) || new Set(); s.add(d.specialisation.trim()); m.set(d.hospital_id, s); } });
    return m;
  }, [doctors]);
  const docCount = useMemo(() => {
    const m = new Map();
    doctors.forEach(d => m.set(d.hospital_id, (m.get(d.hospital_id) || 0) + 1));
    return m;
  }, [doctors]);
  const shownHospitals = useMemo(() => hospitals.filter(h =>
    (!city || h.city === city)
    && (!spec || specsByHospital.get(h.hospital_id)?.has(spec))
    && (!needle || [h.name, h.city, h.state].some(f => (f || "").toLowerCase().includes(needle)))), [hospitals, city, spec, needle, specsByHospital]);

  const loading = loadingHosp || loadingDocs;
  const goDoctor = (d) => navigate(ROUTES.PATIENT.DOCTOR_PROFILE(d.hospital_id, d.staff_user_id));

  return (
    <section aria-label="Find doctors and hospitals">
        <div role="tablist" style={{ display: "flex", gap: 4, borderBottom: "1px solid var(--color-border)", marginBottom: 16 }}>
          {[["doctors", "Doctors"], ["hospitals", "Hospitals"]].map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} style={{
              padding: "10px 16px", fontSize: "var(--font-size-base)", background: "none", border: "none", cursor: "pointer", marginBottom: -1,
              fontWeight: tab === id ? 600 : 500, color: tab === id ? "var(--color-primary)" : "var(--color-text-muted)",
              borderBottom: `2px solid ${tab === id ? "var(--color-primary)" : "transparent"}`,
            }}>{label}</button>
          ))}
        </div>

        <div className="card" style={{ padding: 16, display: "grid", gap: 12, marginBottom: 16 }}>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 240px", display: "flex", alignItems: "center", gap: 8, ...input }}>
              <Search size={15} color="var(--color-text-muted)" />
              <input value={q} onChange={e => setQ(e.target.value)} aria-label="Search" style={{ border: "none", outline: "none", flex: 1, fontSize: "var(--font-size-base)", background: "transparent" }}
                placeholder={tab === "doctors" ? "Search by doctor, hospital or specialty" : "Search hospitals"} />
            </div>
            <select aria-label="City" value={city} onChange={e => setCity(e.target.value)} style={input}>
              <option value="">All cities</option>
              {cities.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            {tab === "doctors" && (
              <select aria-label="Sort by" value={sort} onChange={e => setSort(e.target.value)} style={input}>
                <option value="">Sort: Relevance</option>
                <option value="experience">Experience: high to low</option>
                <option value="fee">Fee: low to high</option>
                <option value="name">Name: A to Z</option>
                <option value="distance" disabled={!near}>Nearest first{near ? "" : " (turn on Nearby)"}</option>
              </select>
            )}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button style={chip(!spec)} onClick={() => setSpec("")}>All</button>
            {specs.map(s => <button key={s} style={chip(spec === s)} onClick={() => setSpec(spec === s ? "" : s)}>{s}</button>)}
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <button style={chip(!!near)} onClick={() => (near ? geo.clear() : geo.request())} disabled={geo.status === "requesting"}>
              {geo.status === "requesting" ? "Finding you…" : near ? "Nearby: on" : "Nearby"}
            </button>
            {geo.errorMessage && <span style={{ fontSize: "var(--font-size-sm)", color: "var(--color-error)" }}>{geo.errorMessage}</span>}
            {tab === "doctors" && (
              <>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "var(--font-size-sm)", color: "var(--color-text-secondary)" }}>
                  Min. experience (yrs)
                  <input type="number" min="0" max="60" value={minExp} onChange={e => setMinExp(e.target.value)} placeholder="Any" style={{ ...input, width: 84 }} />
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "var(--font-size-sm)", color: "var(--color-text-secondary)" }}>
                  Max. fee (₹)
                  <input type="number" min="0" value={maxFee} onChange={e => setMaxFee(e.target.value)} placeholder="Any" style={{ ...input, width: 96 }} />
                </label>
              </>
            )}
            <button className="btn-outline" style={{ fontSize: "var(--font-size-sm)", padding: "6px 12px" }} onClick={clear}>Clear filters</button>
          </div>
        </div>

        {loading ? (
          <div className="card" style={{ padding: 36, textAlign: "center", color: "var(--color-text-muted)" }}>Loading…</div>
        ) : tab === "doctors" ? (
          shownDoctors.length === 0 ? (
            <div className="card" style={{ padding: 36, textAlign: "center" }}>
              <div style={{ fontWeight: 600, marginBottom: 8 }}>No doctors match these filters</div>
              <button className="btn-outline" onClick={clear}>Clear filters</button>
            </div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 16 }}>
              {shownDoctors.map(d => (
                <article key={`${d.hospital_id}-${d.staff_user_id}`} className="card card--interactive" style={{ padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
                  <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                    <div style={{ width: 52, height: 52, borderRadius: "50%", overflow: "hidden", flexShrink: 0, background: "var(--color-primary-light)", color: "var(--color-primary-text, var(--color-primary))",
                                  display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: "var(--font-size-lg)" }}>
                      {d.photo ? <img src={d.photo} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                        : (d.name || "D").replace(/^dr\.?\s*/i, "").split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase()}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{d.name}</div>
                      <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)" }}>{d.specialisation || "Specialisation not listed"}</div>
                    </div>
                  </div>
                  <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-secondary)" }}>
                    {d.experience_years != null ? `${d.experience_years} years experience · ` : ""}{d.hospital}{d.distance_km != null ? ` · ${d.distance_km} km away` : ""}
                  </div>
                  <div style={{ fontWeight: 700 }}>{d.consultation_fee ? <>₹{d.consultation_fee} <span style={{ fontWeight: 400, fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)" }}>consultation</span></> : <span style={{ fontWeight: 400, fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)" }}>Fee not listed</span>}</div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button className="btn-outline" style={{ fontSize: "var(--font-size-sm)", padding: "7px 12px" }} onClick={() => goDoctor(d)}>View Profile</button>
                    <button className="btn-primary" style={{ fontSize: "var(--font-size-sm)", padding: "7px 12px" }} onClick={() => goDoctor(d)}>Book Appointment</button>
                  </div>
                </article>
              ))}
            </div>
          )
        ) : shownHospitals.length === 0 ? (
          <div className="card" style={{ padding: 36, textAlign: "center" }}>
            <div style={{ fontWeight: 600, marginBottom: 8 }}>No hospitals match</div>
            <button className="btn-outline" onClick={clear}>Clear filters</button>
          </div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 16 }}>
            {shownHospitals.map(h => (
              <article key={h.hospital_id} className="card card--interactive" style={{ padding: 0, overflow: "hidden" }}>
                <div style={{ height: 96, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--color-primary-light)", color: "var(--color-primary-text, var(--color-primary))" }}>
                  {h.logo ? <img src={h.logo} alt="" style={{ maxHeight: 64, maxWidth: "70%", objectFit: "contain" }} /> : <Building2 size={36} aria-label="Hospital" />}
                </div>
                <div style={{ padding: 16, display: "grid", gap: 8 }}>
                  <div style={{ fontWeight: 600, fontSize: "var(--font-size-lg)" }}>{h.name}</div>
                  <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)" }}>{[h.city, h.state].filter(Boolean).join(", ") || "Location not listed"}{h.distance_km != null ? ` · ${h.distance_km} km away` : ""}</div>
                  <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-secondary)" }}>{[...(specsByHospital.get(h.hospital_id) || [])].slice(0, 3).join(", ")}</div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span><b>{docCount.get(h.hospital_id) || 0}</b> doctors</span>
                    <button className="btn-primary" style={{ fontSize: "var(--font-size-sm)", padding: "7px 12px" }} onClick={() => navigate(ROUTES.PATIENT.HOSPITAL_DOCTORS(h.hospital_id))}>View Hospital</button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

    </section>
  );
}
