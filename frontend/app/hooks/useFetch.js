// Loads data when a page opens, and again when something in "deps" changes.
//
//   const { data, loading, error, reload } = useFetch(() => getEvent(id), [id]);
import { useEffect, useState } from 'react';
import { getErrorMessage } from '../utils/errors';

export default function useFetch(load, deps = []) {
  const [state, setState] = useState({ response: null, error: '', loading: true });
  // Increasing this number loads the data again.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    // Ignore the answer of an older request if a newer one has started.
    let outdated = false;
    setState((old) => ({ ...old, loading: true }));

    load()
      .then((response) => {
        if (!outdated) setState({ response, error: '', loading: false });
      })
      .catch((err) => {
        if (!outdated) {
          setState({ response: null, error: getErrorMessage(err), loading: false });
        }
      });

    return () => {
      outdated = true;
    };
    // "load" is a new function on every render, so only "deps" decide when to reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);

  return {
    data: state.response?.data,
    pagination: state.response?.pagination,
    loading: state.loading,
    error: state.error,
    reload: () => setVersion((v) => v + 1),
  };
}
