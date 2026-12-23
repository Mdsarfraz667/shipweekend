/** Ids set by a host or proxy; the header is untrusted, so only a plain, short token is accepted. */
const REQUEST_ID = /^[A-Za-z0-9._:-]{8,100}$/;

/** The id that ties a route handler's log lines together: `x-request-id` when usable, else a new one. */
export function requestIdOf(request: Request): string {
  const incoming = request.headers.get("x-request-id");
  return incoming && REQUEST_ID.test(incoming) ? incoming : crypto.randomUUID();
}
