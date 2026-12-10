import { Navigate } from "react-router-dom";

/**
 * Arrangers use the same secure composer record and upload permissions,
 * but land directly on the arrangements-only view.
 */
export default function ArrangerDashboard() {
  return <Navigate to="/composer?tab=arrangements" replace />;
}
