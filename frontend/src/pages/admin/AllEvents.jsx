import EventList from '../events/EventList.jsx';

/** Admin overview of every event regardless of status (same list, status filter enabled). */
export default function AllEvents() {
  return <EventList adminView />;
}
