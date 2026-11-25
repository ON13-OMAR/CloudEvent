import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { eventsApi, notificationsApi } from '../../api/services.js';
import { useFetch } from '../../hooks/useFetch.js';
import ErrorState from '../../components/ErrorState.jsx';
import PageHeader from '../../components/PageHeader.jsx';
import { useToast } from '../../components/Toast.jsx';

/** Send an e-mail announcement to everyone registered (max 3 per event per 24 h). */
export default function Announce() {
  const { id } = useParams();
  const toast = useToast();
  const event = useFetch(() => eventsApi.get(id), [id]);
  const [form, setForm] = useState({ subject: '', body: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSent(null);
    try {
      const res = await notificationsApi.announce(id, {
        subject: form.subject.trim(),
        body: form.body.trim(),
      });
      setSent(res);
      toast.ok(`Queued for ${res.recipients} attendee${res.recipients === 1 ? '' : 's'}`);
      setForm({ subject: '', body: '' });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Announcement" subtitle={event.data?.title}>
        <Link className="btn secondary" to="/organizer">
          ← My events
        </Link>
      </PageHeader>
      <form className="card" style={{ maxWidth: 680 }} onSubmit={submit} noValidate>
        {sent && (
          <div className="alert ok">
            Accepted: delivery to {sent.recipients} attendee(s) is happening in the background.
            Track it on their notification page.
          </div>
        )}
        <ErrorState error={error} />
        {error?.status === 429 && (
          <div className="alert warn">
            You can send at most 3 announcements per event every 24 hours.
          </div>
        )}
        <div className="field">
          <label htmlFor="subject">Subject</label>
          <input
            id="subject"
            required
            minLength={3}
            maxLength={120}
            value={form.subject}
            onChange={(e) => setForm({ ...form, subject: e.target.value })}
          />
          <span className="hint">{form.subject.length}/120</span>
        </div>
        <div className="field">
          <label htmlFor="body">Message</label>
          <textarea
            id="body"
            required
            maxLength={2000}
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
          />
          <span className="hint">{form.body.length}/2000 · plain text only</span>
        </div>
        <button
          className="btn"
          disabled={busy || form.subject.trim().length < 3 || !form.body.trim()}
        >
          {busy ? 'Sending…' : 'Send announcement'}
        </button>
      </form>
    </>
  );
}
