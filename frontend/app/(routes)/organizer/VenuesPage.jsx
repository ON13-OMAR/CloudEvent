// List, add, edit and delete venues.
import { useState } from 'react';
import { deleteVenue, getVenue, listVenues } from '../../api/venuesApi';
import { ActionMessage, LoadMessage } from '../../components/Messages';
import Pagination from '../../components/Pagination';
import VenueForm from '../../components/VenueForm';
import useAction from '../../hooks/useAction';
import useFetch from '../../hooks/useFetch';
import useForm from '../../hooks/useForm';
import { removeEmpty } from '../../utils/helpers';

export default function VenuesPage() {
  const { values, handleChange } = useForm({ q: '', city: '' });
  const [filters, setFilters] = useState({ q: '', city: '', page: 1 });
  const request = useFetch(() => listVenues(removeEmpty(filters)), [filters]);
  const action = useAction();
  // The venue being edited, or null when adding a new one.
  const [editing, setEditing] = useState(null);

  function handleSearch(e) {
    e.preventDefault();
    setFilters({ ...values, page: 1 });
  }

  function handleEdit(id) {
    // Load the latest version before editing.
    action.run(
      async () => ({ ...(await getVenue(id)), message: 'Edit the venue in the form below' }),
      (response) => setEditing(response.data)
    );
  }

  function handleDelete(venue) {
    if (window.confirm(`Delete ${venue.name}?`)) {
      action.run(
        async () => {
          await deleteVenue(venue._id);
          return { message: 'Venue deleted' };
        },
        () => {
          setEditing(null);
          request.reload();
        }
      );
    }
  }

  return (
    <>
      <h1>Venues</h1>
      <form className="filters box" onSubmit={handleSearch}>
        <label>
          Search
          <input name="q" value={values.q} onChange={handleChange} />
        </label>
        <label>
          City
          <input name="city" value={values.city} onChange={handleChange} />
        </label>
        <button type="submit">Search</button>
      </form>

      <LoadMessage request={request} />
      <ActionMessage action={action} />
      {request.data?.length === 0 && <p>No venues found.</p>}
      {request.data?.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Address</th>
                <th>City</th>
                <th>Capacity</th>
                <th>On the map</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {request.data.map((venue) => (
                <tr key={venue._id}>
                  <td>{venue.name}</td>
                  <td>{venue.address}</td>
                  <td>{venue.city}</td>
                  <td>{venue.maxCapacity}</td>
                  <td>{venue.latitude === null ? 'No' : 'Yes'}</td>
                  <td className="button-row">
                    <button type="button" onClick={() => handleEdit(venue._id)}>
                      Edit
                    </button>
                    <button type="button" className="danger" onClick={() => handleDelete(venue)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination
        pagination={request.pagination}
        onChange={(page) => setFilters({ ...filters, page })}
      />

      {/* "key" gives each venue its own fresh form */}
      <VenueForm
        key={editing?._id || 'new'}
        venue={editing}
        onSaved={request.reload}
        onCancel={() => setEditing(null)}
      />
    </>
  );
}
