/**
 * Syntactic checks for outbound job/webhook URLs.
 *
 * Isomorphic (no Node APIs) so it can run in form schemas on the client as well as on the server.
 * This is a first line of defence only: hostnames can resolve to private addresses, so the worker
 * enforces the same rules on the resolved and connected address (see `outbound-guard.ts`).
 */

const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'ip6-localhost']);

const BLOCKED_HOSTNAME_SUFFIXES = [
  '.localhost',
  '.local',
  '.localdomain',
  '.internal',
  '.intranet',
  '.lan',
  '.home',
  '.corp',
  '.home.arpa',
];

export function normalizeHostname(hostname: string): string {
  let host = hostname.trim().toLowerCase();

  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }

  while (host.endsWith('.')) {
    host = host.slice(0, -1);
  }

  return host;
}

function parseIPv4(address: string): number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);

  if (match === null) {
    return null;
  }

  const octets = match.slice(1).map(Number);

  return octets.every((octet) => octet <= 255) ? octets : null;
}

function isNonPublicIPv4([a = 0, b = 0, c = 0]: number[]): boolean {
  return (
    a === 0 || // 0.0.0.0/8 "this network"
    a === 10 || // 10.0.0.0/8 private
    a === 127 || // 127.0.0.0/8 loopback
    (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 carrier-grade NAT
    (a === 169 && b === 254) || // 169.254.0.0/16 link-local (cloud metadata)
    (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12 private (docker default)
    (a === 192 && b === 0 && c === 0) || // 192.0.0.0/24 IETF protocol assignments
    (a === 192 && b === 0 && c === 2) || // 192.0.2.0/24 TEST-NET-1
    (a === 192 && b === 88 && c === 99) || // 192.88.99.0/24 6to4 relay
    (a === 192 && b === 168) || // 192.168.0.0/16 private
    (a === 198 && (b === 18 || b === 19)) || // 198.18.0.0/15 benchmarking
    (a === 198 && b === 51 && c === 100) || // 198.51.100.0/24 TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // 203.0.113.0/24 TEST-NET-3
    a >= 224 // 224.0.0.0/4 multicast, 240.0.0.0/4 reserved, broadcast
  );
}

function isNonPublicIPv6(address: string): boolean {
  // Only the first two hextets matter for the ranges below. Embedded dotted IPv4 (e.g.
  // ::ffff:10.0.0.1) only appears in forms that start with "::", which are blocked wholesale.
  const groups = address.split(':');
  const first = groups[0] ?? '';
  const second = groups[1] ?? '';

  // Leading "::" means the first hextet is 0: covers ::, ::1, ::ffff:0:0/96 (IPv4-mapped),
  // ::/96 (IPv4-compatible) and the rest of the reserved 0000::/8 block.
  if (first === '') {
    return true;
  }

  if (!/^[0-9a-f]{1,4}$/.test(first)) {
    return true;
  }

  const h1 = parseInt(first, 16);
  const h2 = /^[0-9a-f]{1,4}$/.test(second) ? parseInt(second, 16) : 0;

  return (
    h1 <= 0x00ff || // 0000::/8 reserved (includes 64:ff9b::/96 NAT64)
    h1 === 0x0100 || // 100::/64 discard-only
    (h1 === 0x2001 && h2 === 0x0000) || // 2001::/32 Teredo
    (h1 === 0x2001 && h2 === 0x0db8) || // 2001:db8::/32 documentation
    h1 === 0x2002 || // 2002::/16 6to4 (can embed private IPv4)
    (h1 & 0xfe00) === 0xfc00 || // fc00::/7 unique local
    (h1 & 0xffc0) === 0xfe80 || // fe80::/10 link-local
    (h1 & 0xffc0) === 0xfec0 || // fec0::/10 site-local (deprecated)
    (h1 & 0xff00) === 0xff00 // ff00::/8 multicast
  );
}

/**
 * Returns true when `address` is an IP literal that is not publicly routable.
 * Anything that is not a recognisable IP literal is treated as non-public (fail closed).
 */
export function isNonPublicIp(address: string): boolean {
  const host = normalizeHostname(address);
  const ipv4 = parseIPv4(host);

  if (ipv4 !== null) {
    return isNonPublicIPv4(ipv4);
  }

  if (host.includes(':')) {
    return isNonPublicIPv6(host);
  }

  return true;
}

/**
 * Returns true when a hostname (as found in `URL.hostname`) must not be used as an outbound target:
 * non-public IP literals, localhost, single-label names (docker/swarm service names such as
 * `web`, `redis`, `postgres`) and common internal-only suffixes.
 */
export function isForbiddenHostname(hostname: string): boolean {
  const host = normalizeHostname(hostname);

  if (host === '') {
    return true;
  }

  if (host.includes(':')) {
    return isNonPublicIp(host);
  }

  // All-numeric labels: either a valid dotted IPv4 or something odd we refuse to guess about.
  if (/^[0-9.]+$/.test(host)) {
    return parseIPv4(host) === null || isNonPublicIp(host);
  }

  if (BLOCKED_HOSTNAMES.has(host)) {
    return true;
  }

  if (!host.includes('.')) {
    return true;
  }

  return BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

export function isAllowedTargetUrl(value: string): boolean {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    return false;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return false;
  }

  return !isForbiddenHostname(url.hostname);
}

export const TARGET_URL_ERROR_MESSAGE =
  'URL must be a public http(s) address (private, internal and localhost addresses are not allowed)';
