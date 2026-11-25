import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../auth/useAuth.js';

/** Sidebar shell for organizer and admin tools (inside MainLayout). */
export default function DashboardLayout() {
  const { user } = useAuth();
  return (
    <div className="dash">
      <aside className="sidebar" aria-label="Section">
        <h3>Organizer</h3>
        <NavLink to="/organizer" end>
          My events
        </NavLink>
        <NavLink to="/organizer/events/new">New event</NavLink>
        <NavLink to="/organizer/venues">Venues</NavLink>
        {user?.role === 'admin' && (
          <>
            <h3>Administration</h3>
            <NavLink to="/admin" end>
              Statistics
            </NavLink>
            <NavLink to="/admin/users">Users &amp; roles</NavLink>
            <NavLink to="/admin/events">All events</NavLink>
            <NavLink to="/admin/audit">Audit log</NavLink>
          </>
        )}
      </aside>
      <section>
        <Outlet />
      </section>
    </div>
  );
}
