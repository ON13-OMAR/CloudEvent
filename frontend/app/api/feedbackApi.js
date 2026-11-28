import client, { body } from './client';

// data: { eventId, rating, comment }
export const sendFeedback = (data) => client.post('/feedback', data).then(body);
export const listEventFeedback = (eventId, params) =>
  client.get(`/feedback/event/${eventId}`, { params }).then(body);
