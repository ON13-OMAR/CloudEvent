// Create a venue, or edit the one passed in "venue".
import { useState } from 'react';
import { createVenue, updateVenue } from '../api/venuesApi';
import useAction from '../hooks/useAction';
import useForm from '../hooks/useForm';
import { ActionMessage } from './Messages';

export default function VenueForm({ venue, onSaved, onCancel }) {
  const { values, handleChange, resetForm } = useForm({
    name: venue?.name || '',
    address: venue?.address || '',
    city: venue?.city || '',
    maxCapacity: venue?.maxCapacity || '',
  });
  const action = useAction();
  // Shown when the address could not be found on the map.
  const [warning, setWarning] = useState('');

  function handleSubmit(e) {
    e.preventDefault();
    const data = { ...values, maxCapacity: Number(values.maxCapacity) };
    action.run(
      () => (venue ? updateVenue(venue._id, data) : createVenue(data)),
      (response) => {
        setWarning(response.data.warning || '');
        if (!venue) resetForm();
        onSaved();
      }
    );
  }

  return (
    <form onSubmit={handleSubmit} className="box">
      <h2>{venue ? `Edit ${venue.name}` : 'Add a venue'}</h2>
      <label>
        Name
        <input name="name" required value={values.name} onChange={handleChange} />
      </label>
      <label>
        Address
        <input name="address" required value={values.address} onChange={handleChange} />
      </label>
      <label>
        City
        <input name="city" required value={values.city} onChange={handleChange} />
      </label>
      <label>
        Maximum capacity
        <input
          type="number"
          name="maxCapacity"
          required
          min={1}
          value={values.maxCapacity}
          onChange={handleChange}
        />
      </label>
      <button type="submit" disabled={action.busy}>
        {venue ? 'Save changes' : 'Add venue'}
      </button>
      {venue && (
        <button type="button" className="secondary" onClick={onCancel}>
          Close
        </button>
      )}
      <ActionMessage action={action} />
      {warning && <p className="message warning">{warning}</p>}
    </form>
  );
}
