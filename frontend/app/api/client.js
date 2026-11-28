// One shared axios instance. It adds the login token to every request.
import axios from 'axios';
import { getSession } from '../utils/session';

const client = axios.create({
  baseURL: `${import.meta.env.VITE_API_URL}/api`,
});

client.interceptors.request.use((config) => {
  const token = getSession()?.token;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

let onSessionExpired = () => {};

export function setSessionExpiredHandler(handler) {
  onSessionExpired = handler;
}

client.interceptors.response.use(
  (response) => response,
  (error) => {
    // 401 while logged in means the token expired or the account was removed.
    if (error.response?.status === 401 && getSession()) onSessionExpired();
    return Promise.reject(error);
  }
);

// Most calls only need the response body: { success, message, data, pagination }
export const body = (response) => response.data;

export default client;
