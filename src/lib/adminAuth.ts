// In-memory owner session token store (intentionally never persisted to localStorage/sessionStorage)
let ownerSessionToken = '';
const unauthorizedListeners = new Set<() => void>();

export function getAdminToken(): string {
  return ownerSessionToken;
}

export function setAdminToken(token: string) {
  ownerSessionToken = token.trim();
}

export function clearAdminToken() {
  ownerSessionToken = '';
}

export function onAdminUnauthorized(cb: () => void): () => void {
  unauthorizedListeners.add(cb);
  return () => {
    unauthorizedListeners.delete(cb);
  };
}

export function notifyAdminUnauthorized() {
  ownerSessionToken = '';
  for (const cb of unauthorizedListeners) {
    try {
      cb();
    } catch {
      // ignore listener errors
    }
  }
}

export function getAuthHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  if (ownerSessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${ownerSessionToken}`);
  }
  return headers;
}

export async function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, {
    ...init,
    headers: getAuthHeaders(init?.headers),
  });
  if (res.status === 401) {
    notifyAdminUnauthorized();
  }
  return res;
}
