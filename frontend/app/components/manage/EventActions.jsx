// Publish, edit, upload a banner, cancel or delete an event.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { cancelEvent, deleteEvent, publishEvent, uploadBanner } from '../../api/eventsApi';
import useAction from '../../hooks/useAction';
import { ActionMessage } from '../Messages';

export default function EventActions({ event, onChange }) {
  const action = useAction();
  const navigate = useNavigate();
  const [reason, setReason] = useState('');
  const [file, setFile] = useState(null);

  // Draft and published events can still be changed.
  const open = event.status === 'draft' || event.status === 'published';

  function handleCancel(e) {
    e.preventDefault();
    if (window.confirm('Cancel this event? Everyone registered will be told.')) {
      action.run(() => cancelEvent(event._id, reason), onChange);
    }
  }

  function handleDelete() {
    if (window.confirm('Delete this event permanently?')) {
      action.run(
        () => deleteEvent(event._id),
        () => navigate('/organizer/events')
      );
    }
  }

  function handleUpload(e) {
    e.preventDefault();
    if (file) action.run(() => uploadBanner(event._id, file), onChange);
  }

  return (
    <section className="box">
      <h2>Actions</h2>
      <div className="button-row">
        {event.status === 'draft' && (
          <button
            type="button"
            disabled={action.busy}
            onClick={() => action.run(() => publishEvent(event._id), onChange)}
          >
            Publish
          </button>
        )}
        {open && <Link to={`/organizer/events/${event._id}/edit`}>Edit details</Link>}
        <Link to={`/events/${event._id}`}>View event page</Link>
        <button type="button" className="danger" disabled={action.busy} onClick={handleDelete}>
          Delete
        </button>
      </div>

      <form onSubmit={handleUpload}>
        <label>
          Banner image (jpeg, png or webp, at most 2 MB)
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => setFile(e.target.files[0] || null)}
          />
        </label>
        <button type="submit" disabled={action.busy || !file}>
          Upload banner
        </button>
      </form>

      {open && (
        <form onSubmit={handleCancel}>
          <label>
            Reason for cancelling (optional)
            <input maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button type="submit" className="danger" disabled={action.busy}>
            Cancel event
          </button>
        </form>
      )}

      <ActionMessage action={action} />
    </section>
  );
}
