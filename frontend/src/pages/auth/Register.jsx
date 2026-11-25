import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/useAuth.js';
import { HOME_BY_ROLE } from '../../auth/roles.js';
import ErrorState from '../../components/ErrorState.jsx';

const POLICY = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,128}$/;

export default function Register() {
  const { user, register } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={HOME_BY_ROLE[user.role] || '/'} replace />;
  const passwordOk = POLICY.test(form.password);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await register(form.name.trim(), form.email.trim(), form.password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card form-narrow">
      <h1>Create your account</h1>
      <p className="muted">
        Attendee accounts are created here. Organizer and admin roles are granted by an
        administrator.
      </p>
      <ErrorState error={error} />
      <form onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="name">Full name</label>
          <input
            id="name"
            required
            minLength={2}
            maxLength={80}
            autoComplete="name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            required
            autoComplete="new-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
          <span className="hint">
            At least 8 characters with upper-case, lower-case and a number.
          </span>
          {form.password && !passwordOk && (
            <span className="hint" style={{ color: 'var(--danger)' }}>
              Password does not meet the policy yet.
            </span>
          )}
        </div>
        <button
          className="btn block"
          disabled={busy || form.name.trim().length < 2 || !form.email || !passwordOk}
        >
          {busy ? 'Creating account…' : 'Create account'}
        </button>
      </form>
      <p className="small muted" style={{ marginTop: 16 }}>
        Already registered? <Link to="/login">Sign in</Link>
      </p>
    </div>
  );
}
