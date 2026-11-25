import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { eventsApi, uploadBanner, venuesApi } from '../../api/services.js';
import { useFetch } from '../../hooks/useFetch.js';
import { CATEGORIES, cap, formatRange, fromLocalInput, toLocalInput } from '../../utils/format.js';
import Spinner from '../../components/Spinner.jsx';
import ErrorState from '../../components/ErrorState.jsx';
import PageHeader from '../../components/PageHeader.jsx';
import { useToast } from '../../components/Toast.jsx';

const EMPTY = {
  title: '',
  description: '',
  category: 'meetup',
  venueId: '',
  startAt: '',
  endAt: '',
  capacity: 20,
};
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_BYTES = 2 * 1024 * 1024;

/** Explains a VENUE_CLASH conflict with the event that holds the slot. */
function ClashNotice({ error }) {
  if (error?.code !== 'VENUE_CLASH' || !error.details) return null;
  const d = error.details;
  return (
    <div className="alert warn" role="alert">
      <strong>The venue is already booked.</strong> “{d.title}” runs{' '}
      {formatRange(d.startAt, d.endAt)}. Pick another time or venue.
    </div>
  );
}

function BannerUpload({ event, onDone }) {
  const toast = useToast();
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const choose = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (!TYPES.includes(file.type))
      return setError(new Error('Banner must be a JPEG, PNG or WebP image.'));
    if (file.size > MAX_BYTES) return setError(new Error('Banner must be 2 MB or smaller.'));
    setBusy(true);
    try {
      await uploadBanner(event.id, file);
      toast.ok('Banner uploaded');
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="card">
      <h3>Banner image</h3>
      {event.bannerUrl && <img className="hero" src={event.bannerUrl} alt="Current banner" />}
      <ErrorState error={error} />
      <div className="field">
        <label htmlFor="banner">Upload a banner (JPEG, PNG or WebP, up to 2 MB)</label>
        <input
          id="banner"
          ref={input}
          type="file"
          accept={TYPES.join(',')}
          onChange={choose}
          disabled={busy}
        />
        <span className="hint">
          The file goes straight to private storage through a short-lived signed URL.
        </span>
      </div>
      {busy && <Spinner label="Uploading" />}
    </div>
  );
}

/** Create or edit an event. Server-side rules (clash, capacity, times) are shown verbatim. */
export default function EventForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const toast = useToast();
  const venues = useFetch(() => venuesApi.list({ pageSize: 50 }), []);
  const existing = useFetch(() => (editing ? eventsApi.get(id) : Promise.resolve(null)), [id]);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ev = existing.data;
    if (ev) {
      setForm({
        title: ev.title,
        description: ev.description || '',
        category: ev.category,
        venueId: ev.venueId,
        startAt: toLocalInput(ev.startAt),
        endAt: toLocalInput(ev.endAt),
        capacity: ev.capacity,
      });
    }
  }, [existing.data]);

  if (venues.loading || existing.loading) return <Spinner />;
  if (venues.error || existing.error) return <ErrorState error={venues.error || existing.error} />;

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const locked = existing.data && ['cancelled', 'completed'].includes(existing.data.status);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = {
      title: form.title.trim(),
      description: form.description.trim(),
      category: form.category,
      venueId: form.venueId,
      startAt: fromLocalInput(form.startAt),
      endAt: fromLocalInput(form.endAt),
      capacity: Number(form.capacity),
    };
    try {
      if (editing) {
        await eventsApi.update(id, body);
        toast.ok('Event saved');
        existing.reload();
      } else {
        const created = await eventsApi.create(body);
        toast.ok('Draft created. Publish it when you are ready.');
        navigate(`/organizer/events/${created.id}/edit`, { replace: true });
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const venueList = venues.data.items;
  const selected = venueList.find((v) => v.id === form.venueId);

  return (
    <>
      <PageHeader
        title={editing ? 'Edit event' : 'New event'}
        subtitle={existing.data ? `Status: ${existing.data.status}` : 'Saved as a draft first.'}
      >
        <Link className="btn secondary" to="/organizer">
          ← My events
        </Link>
      </PageHeader>
      {locked && (
        <div className="alert info">
          This event is {existing.data.status} and can no longer be edited.
        </div>
      )}
      {venueList.length === 0 && (
        <div className="alert warn">
          You need a venue first. <Link to="/organizer/venues">Add a venue</Link>.
        </div>
      )}
      <div className="split">
        <form className="card" onSubmit={submit} noValidate>
          <ClashNotice error={error} />
          {error?.code !== 'VENUE_CLASH' && <ErrorState error={error} />}
          <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0 }}>
            <div className="field">
              <label htmlFor="title">Title</label>
              <input
                id="title"
                required
                minLength={3}
                maxLength={120}
                value={form.title}
                onChange={set('title')}
              />
            </div>
            <div className="field">
              <label htmlFor="description">Description</label>
              <textarea
                id="description"
                maxLength={2000}
                value={form.description}
                onChange={set('description')}
              />
              <span className="hint">Plain text; HTML characters are not accepted.</span>
            </div>
            <div className="filters" style={{ marginBottom: 16 }}>
              <div className="field">
                <label htmlFor="category">Category</label>
                <select id="category" value={form.category} onChange={set('category')}>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {cap(c)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="venue">Venue</label>
                <select id="venue" required value={form.venueId} onChange={set('venueId')}>
                  <option value="">Choose a venue…</option>
                  {venueList.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} — {v.city} (max {v.maxCapacity})
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="filters" style={{ marginBottom: 16 }}>
              <div className="field">
                <label htmlFor="start">Starts</label>
                <input
                  id="start"
                  type="datetime-local"
                  required
                  value={form.startAt}
                  onChange={set('startAt')}
                />
              </div>
              <div className="field">
                <label htmlFor="end">Ends</label>
                <input
                  id="end"
                  type="datetime-local"
                  required
                  value={form.endAt}
                  onChange={set('endAt')}
                />
                <span className="hint">At most 12 hours long.</span>
              </div>
              <div className="field">
                <label htmlFor="capacity">Capacity</label>
                <input
                  id="capacity"
                  type="number"
                  min={1}
                  max={selected?.maxCapacity || 100000}
                  required
                  value={form.capacity}
                  onChange={set('capacity')}
                />
                {selected && <span className="hint">Venue maximum: {selected.maxCapacity}</span>}
              </div>
            </div>
            <button
              className="btn"
              disabled={busy || !form.title || !form.venueId || !form.startAt || !form.endAt}
            >
              {busy ? 'Saving…' : editing ? 'Save changes' : 'Create draft'}
            </button>
          </fieldset>
        </form>

        {editing && existing.data && (
          <BannerUpload event={existing.data} onDone={existing.reload} />
        )}
      </div>
    </>
  );
}
