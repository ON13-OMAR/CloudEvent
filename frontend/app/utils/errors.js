// Turns a failed request into one sentence (or a few) the user can read.
export function getErrorMessage(error) {
  const data = error.response?.data;
  if (!data?.message) {
    return error.response
      ? `The request failed (${error.response.status}).`
      : 'Cannot reach the server. Is the backend running?';
  }
  // Validation errors list what is wrong with each field.
  if (data.errors?.length) {
    return `${data.message}: ${data.errors.map((e) => e.message).join('; ')}`;
  }
  return data.message;
}
