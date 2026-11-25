// One thin function per endpoint, grouped by backend service. No business logic here.
import { api, qs } from './client.js';

export const authApi = {
  login: (email, password) => api.post('/api/auth/login', { email, password }, { auth: false }),
  register: (name, email, password) =>
    api.post('/api/auth/register', { name, email, password }, { auth: false }),
  me: () => api.get('/api/auth/me'),
};

export const eventsApi = {
  list: (params) => api.get(`/api/events${qs(params)}`),
  mine: (params) => api.get(`/api/events/mine${qs(params)}`),
  get: (id) => api.get(`/api/events/${id}`),
  create: (body) => api.post('/api/events', body),
  update: (id, body) => api.put(`/api/events/${id}`, body),
  setStatus: (id, status) => api.patch(`/api/events/${id}/status`, { status }),
  remove: (id) => api.del(`/api/events/${id}`),
  weather: (id) => api.get(`/api/events/${id}/weather`),
  uploadUrl: (id, contentType) => api.post(`/api/events/${id}/banner/upload-url`, { contentType }),
  confirmBanner: (id, key) => api.patch(`/api/events/${id}/banner`, { key }),
};

export const venuesApi = {
  list: (params) => api.get(`/api/venues${qs(params)}`),
  get: (id) => api.get(`/api/venues/${id}`),
  create: (body) => api.post('/api/venues', body),
  update: (id, body) => api.put(`/api/venues/${id}`, body),
  remove: (id) => api.del(`/api/venues/${id}`),
};

export const registrationsApi = {
  register: (eventId) => api.post(`/api/events/${eventId}/registrations`),
  mine: (params) => api.get(`/api/registrations/me${qs(params)}`),
  get: (id) => api.get(`/api/registrations/${id}`),
  cancel: (id) => api.del(`/api/registrations/${id}`),
  forEvent: (eventId, params) => api.get(`/api/events/${eventId}/registrations${qs(params)}`),
  checkIn: (ticketCode) => api.patch('/api/registrations/checkin', { ticketCode }),
  leaveFeedback: (eventId, body) => api.post(`/api/events/${eventId}/feedback`, body),
  feedback: (eventId, params) => api.get(`/api/events/${eventId}/feedback${qs(params)}`),
};

export const notificationsApi = {
  mine: (params) => api.get(`/api/notifications/me${qs(params)}`),
  announce: (eventId, body) => api.post(`/api/events/${eventId}/announcements`, body),
  report: (eventId) => api.get(`/api/events/${eventId}/report`),
  reportCsv: (eventId) => api.blob(`/api/events/${eventId}/report?format=csv`),
};

export const adminApi = {
  stats: () => api.get('/api/admin/stats'),
  users: (params) => api.get(`/api/admin/users${qs(params)}`),
  setRole: (id, role) => api.patch(`/api/admin/users/${id}/role`, { role }),
  setStatus: (id, status) => api.patch(`/api/admin/users/${id}/status`, { status }),
  audit: (params) => api.get(`/api/admin/audit${qs(params)}`),
};

/**
 * Uploads a banner straight to S3 with the presigned POST returned by the API, then confirms it.
 * @param {string} eventId
 * @param {File} file
 */
export const uploadBanner = async (eventId, file) => {
  const target = await eventsApi.uploadUrl(eventId, file.type);
  const form = new FormData();
  Object.entries(target.fields).forEach(([k, v]) => form.append(k, v));
  form.append('file', file); // must be the last field
  const res = await fetch(target.url, { method: 'POST', body: form });
  if (!res.ok) throw new Error(`Upload rejected by storage (${res.status})`);
  return eventsApi.confirmBanner(eventId, target.key);
};
