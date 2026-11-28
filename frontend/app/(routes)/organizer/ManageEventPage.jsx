// Everything an organizer does with one event. Each part is its own component.
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { getEvent } from '../../api/eventsApi';
import AnnouncementSection from '../../components/manage/AnnouncementSection';
import EventActions from '../../components/manage/EventActions';
import FeedbackSection from '../../components/manage/FeedbackSection';
import NotificationsSection from '../../components/manage/NotificationsSection';
import RegistrationsSection from '../../components/manage/RegistrationsSection';
import ReportSection from '../../components/manage/ReportSection';
import WaitlistSection from '../../components/manage/WaitlistSection';
import { LoadMessage } from '../../components/Messages';
import useAuth from '../../hooks/useAuth';
import useFetch from '../../hooks/useFetch';
import { formatDate } from '../../utils/format';
import { canManage } from '../../utils/roles';

export default function ManageEventPage() {
  const { eventId } = useParams();
  const { user } = useAuth();
  const request = useFetch(() => getEvent(eventId), [eventId]);
  // Changing this number tells every section below to load its data again.
  const [refreshKey, setRefreshKey] = useState(0);
  const event = request.data;

  if (!event) return <LoadMessage request={request} />;
  if (!canManage(user, event)) {
    return <p className="message error">Only the event owner or an admin can manage it.</p>;
  }

  function refresh() {
    setRefreshKey((key) => key + 1);
    request.reload();
  }

  const sectionProps = { eventId, refreshKey };

  return (
    <>
      <h1>{event.title}</h1>
      <p>
        {formatDate(event.date)}, {event.startTime} - {event.endTime} | {event.venue?.name} |
        Status: <strong>{event.status}</strong> | Seats left: {event.seatsLeft} of{' '}
        {event.capacity}
      </p>

      <EventActions event={event} onChange={refresh} />
      <ReportSection {...sectionProps} />
      <RegistrationsSection {...sectionProps} onChange={refresh} />
      <WaitlistSection {...sectionProps} />
      <AnnouncementSection eventId={eventId} onSent={refresh} />
      <NotificationsSection {...sectionProps} />
      <FeedbackSection {...sectionProps} />
    </>
  );
}
