// Search the published events.
import { useState } from 'react';
import { listEvents } from '../../api/eventsApi';
import EventTable from '../../components/EventTable';
import { LoadMessage } from '../../components/Messages';
import Pagination from '../../components/Pagination';
import Select from '../../components/Select';
import useFetch from '../../hooks/useFetch';
import useForm from '../../hooks/useForm';
import { CATEGORIES } from '../../utils/constants';
import { removeEmpty } from '../../utils/helpers';

const NO_FILTERS = { q: '', category: '', city: '', dateFrom: '', dateTo: '', sort: 'date' };

export default function EventsPage() {
  // "values" is what is typed; "filters" is what was last searched for.
  const { values, handleChange, resetForm } = useForm(NO_FILTERS);
  const [filters, setFilters] = useState(NO_FILTERS);
  const [page, setPage] = useState(1);
  const request = useFetch(
    () => listEvents(removeEmpty({ ...filters, page })),
    [filters, page]
  );

  function handleSearch(e) {
    e.preventDefault();
    setFilters(values);
    setPage(1);
  }

  function handleClear() {
    resetForm();
    setFilters(NO_FILTERS);
    setPage(1);
  }

  return (
    <>
      <h1>Events</h1>
      <form className="filters box" onSubmit={handleSearch}>
        <label>
          Search words
          <input name="q" value={values.q} onChange={handleChange} />
        </label>
        <Select
          label="Category"
          name="category"
          anyLabel="All"
          options={CATEGORIES}
          value={values.category}
          onChange={handleChange}
        />
        <label>
          City
          <input name="city" value={values.city} onChange={handleChange} />
        </label>
        <label>
          From date
          <input type="date" name="dateFrom" value={values.dateFrom} onChange={handleChange} />
        </label>
        <label>
          To date
          <input type="date" name="dateTo" value={values.dateTo} onChange={handleChange} />
        </label>
        <label>
          Sort by
          <select name="sort" value={values.sort} onChange={handleChange}>
            <option value="date">Date (earliest first)</option>
            <option value="-date">Date (latest first)</option>
            <option value="title">Title</option>
          </select>
        </label>
        <button type="submit">Search</button>
        <button type="button" className="secondary" onClick={handleClear}>
          Clear
        </button>
      </form>

      <LoadMessage request={request} />
      {request.data && (
        <EventTable events={request.data} linkTo={(event) => `/events/${event._id}`} />
      )}
      <Pagination pagination={request.pagination} onChange={setPage} />
    </>
  );
}
