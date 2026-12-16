import { emitSubscriptionRequired } from './subscriptions';

export function getApiUrl(): string {
  if (typeof window !== 'undefined') {
    // Browser requests always use same-origin /api/v1/* BFF proxy
    // so HttpOnly session cookies and server-side Bearer injection work seamlessly.
    return '';
  }
  return process.env.INTERNAL_API_URL || process.env.NEXT_PUBLIC_API_URL || '';
}

export function buildApiEndpointUrl(
  path: string,
  params?: Record<string, string | number | boolean | undefined | null>,
  baseUrl: string = getApiUrl(),
): string {
  const normalizedBase = baseUrl ? baseUrl.replace(/\/+$/, '') : '';
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const search = new URLSearchParams();
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') {
        search.set(key, String(value));
      }
    }
  }
  const query = search.toString();
  return `${normalizedBase}${normalizedPath}${query ? `?${query}` : ''}`;
}

export async function handleApiError(
  response: Response,
  onAuthError?: () => void,
): Promise<'ok' | 'unauthorized' | 'forbidden' | 'error' | 'notfound' | 'notmodified'> {
  if (response.ok) return 'ok';
  if (response.status === 304) {
    return 'notmodified';
  }
  if (response.status === 401) {
    // Authentication error – clear auth and redirect
    if (onAuthError) onAuthError();
    return 'unauthorized';
  }
  if (response.status === 403) {
    // Authorization error – do not logout; check if subscription restriction applies
    try {
      const cloned = response.clone();
      const body = await cloned.json();
      if (body && body.code === 'SUBSCRIPTION_REQUIRED') {
        emitSubscriptionRequired(body);
      }
    } catch {
      // Ignore non-JSON 403 bodies
    }
    return 'forbidden';
  }
  if (response.status === 404) {
    return 'notfound';
  }
  return 'error';
}

export async function fetchFeatureFlag(flagKey: string, token: string, onAuthError?: () => void): Promise<{ enabled: boolean } | null> {
  const res = await fetch(`${getApiUrl()}/api/v1/admin/features/${flagKey}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const status = await handleApiError(res, onAuthError);
  if (status === 'ok') {
    return await res.json();
  }
  // For forbidden or other errors, return null to indicate unavailable
  return null;
}
