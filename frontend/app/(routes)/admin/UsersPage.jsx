// Admin: search users, change roles, disable and enable accounts.
import { useState } from 'react';
import { changeUserRole, changeUserStatus, listUsers } from '../../api/usersApi';
import { ActionMessage, LoadMessage } from '../../components/Messages';
import Pagination from '../../components/Pagination';
import Select from '../../components/Select';
import useAction from '../../hooks/useAction';
import useAuth from '../../hooks/useAuth';
import useFetch from '../../hooks/useFetch';
import { removeEmpty } from '../../utils/helpers';
import { ROLES } from '../../utils/roles';

export default function UsersPage() {
  const { user: me } = useAuth();
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({ q: '', role: '', isActive: '', page: 1 });
  const request = useFetch(() => listUsers(removeEmpty(filters)), [filters]);
  const action = useAction();

  const setFilter = (name) => (e) =>
    setFilters({ ...filters, [name]: e.target.value, page: 1 });

  function handleSearch(e) {
    e.preventDefault();
    setFilters({ ...filters, q: search, page: 1 });
  }

  return (
    <>
      <h1>Users</h1>
      <form className="filters box" onSubmit={handleSearch}>
        <label>
          Name or email
          <input value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <Select
          label="Role"
          anyLabel="All"
          options={ROLES}
          value={filters.role}
          onChange={setFilter('role')}
        />
        <label>
          Account
          <select value={filters.isActive} onChange={setFilter('isActive')}>
            <option value="">All</option>
            <option value="true">Active</option>
            <option value="false">Disabled</option>
          </select>
        </label>
        <button type="submit">Search</button>
      </form>

      <LoadMessage request={request} />
      <ActionMessage action={action} />
      {request.data?.length === 0 && <p>No users found.</p>}
      {request.data?.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Account</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {request.data.map((user) => {
                // Admins cannot change their own role or disable themselves.
                const isMe = user._id === me.id;
                return (
                  <tr key={user._id}>
                    <td>{user.name}</td>
                    <td>{user.email}</td>
                    <td>
                      <select
                        aria-label={`Role of ${user.name}`}
                        value={user.role}
                        disabled={isMe || action.busy}
                        onChange={(e) =>
                          action.run(
                            () => changeUserRole(user._id, e.target.value),
                            request.reload
                          )
                        }
                      >
                        {ROLES.map((role) => (
                          <option key={role}>{role}</option>
                        ))}
                      </select>
                    </td>
                    <td>{user.isActive ? 'Active' : 'Disabled'}</td>
                    <td>
                      {isMe ? (
                        'This is you'
                      ) : (
                        <button
                          type="button"
                          className={user.isActive ? 'danger' : ''}
                          disabled={action.busy}
                          onClick={() =>
                            action.run(
                              () => changeUserStatus(user._id, !user.isActive),
                              request.reload
                            )
                          }
                        >
                          {user.isActive ? 'Disable' : 'Enable'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pagination
        pagination={request.pagination}
        onChange={(page) => setFilters({ ...filters, page })}
      />
    </>
  );
}
