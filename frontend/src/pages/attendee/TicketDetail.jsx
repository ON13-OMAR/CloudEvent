import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { registrationsApi } from '../../api/services.js';
import { useFetch } from '../../hooks/useFetch.js';
import { formatDateTime, formatRange } from '../../utils/format.js';
import StatusBadge from '../../components/StatusBadge.jsx';
import QrCode from '../../components/QrCode.jsx';
import Modal from '../../components/Modal.jsx';
import Spinner from '../../components/Spinner.jsx';
import ErrorState from '../../components/ErrorState.jsx';
import { useToast } from '../../components/Toast.jsx';
import { useAuth } from '../../auth/useAuth.js';

function FeedbackForm({ reg }) {
  const toast = useToast();
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await registrationsApi.leaveFeedback(reg.eventId, { rating: Number(rating), comment });
      toast.ok('Thanks for your feedback!');
      setDone(true);
    } catch (err) {
      if (err.code === 'FEEDBACK_EXISTS') setDone(true);
      else setError(err);
    }
  };

  if (done) return <div className="alert ok">Your feedback has been recorded.</div>;
  return (
    <form onSubmit={submit}>
      <h3>How was the event?</h3>
      <ErrorState error={error} />
      <div className="field">
        <label htmlFor="rating">Rating</label>
        <select id="rating" value={rating} onChange={(e) => setRating(e.target.value)}>
          {[5, 4, 3, 2, 1].map((n) => (
            <option key={n} value={n}>
              {'★'.repeat(n)}
              {'☆'.repeat(5 - n)} ({n})
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="comment">Comment (optional)</label>
        <textarea
          id="comment"
          maxLength={500}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
        <span className="hint">{comment.length}/500 · text only, no HTML</span>
      </div>
      <button className="btn">Send feedback</button>
    </form>
  );
}

export default function TicketDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const { data: reg, loading, error, reload } = useFetch(() => registrationsApi.get(id), [id]);
  const [confirm, setConfirm] = useState(false);
  const [actionError, setActionError] = useState(null);

  if (loading) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const started = new Date(reg.eventStartAt) <= new Date();
  const ended = new Date(reg.eventEndAt) < new Date();
  const mine = !reg.userId || reg.userId === user.sub;
  const canCancel =
    (mine || user.role === 'admin') && ['confirmed', 'waitlisted'].includes(reg.status) && !started;

  const cancel = async () => {
    try {
      await registrationsApi.cancel(reg.id);
      toast.ok('Registration cancelled');
      navigate('/tickets');
    } catch (err) {
      setConfirm(false);
      setActionError(err);
    }
  };

  return (
    <>
      <p className="small">
        <Link to="/tickets">← My tickets</Link>
      </p>
      <div className="card" style={{ maxWidth: 640 }}>
        <div className="row spread">
          <h1 style={{ margin: 0 }}>{reg.eventTitle}</h1>
          <StatusBadge status={reg.status} />
        </div>
        <p className="muted">{formatRange(reg.eventStartAt, reg.eventEndAt)}</p>
        <ErrorState error={actionError} />

        {reg.ticketCode && (
          <div className="stack" style={{ textAlign: 'center', margin: '24px 0' }}>
            <div className="ticket-code" aria-label="Ticket code">
              {reg.ticketCode}
            </div>
            <div>
              <QrCode value={reg.ticketCode} size={200} />
            </div>
            <p className="small muted">
              Show this at the entrance. It is valid from 2 hours before the start.
            </p>
          </div>
        )}
        {reg.status === 'waitlisted' && (
          <div className="alert warn">
            You are <strong>#{reg.waitlistPosition}</strong> on the waiting list. We will e-mail you
            and issue a ticket automatically if a seat frees up.
          </div>
        )}
        {reg.status === 'cancelled' && (
          <div className="alert info">Cancelled on {formatDateTime(reg.cancelledAt)}.</div>
        )}
        {reg.checkedInAt && (
          <div className="alert ok">Checked in on {formatDateTime(reg.checkedInAt)}.</div>
        )}

        <div className="row">
          <Link className="btn secondary" to={`/events/${reg.eventId}`}>
            View event
          </Link>
          {canCancel && (
            <button className="btn danger" onClick={() => setConfirm(true)}>
              Cancel registration
            </button>
          )}
        </div>

        {reg.status === 'checked_in' && ended && mine && (
          <div style={{ marginTop: 24 }}>
            <FeedbackForm reg={reg} />
          </div>
        )}
      </div>

      {confirm && (
        <Modal
          title="Cancel this registration?"
          onClose={() => setConfirm(false)}
          actions={
            <>
              <button className="btn secondary" onClick={() => setConfirm(false)}>
                Keep it
              </button>
              <button className="btn danger" onClick={cancel}>
                Yes, cancel
              </button>
            </>
          }
        >
          <p>Your seat goes to the next person on the waiting list.</p>
        </Modal>
      )}
    </>
  );
}
