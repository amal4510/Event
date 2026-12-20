export function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

export function getClientIp(request) {
  return (
    request.headers.get('x-nf-client-connection-ip') ||
    request.headers.get('x-real-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

export function isValidEventKey(value) {
  return (
    typeof value === 'string' &&
    value.length <= 60 &&
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value)
  );
}

export function isValidPackageKey(value) {
  return (
    typeof value === 'string' &&
    value.length <= 60 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  );
}

export function isValidUuid(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function isSecurePaymentUrl(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  try {
    const url = new URL(trimmed);
    if (url.protocol === 'https:') {
      return Boolean(url.hostname) && !url.username && !url.password;
    }
    if (url.protocol === 'upi:') {
      const pa = (url.searchParams.get('pa') || '').trim();
      return (
        url.hostname.toLowerCase() === 'pay' &&
        !url.username &&
        !url.password &&
        /^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/.test(pa)
      );
    }
    return false;
  } catch {
    return false;
  }
}

export function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isEventAssetUrl(value, eventKey) {
  if (value === '' || value === null || value === undefined) return true;
  if (typeof value !== 'string') return false;
  const expectedPrefix = `/api/asset?key=${eventKey}/`;
  return (
    value.startsWith(expectedPrefix) &&
    !value.includes('..') &&
    !value.includes('\\') &&
    /^\/api\/asset\?key=[a-z0-9-]+\/[a-z0-9-]+\.(jpg|png)$/.test(value)
  );
}

export function getIstTodayIso() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function formatPgDate(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.slice(0, 10);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}
