// Every page address in one place: which URL shows which page, and who may open it.
import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from '../layout';
import ProtectedRoute from '../components/ProtectedRoute';
import { ADMINS, ATTENDEES_ONLY, MANAGERS } from '../utils/roles';

import LoginPage from './auth/LoginPage';
import SignupPage from './auth/SignupPage';
import AccountPage from './auth/AccountPage';
import EventsPage from './events/EventsPage';
import EventDetailsPage from './events/EventDetailsPage';
import MyRegistrationsPage from './my-registrations/MyRegistrationsPage';
import MyEventsPage from './organizer/MyEventsPage';
import CreateEventPage from './organizer/CreateEventPage';
import EditEventPage from './organizer/EditEventPage';
import ManageEventPage from './organizer/ManageEventPage';
import VenuesPage from './organizer/VenuesPage';
import TicketPage from './organizer/TicketPage';
import UsersPage from './admin/UsersPage';
import StatsPage from './admin/StatsPage';
import NotFoundPage from './NotFoundPage';

export default function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        {/* Anyone */}
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />

        {/* Any logged-in user */}
        <Route element={<ProtectedRoute />}>
          <Route path="/" element={<Navigate to="/events" replace />} />
          <Route path="/events" element={<EventsPage />} />
          <Route path="/events/:eventId" element={<EventDetailsPage />} />
          <Route path="/account" element={<AccountPage />} />
        </Route>

        <Route element={<ProtectedRoute roles={ATTENDEES_ONLY} />}>
          <Route path="/my-registrations" element={<MyRegistrationsPage />} />
        </Route>

        {/* Organizers and admins */}
        <Route element={<ProtectedRoute roles={MANAGERS} />}>
          <Route path="/organizer/events" element={<MyEventsPage />} />
          <Route path="/organizer/events/new" element={<CreateEventPage />} />
          <Route path="/organizer/events/:eventId" element={<ManageEventPage />} />
          <Route path="/organizer/events/:eventId/edit" element={<EditEventPage />} />
          <Route path="/organizer/venues" element={<VenuesPage />} />
          <Route path="/organizer/tickets" element={<TicketPage />} />
        </Route>

        {/* Admins */}
        <Route element={<ProtectedRoute roles={ADMINS} />}>
          <Route path="/admin/users" element={<UsersPage />} />
          <Route path="/admin/stats" element={<StatsPage />} />
        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
