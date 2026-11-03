/**
 * The LOCAL DESTINATION GUARD.
 *
 * WHY THIS EXISTS
 * ---------------
 * "The harness does not fall back to the production API" is not enough on its
 * own. An EXPLICIT environment value could still point the harness at a
 * hosted service, and then a request - and the reviewer's token - would
 * leave the machine. So every destination is checked BEFORE anything is
 * sent, and a request is never allowed to follow a redirect.
 *
 * THE RULES
 * ---------
 * A destination is accepted only when ALL of these hold:
 *
 *   - it is an absolute ``http:`` or ``https:`` URL;
 *   - its host is one of the loopback names below;
 *   - its PORT is one of the ports allowed for that destination.
 *
 * The port has to be EXPLICIT: a URL without a port means the default port
 * (80 or 443), and no local service here listens on either.
 *
 * The rules are here, in one place, on purpose: they are the accepted
 * destinations, and they are checked by both the API client and the auth
 * client.
 */

/** The only hosts the harness may ever talk to. */
export const LOOPBACK_HOSTS: readonly string[] = ['127.0.0.1', 'localhost', '::1'];

/** The ports the ISOLATED local approval application may be reached on. */
export const LOCAL_API_PORTS: readonly number[] = [8001];

/** The ports the DISPOSABLE local auth service may be reached on. */
export const LOCAL_AUTH_PORTS: readonly number[] = [54321];

/** A destination the harness refuses to send anything to. */
export class NonLocalDestinationError extends Error {
  readonly destination: string;

  constructor(destination: string, detail: string) {
    super(
      `The harness refuses to send anything to ${destination}: ${detail}. ` +
        'The local review harness only talks to a loopback address.'
    );
    this.name = 'NonLocalDestinationError';
    this.destination = destination;
  }
}

function hostOf(url: URL): string {
  // The URL API keeps the brackets around an IPv6 host.
  return url.hostname.replace(/^\[/, '').replace(/\]$/, '');
}

/**
 * Check a destination, and return it parsed.
 *
 * It throws BEFORE the caller sends anything, so a misconfigured
 * environment value cannot leak a request or a credential.
 */
export function assertLocalDestination(
  rawUrl: string,
  allowedPorts: readonly number[],
  what: string
): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new NonLocalDestinationError(rawUrl, 'it is not an absolute URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new NonLocalDestinationError(
      rawUrl,
      `the protocol ${url.protocol} is neither http nor https`
    );
  }
  const host = hostOf(url);
  if (!LOOPBACK_HOSTS.includes(host)) {
    throw new NonLocalDestinationError(
      rawUrl,
      `${host} is not a loopback address`
    );
  }
  if (!url.port) {
    throw new NonLocalDestinationError(rawUrl, 'it has no explicit port');
  }
  const port = Number(url.port);
  if (!allowedPorts.includes(port)) {
    throw new NonLocalDestinationError(
      rawUrl,
      `${port} is not an accepted ${what} port (${allowedPorts.join(', ')})`
    );
  }
  return url;
}

/** The URL a fetch was asked for, whatever shape it was given in. */
export function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return (input as Request).url;
}

/**
 * A fetch that only ever talks to an accepted local destination.
 *
 * Two things happen before the request leaves:
 *
 *   - the destination is checked, and a refused destination throws;
 *   - redirects are NOT followed (``redirect: 'error'``), so a redirect
 *     cannot carry the caller's token to another destination.
 */
export function guardedFetch(
  allowedPorts: readonly number[],
  what: string
): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    assertLocalDestination(requestUrl(input), allowedPorts, what);
    return fetch(input, { ...(init ?? {}), redirect: 'error' });
  };
}
