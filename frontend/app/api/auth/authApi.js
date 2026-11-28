// Login and sign-up calls to the backend.
import client, { body } from '../client';

export const login = (email, password) =>
  client.post('/auth/login', { email, password }).then(body);

// data: { name, email, password, role }
export const signup = (data) => client.post('/auth/signup', data).then(body);

export const getMe = () => client.get('/auth/me').then(body);
