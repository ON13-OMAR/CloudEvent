// The top menu. Each role sees only its own links.
import { NavLink } from 'react-router-dom';
import useAuth from '../hooks/useAuth';
import { isAdmin, isAttendee, MANAGERS } from '../utils/roles';

export default function Navbar() {
  const { user, logout } = useAuth();

  function handleLogout() {
    logout();
    // A full reload, so the next person to log in does not land on this user's page.
    window.location.assign('/login');
  }

  return (
    <nav className="navbar">
      <strong>CloudEvents</strong>

      {user && (
        <>
          {/* "end" keeps this link from staying highlighted on other pages */}
          <NavLink to="/events" end>
            Events
          </NavLink>
          {isAttendee(user) && <NavLink to="/my-registrations">My registrations</NavLink>}
          {MANAGERS.includes(user.role) && (
            <>
              <NavLink to="/organizer/events">Manage events</NavLink>
              <NavLink to="/organizer/venues">Venues</NavLink>
              <NavLink to="/organizer/tickets">Find ticket</NavLink>
            </>
          )}
          {isAdmin(user) && (
            <>
              <NavLink to="/admin/users">Users</NavLink>
              <NavLink to="/admin/stats">Statistics</NavLink>
            </>
          )}
        </>
      )}

      <span className="navbar-right">
        {user ? (
          <>
            <NavLink to="/account">
              {user.name} ({user.role})
            </NavLink>
            <button type="button" onClick={handleLogout}>
              Log out
            </button>
          </>
        ) : (
          <>
            <NavLink to="/login">Log in</NavLink>
            <NavLink to="/signup">Sign up</NavLink>
          </>
        )}
      </span>
    </nav>
  );
}
