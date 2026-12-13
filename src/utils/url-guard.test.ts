import { describe, expect, it } from 'vitest';

import { isAllowedTargetUrl, isForbiddenHostname, isNonPublicIp } from './url-guard';

describe('isNonPublicIp', () => {
  it.each([
    '0.0.0.0',
    '10.0.0.3',
    '10.0.1.7',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:10.0.0.1',
    '::ffff:a00:1',
    '64:ff9b::a00:1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'ff02::1',
    '2002:a00:1::',
    '2001:db8::1',
    '[::1]',
    'not-an-ip',
  ])('blocks %s', (ip) => {
    expect(isNonPublicIp(ip)).toBe(true);
  });

  it.each(['1.1.1.1', '8.8.8.8', '91.99.69.235', '172.32.0.1', '2606:4700:4700::1111'])(
    'allows %s',
    (ip) => {
      expect(isNonPublicIp(ip)).toBe(false);
    },
  );
});

describe('isForbiddenHostname', () => {
  it.each([
    'localhost',
    'LOCALHOST.',
    'foo.localhost',
    'web',
    'redis',
    'postgres',
    'metadata.google.internal',
    'printer.local',
    '127.0.0.1',
    '999.1.1.1',
    '[fe80::1]',
    '',
  ])('blocks %s', (host) => {
    expect(isForbiddenHostname(host)).toBe(true);
  });

  it.each(['example.com', 'api.example.co.uk', 'httpbin.org', '8.8.8.8', '[2606:4700::1111]'])(
    'allows %s',
    (host) => {
      expect(isForbiddenHostname(host)).toBe(false);
    },
  );
});

describe('isAllowedTargetUrl', () => {
  it.each([
    'http://169.254.169.254/hetzner/v1/metadata',
    'http://127.0.0.1:1/idle-3',
    'https://10.0.0.3/metrics',
    'http://[::1]:3000/',
    'http://[::ffff:127.0.0.1]/',
    'http://web:3000/api/projects',
    'http://localhost/api/executions',
    // Alternate IPv4 notations are normalised by the URL parser.
    'http://2130706433/',
    'http://0x7f.1/',
    'http://127.1/',
    'ftp://example.com/',
    'file:///etc/passwd',
    'not a url',
  ])('rejects %s', (url) => {
    expect(isAllowedTargetUrl(url)).toBe(false);
  });

  it.each([
    'https://example.com/cron',
    'http://example.com:8080/hook?x=1',
    'https://user:pass@api.example.com/run',
  ])('accepts %s', (url) => {
    expect(isAllowedTargetUrl(url)).toBe(true);
  });
});
