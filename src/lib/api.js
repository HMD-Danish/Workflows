const NETWORK_MESSAGE = 'Cannot reach FlowTeams. Check your connection and try again.';
const GENERIC_MESSAGE = 'Something went wrong. Please try again.';

export async function api(path, { method = 'GET', body, signal } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && method !== 'HEAD') headers['X-Requested-With'] = 'FlowTeams';

  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
      signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    const networkError = new Error(NETWORK_MESSAGE);
    networkError.network = true;
    throw networkError;
  }

  const contentType = response.headers.get('content-type') || '';
  let data = null;
  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const message = typeof data?.error === 'string' && data.error.trim()
      ? data.error
      : response.status === 401
        ? 'Please sign in to continue.'
        : response.status === 403
          ? 'You do not have permission to do that.'
          : response.status === 404
            ? 'The item you requested could not be found.'
            : response.status === 429
              ? 'Too many requests. Please wait a moment and try again.'
              : GENERIC_MESSAGE;
    const error = new Error(message);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

export { NETWORK_MESSAGE, GENERIC_MESSAGE };
