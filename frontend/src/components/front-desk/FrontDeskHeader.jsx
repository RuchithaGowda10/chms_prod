/** components/front-desk/FrontDeskHeader.jsx — the one header every front desk page starts with: eyebrow, title, a line of help, and the page's main actions on the right. */
export default function FrontDeskHeader({ title, subtitle, actions }) {
  return (
    <div className="fdc-header-row">
      <div>
        <div className="fdc-eyebrow">Front Desk</div>
        <h1 className="fdc-title" style={{ margin: 0 }}>{title}</h1>
        {subtitle && <div className="fdc-subtitle">{subtitle}</div>}
      </div>
      {actions && <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>{actions}</div>}
    </div>
  );
}
