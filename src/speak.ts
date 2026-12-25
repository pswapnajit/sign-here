// The only place that talks to Sign-Speak.
const API = 'https://api.sign-speak.com/v1';

/** `path` starts with "/", or is the full address of a call that Sign-Speak gave us. */
export function speak(key: string, path: string, init: RequestInit = {}) {
  return fetch(path.startsWith('/') ? `${API}${path}` : path, {
    ...init,
    headers: { authorization: `Bearer ${key}`, ...(init.headers as Record<string, string>) },
  });
}

/** Turns a Location header into an address we may send the key to, or null. */
export function callAddress(location: string | null) {
  try {
    const url = new URL(location ?? '', API);
    return url.protocol === 'https:' && /(^|\.)sign-speak\.com$/.test(url.hostname) && url.pathname.length > 1 ? url.href : null;
  } catch { return null; }
}
