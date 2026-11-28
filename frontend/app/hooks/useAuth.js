// The logged-in user plus log in, sign up and log out.
import { useDispatch, useSelector } from 'react-redux';
import * as authApi from '../api/auth/authApi';
import { loggedIn, loggedOut } from '../redux/authSlice';

export default function useAuth() {
  const dispatch = useDispatch();
  const user = useSelector((state) => state.auth.user);

  async function login(email, password) {
    const { data } = await authApi.login(email, password);
    dispatch(loggedIn(data));
  }

  async function signup(form) {
    const { data } = await authApi.signup(form);
    dispatch(loggedIn(data));
  }

  const logout = () => dispatch(loggedOut());

  return { user, login, signup, logout };
}
