import { useState } from 'react';
import { adminApi } from '../../api/services.js';
import { useAuth } from '../../auth/useAuth.js';
import { useDebounced, useFetch } from '../../hooks/useFetch.js';
import { cap } from '../../utils/format.js';
import StatusBadge from '../../components/StatusBadge.jsx';
import Pagination from '../../components/Pagination.jsx';
import Modal from '../../components/Modal.jsx';
import Spinner from '../../components/Spinner.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import ErrorState from '../../components/ErrorState.jsx';
import PageHeader from '../../components/PageHeader.jsx';
import { useToast } from '../../components/Toast.jsx';

const ROLES = ['attendee', 'organizer', 'admin'];

/** User directory: change roles and enable/disable accounts (admins cannot change themselves). */
export default function Users() {
  const { user: me } = useAuth();
  const toast = useToast();
  const [filters, setFilters] = useState({ q: '', role: '', status: '', page: 1 });
  const debounced = useDebounced(filters, 300);
  const { data, loading, error, reload } = useFetch(
    () => adminApi.users({ ...debounced, pageSize: 10 }),
    [JSON.stringify(debounced)],
  );
  const [pending, setPending] = useState(null); // { user, kind, value }
  const [actionError, setActionError] = useState(null);

  const confirm = async () => {
    const { user, kind, value } = pending;
    setActionError(null);
    try {
      if (kind === 'role') await adminApi.setRole(user.id, value);
      else await adminApi.setStatus(user.id, value);
      toast.ok(`${user.name}: ${kind} is now ${value}`);
      reload();
    } catch (err) {
      setActionError(err);
    } finally {
      setPending(null);
    }
  };

  const set = (k) => (e) => setFilters({ ...filters, [k]: e.target.value, page: 1 });

  return (
    <>
      <PageHeader
        title="Users & roles"
        subtitle="Role changes sign the user out so the new role applies at the next login."
      />
      <div className="card filters" role="search" style={{ marginBottom: 16 }}>
        <div className="field">
          <label htmlFor="uq">Search</label>
          <input
            id="uq"
            type="search"
            placeholder="Name or e-mail"
            value={filters.q}
            onChange={set('q')}
            maxLength={100}
          />
        </div>
        <div className="field">
          <label htmlFor="urole">Role</label>
          <select id="urole" value={filters.role} onChange={set('role')}>
            <option value="">Any role</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {cap(r)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ustatus">Status</label>
          <select id="ustatus" value={filters.status} onChange={set('status')}>
            <option value="">Any status</option>
            <option value="active">Active</option>
            <option value="disabled">Disabled</option>
          </select>
        </div>
      </div>

      <ErrorState error={actionError} />
      {loading && <Spinner />}
      <ErrorState error={error} onRetry={reload} />
      {data && data.items.length === 0 && <EmptyState icon="🧑" title="No users match" />}
      {data && data.items.length > 0 && (
        <div className="card flush">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.items.map((u) => {
                  const self = u.id === me.id;
                  return (
                    <tr key={u.id}>
                      <td>
                        <strong>{u.name}</strong>{' '}
                        {self && <span className="badge neutral">you</span>}
                        <div className="small muted">{u.email}</div>
                      </td>
                      <td>
                        <label className="sr-only" htmlFor={`role-${u.id}`}>
                          Role of {u.name}
                        </label>
                        <select
                          id={`role-${u.id}`}
                          value={u.role}
                          disabled={self}
                          onChange={(e) =>
                            setPending({ user: u, kind: 'role', value: e.target.value })
                          }
                          style={{ width: 140 }}
                        >
                          {ROLES.map((r) => (
                            <option key={r} value={r}>
                              {cap(r)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <StatusBadge status={u.status} />
                      </td>
                      <td className="actions">
                        <button
                          className={`btn small ${u.status === 'active' ? 'danger' : 'secondary'}`}
                          disabled={self}
                          onClick={() =>
                            setPending({
                              user: u,
                              kind: 'status',
                              value: u.status === 'active' ? 'disabled' : 'active',
                            })
                          }
                        >
                          {u.status === 'active' ? 'Disable' : 'Enable'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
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
          onChange={(page) => setFilters({ ...filters, page })}
        />
      )}

      {pending && (
        <Modal
          title={`Set ${pending.kind} of ${pending.user.name} to “${pending.value}”?`}
          onClose={() => setPending(null)}
          actions={
            <>
              <button className="btn secondary" onClick={() => setPending(null)}>
                Back
              </button>
              <button
                className={`btn ${pending.value === 'disabled' ? 'danger' : ''}`}
                onClick={confirm}
              >
                Confirm
              </button>
            </>
          }
        >
          <p>
            {pending.kind === 'role'
              ? 'The change is applied in Cognito (groups) and all their sessions are ended.'
              : pending.value === 'disabled'
                ? 'They will be signed out and cannot log in until re-enabled.'
                : 'They will be able to sign in again.'}
          </p>
        </Modal>
      )}
    </>
  );
}
