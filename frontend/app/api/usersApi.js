// Admin only.
import client, { body } from './client';

export const listUsers = (params) => client.get('/users', { params }).then(body);
export const changeUserRole = (id, role) =>
  client.patch(`/users/${id}/role`, { role }).then(body);
export const changeUserStatus = (id, isActive) =>
  client.patch(`/users/${id}/status`, { isActive }).then(body);
