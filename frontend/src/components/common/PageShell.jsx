/** components/common/PageShell.jsx — the frame of every staff page: where you are (an optional "back" link), what the page is (title),
 *  what it is for (description), and the page's main actions on the right. Also names the browser tab after the page. */
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { ROLES } from "../../constants/roles";

export function PageShell({ title, description, action, back, children }) {
  const { user } = useAuth();
  // The patient portal's top bar already shows the page title, so don't repeat it.
  const showTitle = title && user?.role !== ROLES.PATIENT;

  useEffect(() => {
    const parts = [typeof title === "string" && title, user?.hospital_name || "Atomwalk HMS"].filter(Boolean);
    document.title = parts.join(" · ");
  }, [title, user?.hospital_name]);

  return (
    <div className="page-shell" style={{ padding: "24px" }}>
      {(showTitle || action || back) && (
        <div className="page-header">
          <div className="page-header-text">
            {back && (
              <Link className="page-back" to={back.to}><ChevronLeft size={15} aria-hidden="true" />{back.label}</Link>
            )}
            {showTitle && <h1 className="page-title">{title}</h1>}
            {showTitle && description && <p className="page-description">{description}</p>}
          </div>
          {action && <div className="page-actions">{action}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

/** A helpful empty list: what would be here, why it is empty, and the next step. */
export function EmptyState({ icon: Icon, title, children, action }) {
  return (
    <div className="empty-state" role="status">
      {Icon && <div className="empty-state-icon"><Icon size={22} aria-hidden="true" /></div>}
      <div className="empty-state-title">{title}</div>
      {children && <div className="empty-state-text">{children}</div>}
      {action && <div className="empty-state-action">{action}</div>}
    </div>
  );
}

export default PageShell;
