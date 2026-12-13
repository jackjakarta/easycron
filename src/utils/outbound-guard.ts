import dns from 'node:dns';
import net from 'node:net';

import { Agent, buildConnector } from 'undici';

import { isForbiddenHostname, isNonPublicIp, normalizeHostname } from './url-guard';

/**
 * Raised when an outbound request targets a non-public destination. The message is intentionally
 * generic: it ends up in the execution's `errorMessage`, which the job owner can read, so it must
 * not echo resolved addresses (that would leak internal DNS).
 */
export class BlockedDestinationError extends Error {
  readonly code = 'EBLOCKEDDESTINATION';

  constructor() {
    super('Destination is not allowed: only public addresses can be called');
    this.name = 'BlockedDestinationError';
  }
}

export type OutboundGuardOptions = {
  /** Extra CIDRs to block on top of the built-in private ranges, e.g. the hosts' own public IPs. */
  extraBlockedCidrs?: string[];
  /** Allow private/loopback targets. Local development only. Extra CIDRs are still enforced. */
  allowPrivate?: boolean;
  connectTimeoutMs?: number;
};

export function parseCidrList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function createAddressPolicy({
  extraBlockedCidrs = [],
  allowPrivate = false,
}: OutboundGuardOptions = {}) {
  const extra = new net.BlockList();

  for (const cidr of extraBlockedCidrs) {
    const [address = '', prefix] = cidr.split('/');
    const family = net.isIP(address);

    if (family === 0) {
      throw new Error(`Invalid CIDR in outbound block list: ${cidr}`);
    }

    const prefixLength = prefix === undefined ? (family === 4 ? 32 : 128) : Number(prefix);

    if (!Number.isInteger(prefixLength)) {
      throw new Error(`Invalid CIDR in outbound block list: ${cidr}`);
    }

    extra.addSubnet(address, prefixLength, family === 4 ? 'ipv4' : 'ipv6');
  }

  function isBlockedAddress(address: string): boolean {
    const ip = normalizeHostname(address);
    const family = net.isIP(ip);

    if (family === 0) {
      return true;
    }

    if (extra.check(ip, family === 4 ? 'ipv4' : 'ipv6')) {
      return true;
    }

    return !allowPrivate && isNonPublicIp(ip);
  }

  function isBlockedHostname(hostname: string): boolean {
    const host = normalizeHostname(hostname);

    if (net.isIP(host) !== 0) {
      return isBlockedAddress(host);
    }

    return !allowPrivate && isForbiddenHostname(host);
  }

  return { isBlockedAddress, isBlockedHostname };
}

/**
 * Creates an undici dispatcher that refuses to connect to non-public destinations.
 *
 * Checks happen at three points so that DNS tricks (rebinding, records mixing public and private
 * addresses) cannot get around them:
 *   1. the hostname/IP literal before anything is resolved,
 *   2. every address DNS returns, before connecting,
 *   3. the socket's actual remote address after connecting, before any request bytes are sent.
 *
 * Plain `request()` calls on this dispatcher do not follow redirects, so a public URL cannot
 * bounce the worker to an internal one.
 */
export function createGuardedAgent(options: OutboundGuardOptions = {}): Agent {
  const policy = createAddressPolicy(options);

  const lookup: net.LookupFunction = (hostname, lookupOptions, callback) => {
    dns.lookup(hostname, { ...lookupOptions, all: true }, (err, addresses) => {
      if (err) {
        callback(err, '');
        return;
      }

      if (addresses.length === 0 || addresses.some((a) => policy.isBlockedAddress(a.address))) {
        callback(new BlockedDestinationError(), '');
        return;
      }

      if (lookupOptions.all) {
        callback(null, addresses);
        return;
      }

      const [first] = addresses;
      callback(null, first!.address, first!.family);
    });
  };

  const baseConnector = buildConnector({
    lookup,
    timeout: options.connectTimeoutMs ?? 10_000,
  });

  const connect: buildConnector.connector = (connectOptions, callback) => {
    if (policy.isBlockedHostname(connectOptions.hostname)) {
      callback(new BlockedDestinationError(), null);
      return;
    }

    baseConnector(connectOptions, (err, socket) => {
      if (err !== null) {
        callback(err, null);
        return;
      }

      const remoteAddress = socket.remoteAddress;

      if (remoteAddress === undefined || policy.isBlockedAddress(remoteAddress)) {
        socket.destroy();
        callback(new BlockedDestinationError(), null);
        return;
      }

      callback(null, socket);
    });
  };

  return new Agent({ connect });
}
