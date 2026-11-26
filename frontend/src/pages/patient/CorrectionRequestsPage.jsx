/** pages/patient/CorrectionRequestsPage.jsx — the correction requests now live in Privacy & Consent, under "Your rights". An old link or bookmark lands there. */
import { Navigate } from "react-router-dom";
import ROUTES from "../../config/routes.config";

export default function CorrectionRequestsPage() {
  return <Navigate to={`${ROUTES.PATIENT.PRIVACY_CONSENT}?tab=rights&open=correct`} replace />;
}
