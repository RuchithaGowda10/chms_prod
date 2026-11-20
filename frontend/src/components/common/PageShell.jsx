/** components/common/PageShell.jsx */
import { useAuth } from "../../hooks/useAuth";
import { ROLES } from "../../constants/roles";

export function PageShell({ title, action, children }) {
  const { user } = useAuth();
  // The patient portal's top bar already shows the page title, so don't repeat it.
  const showTitle = title && user?.role !== ROLES.PATIENT;
  return (
    <div style={{ padding: "24px" }}>
      {(showTitle || action) && (
        <div className="page-header">
          {showTitle && <h1 className="page-title">{title}</h1>}
          {action && <div style={{ marginLeft: "auto" }}>{action}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

export default PageShell;
