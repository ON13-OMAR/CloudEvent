import { Link, Navigate, useLocation } from 'react-router-dom';
import { ActionMessage } from '../../components/Messages';
import useAction from '../../hooks/useAction';
import useAuth from '../../hooks/useAuth';
import useForm from '../../hooks/useForm';

export default function LoginPage() {
  const { user, login } = useAuth();
  const location = useLocation();
  const { values, handleChange } = useForm({ email: '', password: '' });
  const action = useAction();

  // Already (or just) logged in: go where the user wanted to go.
  if (user) return <Navigate to={location.state?.from || '/events'} replace />;

  function handleSubmit(e) {
    e.preventDefault();
    action.run(() => login(values.email, values.password));
  }

  return (
    <form onSubmit={handleSubmit} className="box small">
      <h1>Log in</h1>
      <label>
        Email
        <input
          type="email"
          name="email"
          required
          value={values.email}
          onChange={handleChange}
        />
      </label>
      <label>
        Password
        <input
          type="password"
          name="password"
          required
          value={values.password}
          onChange={handleChange}
        />
      </label>
      <button type="submit" disabled={action.busy}>
        Log in
      </button>
      <ActionMessage action={action} />
      <p>
        No account? <Link to="/signup">Sign up</Link>
      </p>
    </form>
  );
}
