import { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { useAuth } from '../auth/useAuth.js';
import { cap } from '../utils/format.js';

const LINKS = {
  attendee: [
    ['/', 'Events', true],
    ['/tickets', 'My tickets'],
    ['/notifications', 'Notifications'],
  ],
  organizer: [
    ['/', 'Events', true],
    ['/organizer', 'My events'],
    ['/organizer/venues', 'Venues'],
    ['/notifications', 'Notifications'],
  ],
  admin: [
    ['/', 'Events', true],
    ['/admin', 'Dashboard', true],
    ['/admin/users', 'Users'],
    ['/organizer', 'Organizer tools'],
  ],
};

/** Role-aware navigation. Hiding a link is a convenience; the backend enforces permissions. */
export default function Navbar() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const links = user ? LINKS[user.role] || [] : [];

  return (
    <header className={`navbar ${open ? 'open' : ''}`}>
      <div className="navbar-inner">
        <Link to="/" className="brand">
          Cloud<span>Events</span>
        </Link>
        {user && (
          <>
            <button
              type="button"
              className="nav-toggle"
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
            >
              Menu
            </button>
            <nav className="nav-links" aria-label="Main" onClick={() => setOpen(false)}>
              {links.map(([to, label, end]) => (
                <NavLink key={to} to={to} end={end}>
                  {label}
                </NavLink>
              ))}
            </nav>
            <div className="nav-user">
              <span>
                {user.name} <span className="badge neutral">{cap(user.role)}</span>
              </span>
              <button type="button" className="btn small secondary" onClick={() => logout()}>
                Sign out
              </button>
            </div>
          </>
        )}
      </div>
    </header>
  );
}
