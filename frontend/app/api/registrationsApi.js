import client, { body } from './client';

export const register = (eventId) => client.post('/registrations', { eventId }).then(body);
export const listMyRegistrations = (params) =>
  client.get('/registrations/me', { params }).then(body);
export const listEventRegistrations = (eventId, params) =>
  client.get(`/registrations/event/${eventId}`, { params }).then(body);
export const getWaitlist = (eventId) =>
  client.get(`/registrations/event/${eventId}/waitlist`).then(body);
export const findTicket = (code) =>
  client.get(`/registrations/ticket/${encodeURIComponent(code)}`).then(body);
export const cancelRegistration = (id) =>
  client.patch(`/registrations/${id}/cancel`).then(body);
export const checkIn = (id) => client.patch(`/registrations/${id}/check-in`).then(body);
