import { Link, Navigate, Route, Routes } from 'react-router-dom';
import MainLayout from '../layouts/MainLayout.jsx';
import DashboardLayout from '../layouts/DashboardLayout.jsx';
import ProtectedRoute from '../auth/ProtectedRoute.jsx';
import RoleRoute from '../auth/RoleRoute.jsx';
import Login from '../pages/auth/Login.jsx';
import Register from '../pages/auth/Register.jsx';
import EventList from '../pages/events/EventList.jsx';
import EventDetail from '../pages/events/EventDetail.jsx';
import MyTickets from '../pages/attendee/MyTickets.jsx';
import TicketDetail from '../pages/attendee/TicketDetail.jsx';
import MyNotifications from '../pages/attendee/MyNotifications.jsx';
import Dashboard from '../pages/organizer/Dashboard.jsx';
import EventForm from '../pages/organizer/EventForm.jsx';
import Venues from '../pages/organizer/Venues.jsx';
import Attendees from '../pages/organizer/Attendees.jsx';
import Report from '../pages/organizer/Report.jsx';
import Announce from '../pages/organizer/Announce.jsx';
import Stats from '../pages/admin/Stats.jsx';
import Users from '../pages/admin/Users.jsx';
import AllEvents from '../pages/admin/AllEvents.jsx';
import Audit from '../pages/admin/Audit.jsx';
import EmptyState from '../components/EmptyState.jsx';

const NotFound = () => (
  <EmptyState icon="🧭" title="Page not found">
    <Link to="/">Back to events</Link>
  </EmptyState>
);

/**
 * Route table. RoleRoute only decides what the UI shows: every endpoint is protected again by the
 * backend (401/403), so editing the URL by hand never exposes anything.
 */
export default function AppRoutes() {
  return (
    <Routes>
      <Route element={<MainLayout />}>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />

        <Route element={<ProtectedRoute />}>
          <Route path="/" element={<EventList />} />
          <Route path="/events/:id" element={<EventDetail />} />
          <Route path="/notifications" element={<MyNotifications />} />

          <Route element={<RoleRoute roles={['attendee']} />}>
            <Route path="/tickets" element={<MyTickets />} />
          </Route>
          <Route element={<RoleRoute roles={['attendee', 'organizer', 'admin']} />}>
            <Route path="/tickets/:id" element={<TicketDetail />} />
          </Route>

          <Route element={<RoleRoute roles={['organizer', 'admin']} />}>
            <Route element={<DashboardLayout />}>
              <Route path="/organizer" element={<Dashboard />} />
              <Route path="/organizer/venues" element={<Venues />} />
              <Route path="/organizer/events/new" element={<EventForm />} />
              <Route path="/organizer/events/:id/edit" element={<EventForm />} />
              <Route path="/organizer/events/:id/attendees" element={<Attendees />} />
              <Route path="/organizer/events/:id/report" element={<Report />} />
              <Route path="/organizer/events/:id/announce" element={<Announce />} />
            </Route>
          </Route>

          <Route element={<RoleRoute roles={['admin']} />}>
            <Route element={<DashboardLayout />}>
              <Route path="/admin" element={<Stats />} />
              <Route path="/admin/users" element={<Users />} />
              <Route path="/admin/events" element={<AllEvents />} />
              <Route path="/admin/audit" element={<Audit />} />
            </Route>
          </Route>
        </Route>

        <Route path="/home" element={<Navigate to="/" replace />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
