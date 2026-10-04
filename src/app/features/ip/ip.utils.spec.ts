import { describe, expect, it } from 'vitest';

import { isPrivateAddress } from './ip.utils';

describe('isPrivateAddress', () => {
  it('detects the RFC 1918 blocks', () => {
    expect(isPrivateAddress('10.0.0.1')).toBe(true);
    expect(isPrivateAddress('172.16.0.1')).toBe(true);
    expect(isPrivateAddress('172.31.255.254')).toBe(true);
    expect(isPrivateAddress('192.168.1.20')).toBe(true);
  });

  it('detects loopback, link-local and carrier-grade NAT', () => {
    expect(isPrivateAddress('127.0.0.1')).toBe(true);
    expect(isPrivateAddress('169.254.10.4')).toBe(true);
    expect(isPrivateAddress('100.64.0.1')).toBe(true);
    expect(isPrivateAddress('0.0.0.0')).toBe(true);
  });

  it('detects the IPv6 non-routable prefixes', () => {
    expect(isPrivateAddress('::1')).toBe(true);
    expect(isPrivateAddress('fd00::1')).toBe(true);
    expect(isPrivateAddress('fe80::1')).toBe(true);
    expect(isPrivateAddress('::ffff:192.168.0.1')).toBe(true);
  });

  it('leaves public addresses alone', () => {
    expect(isPrivateAddress('203.0.113.7')).toBe(false);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
    expect(isPrivateAddress('172.32.0.1')).toBe(false);
    expect(isPrivateAddress('100.128.0.1')).toBe(false);
    expect(isPrivateAddress('192.169.0.1')).toBe(false);
    expect(isPrivateAddress('2001:db8::1')).toBe(false);
  });

  it('ignores blank, placeholder and malformed values', () => {
    expect(isPrivateAddress('')).toBe(false);
    expect(isPrivateAddress('N/A')).toBe(false);
    expect(isPrivateAddress('not-an-address')).toBe(false);
    expect(isPrivateAddress('192.168.1')).toBe(false);
    expect(isPrivateAddress('192.168.1.999')).toBe(false);
  });

  it('trims surrounding whitespace', () => {
    expect(isPrivateAddress('  192.168.0.5 ')).toBe(true);
  });
});
