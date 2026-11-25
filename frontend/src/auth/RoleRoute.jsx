import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from './useAuth.js';
import { HOME_BY_ROLE } from './roles.js';

/**
 * Requires one of the given roles. This only improves navigation: the backend rejects the same
 * calls with 403 regardless of what the UI shows.
 */
export default function RoleRoute({ roles }) {
  const { user } = useAuth();
  if (!roles.includes(user?.role)) return <Navigate to={HOME_BY_ROLE[user?.role] || '/'} replace />;
  return <Outlet />;
}
