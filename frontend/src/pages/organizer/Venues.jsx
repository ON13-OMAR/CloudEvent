import { useState } from 'react';
import { venuesApi } from '../../api/services.js';
import { useAuth } from '../../auth/useAuth.js';
import { useFetch } from '../../hooks/useFetch.js';
import Pagination from '../../components/Pagination.jsx';
import Modal from '../../components/Modal.jsx';
import Map from '../../components/Map.jsx';
import Spinner from '../../components/Spinner.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import ErrorState from '../../components/ErrorState.jsx';
import PageHeader from '../../components/PageHeader.jsx';
import { useToast } from '../../components/Toast.jsx';

const EMPTY = { name: '', address: '', maxCapacity: 100, isOutdoor: false };

/** Venue directory. The address is geocoded by the server (OpenStreetMap Nominatim). */
export default function Venues() {
  const { user } = useAuth();
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const { data, loading, error, reload } = useFetch(
    () => venuesApi.list({ page, pageSize: 8, q }),
    [page, q],
  );
  const [form, setForm] = useState(EMPTY);
  const [editingId, setEditingId] = useState(null);
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [toDelete, setToDelete] = useState(null);
  const [preview, setPreview] = useState(null);

  const canEdit = (v) => user.role === 'admin' || v.createdBy === user.sub;
  const reset = () => {
    setForm(EMPTY);
    setEditingId(null);
    setFormError(null);
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const body = {
      name: form.name.trim(),
      address: form.address.trim(),
      maxCapacity: Number(form.maxCapacity),
      isOutdoor: form.isOutdoor,
    };
    try {
      const saved = editingId
        ? await venuesApi.update(editingId, body)
        : await venuesApi.create(body);
      toast.ok(editingId ? 'Venue updated' : `Venue added in ${saved.city}`);
      reset();
      setPreview(saved);
      reload();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    try {
      await venuesApi.remove(toDelete.id);
      toast.ok('Venue deleted');
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setToDelete(null);
    }
  };

  return (
    <>
      <PageHeader title="Venues" subtitle="Where your events take place." />
      <div className="split">
        <div className="stack">
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="vq" className="sr-only">
              Search venues
            </label>
            <input
              id="vq"
              type="search"
              placeholder="Search venues by name or address"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
            />
          </div>
          {loading && <Spinner />}
          <ErrorState error={error} onRetry={reload} />
          {data && data.items.length === 0 && (
            <EmptyState icon="🏛️" title="No venues found">
              Add the first one with the form.
            </EmptyState>
          )}
          {data && data.items.length > 0 && (
            <div className="card flush">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Venue</th>
                      <th>Capacity</th>
                      <th>Type</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((v) => (
                      <tr key={v.id}>
                        <td>
                          <strong>{v.name}</strong>
                          <div className="small muted">
                            {v.address} · {v.city}
                          </div>
                        </td>
                        <td>{v.maxCapacity}</td>
                        <td>{v.isOutdoor ? 'Outdoor' : 'Indoor'}</td>
                        <td className="actions">
                          <button className="btn small secondary" onClick={() => setPreview(v)}>
                            Map
                          </button>
                          {canEdit(v) && (
                            <>
                              <button
                                className="btn small secondary"
                                onClick={() => {
                                  setEditingId(v.id);
                                  setForm({
                                    name: v.name,
                                    address: v.address,
                                    maxCapacity: v.maxCapacity,
                                    isOutdoor: v.isOutdoor,
                                  });
                                  window.scrollTo({ top: 0, behavior: 'smooth' });
                                }}
                              >
                                Edit
                              </button>
                              <button className="btn small danger" onClick={() => setToDelete(v)}>
                                Delete
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {data && (
            <Pagination
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              onChange={setPage}
            />
          )}
        </div>

        <aside className="stack">
          <form className="card" onSubmit={submit} noValidate>
            <h3>{editingId ? 'Edit venue' : 'Add a venue'}</h3>
            <ErrorState error={formError} />
            <div className="field">
              <label htmlFor="vname">Name</label>
              <input
                id="vname"
                required
                minLength={2}
                maxLength={120}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="vaddr">Address</label>
              <input
                id="vaddr"
                required
                minLength={5}
                maxLength={300}
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
              />
              <span className="hint">
                Looked up on OpenStreetMap; the city and map position are filled in for you.
              </span>
            </div>
            <div className="field">
              <label htmlFor="vcap">Maximum capacity</label>
              <input
                id="vcap"
                type="number"
                min={1}
                max={100000}
                required
                value={form.maxCapacity}
                onChange={(e) => setForm({ ...form, maxCapacity: e.target.value })}
              />
            </div>
            <label className="check" style={{ marginBottom: 16 }}>
              <input
                type="checkbox"
                checked={form.isOutdoor}
                onChange={(e) => setForm({ ...form, isOutdoor: e.target.checked })}
              />
              Outdoor venue (rain warnings apply)
            </label>
            <div className="row">
              <button
                className="btn"
                disabled={busy || form.name.trim().length < 2 || form.address.trim().length < 5}
              >
                {busy ? 'Locating…' : editingId ? 'Save venue' : 'Add venue'}
              </button>
              {editingId && (
                <button type="button" className="btn secondary" onClick={reset}>
                  Cancel
                </button>
              )}
            </div>
          </form>
          {preview && (
            <div className="card">
              <h3>{preview.name}</h3>
              <p className="small muted">
                {preview.address} · {preview.city}
              </p>
              <Map lat={preview.location.lat} lng={preview.location.lng} label={preview.name} />
            </div>
          )}
        </aside>
      </div>

      {toDelete && (
        <Modal
          title={`Delete ${toDelete.name}?`}
          onClose={() => setToDelete(null)}
          actions={
            <>
              <button className="btn secondary" onClick={() => setToDelete(null)}>
                Back
              </button>
              <button className="btn danger" onClick={remove}>
                Delete venue
              </button>
            </>
          }
        >
          <p>Venues that still have events cannot be deleted.</p>
        </Modal>
      )}
    </>
  );
}
