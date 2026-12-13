// @vitest-environment node
import http from 'node:http';
import { type AddressInfo } from 'node:net';

import { request } from 'undici';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BlockedDestinationError, createAddressPolicy, createGuardedAgent } from './outbound-guard';

let server: http.Server;
let port: number;
let hits = 0;

beforeAll(async () => {
  server = http.createServer((_req, res) => {
    hits++;
    res.end('internal secret');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('createGuardedAgent', () => {
  it('blocks loopback IP literals without sending the request', async () => {
    const before = hits;
    const agent = createGuardedAgent();

    await expect(
      request(`http://127.0.0.1:${port}/`, { dispatcher: agent }),
    ).rejects.toBeInstanceOf(BlockedDestinationError);
    expect(hits).toBe(before);

    await agent.close();
  });

  it('blocks hostnames that resolve to private addresses', async () => {
    const before = hits;
    // With allowPrivate the name "localhost" passes the hostname check, so the block can only come
    // from the DNS-result / connected-address checks against the extra CIDR.
    const agent = createGuardedAgent({ allowPrivate: true, extraBlockedCidrs: ['127.0.0.0/8'] });

    await expect(
      request(`http://localhost:${port}/`, { dispatcher: agent }),
    ).rejects.toBeInstanceOf(BlockedDestinationError);
    expect(hits).toBe(before);

    await agent.close();
  });

  it('blocks single-label service names before resolving them', async () => {
    const agent = createGuardedAgent();

    await expect(request('http://web:3000/', { dispatcher: agent })).rejects.toBeInstanceOf(
      BlockedDestinationError,
    );

    await agent.close();
  });

  it('allows private targets only when explicitly enabled', async () => {
    const agent = createGuardedAgent({ allowPrivate: true });
    const res = await request(`http://127.0.0.1:${port}/`, { dispatcher: agent });

    expect(res.statusCode).toBe(200);
    expect(await res.body.text()).toBe('internal secret');

    await agent.close();
  });
});

describe('createAddressPolicy', () => {
  it('applies extra CIDRs to public addresses', () => {
    const policy = createAddressPolicy({
      extraBlockedCidrs: ['91.99.69.235/32', '2a01:4f8:1c1a:fe77::/64'],
    });

    expect(policy.isBlockedAddress('91.99.69.235')).toBe(true);
    expect(policy.isBlockedAddress('2a01:4f8:1c1a:fe77::1')).toBe(true);
    expect(policy.isBlockedHostname('[2a01:4f8:1c1a:fe77::1]')).toBe(true);
    expect(policy.isBlockedAddress('1.1.1.1')).toBe(false);
  });

  it('rejects invalid CIDRs at startup', () => {
    expect(() => createAddressPolicy({ extraBlockedCidrs: ['nope/32'] })).toThrow();
  });
});
