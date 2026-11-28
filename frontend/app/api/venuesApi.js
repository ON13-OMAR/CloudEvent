import client, { body } from './client';

export const listVenues = (params) => client.get('/venues', { params }).then(body);
export const getVenue = (id) => client.get(`/venues/${id}`).then(body);
export const createVenue = (data) => client.post('/venues', data).then(body);
export const updateVenue = (id, data) => client.put(`/venues/${id}`, data).then(body);
export const deleteVenue = (id) => client.delete(`/venues/${id}`).then(body);
