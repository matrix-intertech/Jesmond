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

export interface ParsedApiResponse<T = any> {
  data: T | null;
  rawText: string;
  isJson: boolean;
  errorMessage: string | null;
  retryAfterSeconds: number | null;
}

function parseRetryAfterHeader(value: string | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    const secs = parseInt(trimmed, 10);
    return Number.isFinite(secs) && secs >= 0 ? secs : null;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const diffSecs = Math.ceil((dateMs - Date.now()) / 1000);
    return diffSecs > 0 ? diffSecs : null;
  }
  return null;
}

export function formatRetryAfterMessage(
  retryAfterSeconds: number | null,
  fallback = 'Too many requests. Please wait a moment and try again.',
): string {
  if (!retryAfterSeconds || retryAfterSeconds <= 0) {
    return fallback;
  }
  if (retryAfterSeconds < 60) {
    return `Too many requests. Please wait ${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'} and try again.`;
  }
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return `Too many requests. Please wait about ${minutes} minute${minutes === 1 ? '' : 's'} and try again.`;
}

export async function parseApiResponse<T = any>(
  response: Response,
  fallbackErrorMessage = 'Request failed. Please try again.',
): Promise<ParsedApiResponse<T>> {
  const retryAfterSeconds = parseRetryAfterHeader(
    response.headers?.get?.('Retry-After') ?? null,
  );
  const contentType = (response.headers?.get?.('content-type') || '').toLowerCase();
  const rawText = await response.text().catch(() => '');
  const trimmed = rawText.trim();

  let data: T | null = null;
  let isJson = false;

  if (
    trimmed.length > 0 &&
    (contentType.includes('application/json') ||
      trimmed.startsWith('{') ||
      trimmed.startsWith('['))
  ) {
    try {
      data = JSON.parse(trimmed) as T;
      isJson = true;
    } catch {
      data = null;
      isJson = false;
    }
  }

  let errorMessage: string | null = null;
  if (!response.ok) {
    if (response.status === 429) {
      errorMessage = formatRetryAfterMessage(retryAfterSeconds);
    } else if (isJson && data && typeof data === 'object') {
      const msg = (data as Record<string, unknown>).message;
      if (Array.isArray(msg)) {
        errorMessage = msg.filter(Boolean).join('. ') || fallbackErrorMessage;
      } else if (typeof msg === 'string' && msg.trim().length > 0) {
        errorMessage = msg.trim();
      } else {
        errorMessage = fallbackErrorMessage;
      }
    } else if (response.status >= 500) {
      errorMessage = 'The server is temporarily unavailable. Please try again shortly.';
    } else {
      errorMessage = fallbackErrorMessage;
    }
  }

  return {
    data,
    rawText,
    isJson,
    errorMessage,
    retryAfterSeconds,
  };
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
