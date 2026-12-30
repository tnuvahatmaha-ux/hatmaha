import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { usePermissions } from '../context/PermissionsContext.jsx';
import { Forbidden, Loading } from './ui/index.jsx';

/** מפנה להתחברות, ושומר לאן המשתמש ניסה להגיע */
export function ProtectedRoute({ children }) {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="auth-shell">
        <Loading text="בודק הרשאות…" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }

  return children;
}

/** מסך שדורש הרשאה מסוימת */
export function RequirePermission({ resource, action, when, children }) {
  const permissions = usePermissions();
  const { can, loading, profile } = permissions;
  if (loading && !profile) return <Loading />;
  if (!(when ? when(permissions) : can(resource, action))) {
    return <Forbidden text="פנה/י למנהל ההטמעה אם נדרשת לך גישה למסך הזה." />;
  }
  return children;
}
