// Holds the values of a form. Each input needs a "name" that matches a key.
//
//   const { values, handleChange } = useForm({ email: '', password: '' });
import { useState } from 'react';

export default function useForm(initialValues) {
  const [values, setValues] = useState(initialValues);

  function handleChange(event) {
    const { name, value } = event.target;
    setValues((old) => ({ ...old, [name]: value }));
  }

  const resetForm = () => setValues(initialValues);

  return { values, setValues, handleChange, resetForm };
}
