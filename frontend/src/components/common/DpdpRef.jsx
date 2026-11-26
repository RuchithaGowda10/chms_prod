/** components/common/DpdpRef.jsx — a small tag that names the clause of the Digital Personal Data Protection Act, 2023 a piece of the screen comes from,
 *  with its plain wording on hover or focus. <DpdpRef s="6(4)" /> or <DpdpRef s={["11", "12"]} />. */
import { DPDP, DPDP_ACT } from "../../utils/dpdp";

const base = {
  display: "inline-flex", alignItems: "center", gap: 4, padding: "1px 8px", borderRadius: 999, fontSize: 11, fontWeight: 650, lineHeight: 1.6, whiteSpace: "nowrap",
  background: "color-mix(in srgb, var(--color-primary) 10%, transparent)", color: "var(--color-primary-text, var(--color-primary))", cursor: "help", verticalAlign: "middle",
};

export default function DpdpRef({ s, light = false, style }) {
  const list = Array.isArray(s) ? s : [s];
  const label = `DPDP Act ${list.map((x) => `s.${x}`).join(", ")}`;
  const title = list.map((x) => `${DPDP_ACT}, section ${x}${DPDP[x] ? `: ${DPDP[x]}` : ""}`).join("\n");
  return (
    <span tabIndex={0} title={title} aria-label={title} style={{ ...base, ...(light ? { background: "rgba(255,255,255,.18)", color: "#fff" } : null), ...style }}>
      {label}
    </span>
  );
}
