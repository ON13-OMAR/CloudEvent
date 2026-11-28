import client, { body } from './client';

export const listEvents = (params) => client.get('/events', { params }).then(body);
export const getEvent = (id) => client.get(`/events/${id}`).then(body);
export const createEvent = (data) => client.post('/events', data).then(body);
export const updateEvent = (id, data) => client.put(`/events/${id}`, data).then(body);
export const deleteEvent = (id) => client.delete(`/events/${id}`).then(body);
export const publishEvent = (id) => client.patch(`/events/${id}/publish`).then(body);
export const cancelEvent = (id, reason) =>
  client.patch(`/events/${id}/cancel`, { reason }).then(body);
export const getWeather = (id) => client.get(`/events/${id}/weather`).then(body);

export function uploadBanner(id, file) {
  const form = new FormData();
  form.append('banner', file);
  return client.post(`/events/${id}/banner`, form).then(body);
}
