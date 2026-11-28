// For buttons and forms that change something. Tracks "busy", success and error.
//
//   const action = useAction();
//   action.run(() => publishEvent(id), reload);
import { useState } from 'react';
import { getErrorMessage } from '../utils/errors';

export default function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // task: function that calls the API. onDone: runs only when it succeeded.
  async function run(task, onDone) {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const response = await task();
      setSuccess(response?.message || 'Done');
      onDone?.(response);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return { run, busy, error, success };
}
