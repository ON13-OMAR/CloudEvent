import client, { body } from './client';

// data: { eventId, subject, message }
export const sendAnnouncement = (data) =>
  client.post('/notifications/announce', data).then(body);
export const listNotifications = (eventId, params) =>
  client.get(`/notifications/event/${eventId}`, { params }).then(body);
export const runReminders = () => client.post('/notifications/reminders/run').then(body);
