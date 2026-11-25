import { CATEGORIES, cap } from '../utils/format.js';

/**
 * Search/filter bar for event lists. Controlled: the parent keeps `values` and receives every change.
 * `showStatus` adds a status filter (admins / organizer's own list).
 */
export default function Filters({ values, onChange, showStatus = false }) {
  const set = (key) => (e) => onChange({ ...values, [key]: e.target.value, page: 1 });
  return (
    <form className="card filters" role="search" onSubmit={(e) => e.preventDefault()}>
      <div className="field">
        <label htmlFor="f-q">Search</label>
        <input
          id="f-q"
          type="search"
          placeholder="Title or keyword"
          value={values.q}
          onChange={set('q')}
          maxLength={100}
        />
      </div>
      <div className="field">
        <label htmlFor="f-cat">Category</label>
        <select id="f-cat" value={values.category} onChange={set('category')}>
          <option value="">All categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {cap(c)}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="f-city">City</label>
        <input
          id="f-city"
          placeholder="e.g. Cairo"
          value={values.city}
          onChange={set('city')}
          maxLength={80}
        />
      </div>
      <div className="field">
        <label htmlFor="f-from">From</label>
        <input id="f-from" type="date" value={values.from} onChange={set('from')} />
      </div>
      <div className="field">
        <label htmlFor="f-to">To</label>
        <input id="f-to" type="date" value={values.to} onChange={set('to')} />
      </div>
      {showStatus && (
        <div className="field">
          <label htmlFor="f-status">Status</label>
          <select id="f-status" value={values.status} onChange={set('status')}>
            <option value="">Any status</option>
            {['draft', 'published', 'cancelled', 'completed'].map((s) => (
              <option key={s} value={s}>
                {cap(s)}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="field">
        <label htmlFor="f-sort">Sort</label>
        <select id="f-sort" value={values.sort} onChange={set('sort')}>
          <option value="startAt">Soonest first</option>
          <option value="-startAt">Latest first</option>
          <option value="-createdAt">Newest listed</option>
        </select>
      </div>
    </form>
  );
}

/** Converts the filter state to API query params (dates become day boundaries in the user's zone). */
export const toQuery = (f) => ({
  q: f.q,
  category: f.category,
  city: f.city,
  status: f.status,
  sort: f.sort,
  page: f.page,
  pageSize: 9,
  from: f.from ? new Date(`${f.from}T00:00:00`).toISOString() : '',
  to: f.to ? new Date(`${f.to}T23:59:59`).toISOString() : '',
});

export const EMPTY_FILTERS = {
  q: '',
  category: '',
  city: '',
  from: '',
  to: '',
  status: '',
  sort: 'startAt',
  page: 1,
};
