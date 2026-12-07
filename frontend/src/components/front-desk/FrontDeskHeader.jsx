/** components/front-desk/FrontDeskHeader.jsx — the front desk's page header, drawn the same as every other page's (components/common/PageShell.jsx):
 *  the title, one line on what the page is for, and the page's actions. */
import { useEffect } from "react";
import { useAuth } from "../../hooks/useAuth";

export default function FrontDeskHeader({ title, subtitle, actions }) {
  const { user } = useAuth();
  useEffect(() => {
    if (typeof title === "string") document.title = [title, user?.hospital_name || "Atomwalk HMS"].join(" · ");
  }, [title, user?.hospital_name]);
  return (
    <div className="page-header">
      <div className="page-header-text">
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-description">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}
