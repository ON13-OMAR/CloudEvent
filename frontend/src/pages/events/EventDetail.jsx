import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { eventsApi, registrationsApi } from '../../api/services.js';
import { useAuth } from '../../auth/useAuth.js';
import { useFetch } from '../../hooks/useFetch.js';
import { formatRange } from '../../utils/format.js';
import StatusBadge from '../../components/StatusBadge.jsx';
import SeatMeter from '../../components/SeatMeter.jsx';
import Map from '../../components/Map.jsx';
import WeatherBadge from '../../components/WeatherBadge.jsx';
import Modal from '../../components/Modal.jsx';
import Spinner from '../../components/Spinner.jsx';
import ErrorState from '../../components/ErrorState.jsx';
import { useToast } from '../../components/Toast.jsx';

export default function EventDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const event = useFetch(() => eventsApi.get(id), [id]);
  const mine = useFetch(
    () =>
      user.role === 'attendee' ? registrationsApi.mine({ pageSize: 50 }) : Promise.resolve(null),
    [id, user.role],
  );
  const [busy, setBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [actionError, setActionError] = useState(null);

  if (event.loading) return <Spinner />;
  if (event.error) return <ErrorState error={event.error} onRetry={event.reload} />;
  const ev = event.data;
  const myReg = mine.data?.items.find((r) => r.eventId === ev.id && r.status !== 'cancelled');
  const started = new Date(ev.startAt) <= new Date();
  const canManage = user.role === 'admin' || ev.organizerId === user.sub;
  const open = ev.status === 'published' && !started;

  const refresh = () => {
    event.reload();
    mine.reload();
  };

  const register = async () => {
    setBusy(true);
    setActionError(null);
    try {
      const reg = await registrationsApi.register(ev.id);
      toast.ok(
        reg.outcome === 'confirmed'
          ? `You're in! Ticket ${reg.ticketCode}`
          : `Event is full - you are #${reg.waitlistPosition} on the waiting list`,
      );
      refresh();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    try {
      await registrationsApi.cancel(myReg.id);
      toast.ok('Registration cancelled');
      setConfirmCancel(false);
      refresh();
    } catch (err) {
      setConfirmCancel(false);
      setActionError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p className="small">
        <Link to="/">← All events</Link>
      </p>
      <div className="row spread" style={{ marginBottom: 16 }}>
        <h1 style={{ margin: 0 }}>{ev.title}</h1>
        <StatusBadge status={ev.status} />
      </div>

      <div className="split">
        <div className="stack">
          {ev.bannerUrl ? (
            <img className="hero" src={ev.bannerUrl} alt={`Banner of ${ev.title}`} />
          ) : (
            <div className={`hero-placeholder event-cover cat-${ev.category}`}>{ev.category}</div>
          )}
          <div className="card">
            <h2>About this event</h2>
            <p style={{ whiteSpace: 'pre-wrap' }}>{ev.description || 'No description provided.'}</p>
            <dl className="kv">
              <dt>When</dt>
              <dd>{formatRange(ev.startAt, ev.endAt)}</dd>
              <dt>Category</dt>
              <dd style={{ textTransform: 'capitalize' }}>{ev.category}</dd>
              <dt>Where</dt>
              <dd>
                {ev.venue ? (
                  <>
                    {ev.venue.name}
                    <div className="small muted">{ev.venue.address}</div>
                  </>
                ) : (
                  'To be announced'
                )}
              </dd>
            </dl>
            {ev.venue && (
              <Map lat={ev.venue.location.lat} lng={ev.venue.location.lng} label={ev.venue.name} />
            )}
          </div>
        </div>

        <aside className="stack">
          <div className="card">
            <h3>Availability</h3>
            <SeatMeter capacity={ev.capacity} seatsTaken={ev.seatsTaken} />
            <ErrorState error={actionError} />

            {user.role === 'attendee' && (
              <div style={{ marginTop: 16 }}>
                {mine.loading && <Spinner />}
                {myReg && (
                  <div className={`alert ${myReg.status === 'waitlisted' ? 'warn' : 'ok'}`}>
                    {myReg.status === 'waitlisted' ? (
                      <>You are #{myReg.waitlistPosition} on the waiting list.</>
                    ) : (
                      <>
                        You are registered{myReg.status === 'checked_in' ? ' and checked in' : ''}.
                        <div>
                          <Link to={`/tickets/${myReg.id}`}>View your ticket →</Link>
                        </div>
                      </>
                    )}
                  </div>
                )}
                {!myReg && !mine.loading && (
                  <button className="btn accent block" onClick={register} disabled={busy || !open}>
                    {!open
                      ? 'Registration closed'
                      : ev.seatsLeft > 0
                        ? 'Register'
                        : 'Join the waiting list'}
                  </button>
                )}
                {myReg && myReg.status !== 'checked_in' && !started && (
                  <button
                    className="btn secondary block"
                    onClick={() => setConfirmCancel(true)}
                    disabled={busy}
                  >
                    Cancel registration
                  </button>
                )}
              </div>
            )}

            {canManage && (
              <div className="stack" style={{ marginTop: 16 }}>
                <Link className="btn block" to={`/organizer/events/${ev.id}/edit`}>
                  Edit event
                </Link>
                <Link className="btn secondary block" to={`/organizer/events/${ev.id}/attendees`}>
                  Attendees &amp; check-in
                </Link>
                <Link className="btn secondary block" to={`/organizer/events/${ev.id}/report`}>
                  Report
                </Link>
              </div>
            )}
          </div>

          <div className="card">
            <h3>Weather</h3>
            <WeatherBadge eventId={ev.id} />
          </div>
        </aside>
      </div>

      {confirmCancel && (
        <Modal
          title="Cancel your registration?"
          onClose={() => setConfirmCancel(false)}
          actions={
            <>
              <button className="btn secondary" onClick={() => setConfirmCancel(false)}>
                Keep it
              </button>
              <button className="btn danger" onClick={cancel} disabled={busy}>
                Yes, cancel
              </button>
            </>
          }
        >
          <p>
            Your seat is released and the next person on the waiting list is promoted automatically.
          </p>
        </Modal>
      )}
    </>
  );
}
