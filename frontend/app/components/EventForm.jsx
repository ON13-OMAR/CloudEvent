// The form used both to create and to edit an event.
import { Link } from 'react-router-dom';
import { listVenues } from '../api/venuesApi';
import useFetch from '../hooks/useFetch';
import useForm from '../hooks/useForm';
import { CATEGORIES } from '../utils/constants';
import { ActionMessage, LoadMessage } from './Messages';
import Select from './Select';

const EMPTY = {
  title: '',
  description: '',
  category: 'academic',
  date: '',
  startTime: '',
  endTime: '',
  venueId: '',
  capacity: '',
};

export default function EventForm({ initial = EMPTY, submitLabel, action, onSubmit }) {
  const { values, handleChange } = useForm(initial);
  const venues = useFetch(() => listVenues({ limit: 100 }), []);

  function handleSubmit(e) {
    e.preventDefault();
    onSubmit({ ...values, capacity: Number(values.capacity) });
  }

  return (
    <form onSubmit={handleSubmit} className="box">
      <label>
        Title
        <input
          name="title"
          required
          minLength={3}
          maxLength={120}
          value={values.title}
          onChange={handleChange}
        />
      </label>
      <label>
        Description
        <textarea
          name="description"
          maxLength={2000}
          rows={4}
          value={values.description}
          onChange={handleChange}
        />
      </label>
      <Select
        label="Category"
        name="category"
        options={CATEGORIES}
        value={values.category}
        onChange={handleChange}
      />

      <label>
        Venue
        <select name="venueId" required value={values.venueId} onChange={handleChange}>
          <option value="">Choose a venue</option>
          {venues.data?.map((venue) => (
            <option key={venue._id} value={venue._id}>
              {venue.name}, {venue.city} (up to {venue.maxCapacity} people)
            </option>
          ))}
        </select>
      </label>
      <LoadMessage request={venues} />
      <p>
        Venue missing? <Link to="/organizer/venues">Add it first</Link>.
      </p>

      <label>
        Date
        <input type="date" name="date" required value={values.date} onChange={handleChange} />
      </label>
      <label>
        Start time
        <input
          type="time"
          name="startTime"
          required
          value={values.startTime}
          onChange={handleChange}
        />
      </label>
      <label>
        End time
        <input
          type="time"
          name="endTime"
          required
          value={values.endTime}
          onChange={handleChange}
        />
      </label>
      <label>
        Capacity
        <input
          type="number"
          name="capacity"
          required
          min={1}
          value={values.capacity}
          onChange={handleChange}
        />
      </label>

      <button type="submit" disabled={action.busy}>
        {submitLabel}
      </button>
      <ActionMessage action={action} />
    </form>
  );
}
