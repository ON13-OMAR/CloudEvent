import client, { body } from './client';

export const getEventReport = (eventId) =>
  client.get(`/reports/event/${eventId}`).then(body);
export const getAdminStats = () => client.get('/reports/admin/stats').then(body);

// The CSV is a file, so it is requested as a "blob" (raw file data).
export const downloadCsv = (eventId) =>
  client
    .get(`/reports/event/${eventId}/csv`, { responseType: 'blob' })
    .then((response) => response.data);
