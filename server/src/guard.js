/** Answers in JSON, the error codes, and the check every write passes. */

const STATUS = {
  signed_out: 401,
  refused: 403,
  bad_request: 400,
  not_found: 404,
  conflict: 409,
  slow_down: 429,
  key_refused: 502,
  clickup_down: 502,
  not_set_up: 500,
};

export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export function fail(code, extra = {}) {
  return json(STATUS[code], { error: { code, ...extra } });
}

/** Another site must not be able to use the open session: null when the write comes from our own page. */
export function guardWrite(request, env) {
  const origin = request.headers.get('origin');
  if (!origin || origin !== env.APP_ORIGIN) return fail('refused');
  if (request.headers.get('sec-fetch-site') !== 'same-origin') return fail('refused');
  const mediaType = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') return json(415, { error: { code: 'bad_request' } });
  return null;
}
