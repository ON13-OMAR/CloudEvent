import { Link, Navigate } from 'react-router-dom';
import { ActionMessage } from '../../components/Messages';
import Select from '../../components/Select';
import useAction from '../../hooks/useAction';
import useAuth from '../../hooks/useAuth';
import useForm from '../../hooks/useForm';

export default function SignupPage() {
  const { user, signup } = useAuth();
  const { values, handleChange } = useForm({
    name: '',
    email: '',
    password: '',
    role: 'attendee',
  });
  const action = useAction();

  if (user) return <Navigate to="/events" replace />;

  function handleSubmit(e) {
    e.preventDefault();
    action.run(() => signup(values));
  }

  return (
    <form onSubmit={handleSubmit} className="box small">
      <h1>Sign up</h1>
      <label>
        Name
        <input
          name="name"
          required
          minLength={2}
          maxLength={60}
          value={values.name}
          onChange={handleChange}
        />
      </label>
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
        Password (at least 8 characters, with a letter and a number)
        <input
          type="password"
          name="password"
          required
          minLength={8}
          maxLength={72}
          value={values.password}
          onChange={handleChange}
        />
      </label>
      <Select
        label="I am an"
        name="role"
        options={['attendee', 'organizer']}
        value={values.role}
        onChange={handleChange}
      />
      <button type="submit" disabled={action.busy}>
        Create account
      </button>
      <ActionMessage action={action} />
      <p>
        Already have an account? <Link to="/login">Log in</Link>
      </p>
    </form>
  );
}
