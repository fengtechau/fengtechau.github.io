import { describe, expect, it } from 'vitest';

import {
  binaryString,
  computeSubnet,
  describeScope,
  formatCount,
  intToIp,
  ipClass,
  ipToInt,
  isValidIpv4,
  maskToPrefix,
  parseCidrInput,
  parseIpv4,
  prefixToMask,
  splitOptions,
  splitSubnets,
} from './subnet.utils';

/** Narrowing helper: parses and fails loudly if the input was rejected. */
function parsed(input: string, defaultPrefix?: number) {
  const result = parseCidrInput(input, defaultPrefix);
  if (!result.ok) {
    throw new Error(`expected "${input}" to parse, got ${result.error}`);
  }
  return result.value;
}

/** Narrowing helper: parses and returns the error key. */
function parseError(input: string): string {
  const result = parseCidrInput(input);
  return result.ok ? '' : result.error;
}

describe('parseIpv4 / isValidIpv4 / ipToInt', () => {
  it('parses a dotted quad into an unsigned 32-bit value', () => {
    expect(parseIpv4('0.0.0.0')).toBe(0);
    expect(parseIpv4('10.0.0.5')).toBe(167772165);
    expect(parseIpv4('255.255.255.255')).toBe(4294967295);
  });

  it('accepts the highest address without going negative', () => {
    expect(parseIpv4('255.255.255.255')).toBeGreaterThan(0);
    expect(ipToInt('192.168.1.1')).toBe(3232235777);
  });

  it('rejects an octet above 255', () => {
    expect(parseIpv4('192.168.1.256')).toBeNull();
    expect(parseIpv4('300.0.0.1')).toBeNull();
    expect(isValidIpv4('10.0.0.256')).toBe(false);
  });

  it('rejects empty, partial and non-numeric addresses', () => {
    expect(parseIpv4('')).toBeNull();
    expect(parseIpv4('10.0.0')).toBeNull();
    expect(parseIpv4('10.0.0.5.6')).toBeNull();
    expect(parseIpv4('10.0.0.-1')).toBeNull();
    expect(parseIpv4('not an ip')).toBeNull();
    expect(isValidIpv4('10.0.0.5')).toBe(true);
  });
});

describe('intToIp', () => {
  it('round-trips every value it is given', () => {
    expect(intToIp(0)).toBe('0.0.0.0');
    expect(intToIp(167772165)).toBe('10.0.0.5');
    expect(intToIp(4294967295)).toBe('255.255.255.255');
  });

  it('is the inverse of parseIpv4 for a sample of addresses', () => {
    for (const ip of ['1.2.3.4', '172.16.5.9', '203.0.113.7', '255.254.253.252']) {
      expect(intToIp(ipToInt(ip) as number)).toBe(ip);
    }
  });
});

describe('parseCidrInput', () => {
  it('reads CIDR, spaced netmask, slash netmask and hex netmask alike', () => {
    expect(parsed('10.0.0.5/24').prefix).toBe(24);
    expect(parsed('10.0.0.5 255.255.255.0').prefix).toBe(24);
    expect(parsed('10.0.0.5/255.255.248.0').prefix).toBe(21);
    expect(parsed('10.0.0.5/0xffffff00').prefix).toBe(24);
    expect(parsed('10.0.0.5/ffffff00').prefix).toBe(24);
  });

  it('flags a bare address instead of guessing silently', () => {
    const bare = parsed('10.0.0.5');
    expect(bare.prefix).toBe(24);
    expect(bare.assumedPrefix).toBe(true);
    expect(parsed('10.0.0.5/24').assumedPrefix).toBe(false);
  });

  it('honours a caller-supplied default prefix for a bare address', () => {
    expect(parsed('10.0.0.5', 16).prefix).toBe(16);
  });

  it('normalises the address it echoes back', () => {
    const value = parsed('  10.0.0.5/24  ');
    expect(value.ip).toBe('10.0.0.5');
    expect(value.mask).toBe('255.255.255.0');
    expect(value.wildcard).toBe('0.0.0.255');
  });

  it('reports a specific reason for each kind of bad input', () => {
    expect(parseError('')).toBe('ERR_EMPTY');
    expect(parseError('   ')).toBe('ERR_EMPTY');
    expect(parseError('10.0.0.256/24')).toBe('ERR_ADDRESS');
    expect(parseError('garbage')).toBe('ERR_ADDRESS');
    expect(parseError('10.0.0.5/33')).toBe('ERR_PREFIX');
    expect(parseError('10.0.0.5/255.0.255.0')).toBe('ERR_PREFIX');
    expect(parseError('10.0.0.256 255.255.255.0')).toBe('ERR_ADDRESS');
    // Two prefix tokens is a format problem, reported as such.
    expect(parseError('10.0.0.5/24/25')).toBe('ERR_FORMAT');
    // Three whitespace-separated tokens likewise.
    expect(parseError('10.0.0.5/24 extra address')).toBe('ERR_FORMAT');
  });

  it('never throws, whatever it is handed', () => {
    expect(() => parseCidrInput('...')).not.toThrow();
    expect(() => parseCidrInput('/')).not.toThrow();
    expect(parseCidrInput('/').ok).toBe(false);
  });
});

describe('prefixToMask / maskToPrefix', () => {
  it('converts common prefix lengths to dotted netmasks', () => {
    expect(prefixToMask(0)).toBe('0.0.0.0');
    expect(prefixToMask(8)).toBe('255.0.0.0');
    expect(prefixToMask(16)).toBe('255.255.0.0');
    expect(prefixToMask(24)).toBe('255.255.255.0');
    expect(prefixToMask(30)).toBe('255.255.255.252');
    expect(prefixToMask(32)).toBe('255.255.255.255');
  });

  it('returns an empty string for an out-of-range prefix', () => {
    expect(prefixToMask(33)).toBe('');
    expect(prefixToMask(-1)).toBe('');
    expect(prefixToMask(24.5)).toBe('');
  });

  it('round-trips every prefix length through the netmask', () => {
    for (let prefix = 0; prefix <= 32; prefix += 1) {
      expect(maskToPrefix(prefixToMask(prefix))).toBe(prefix);
    }
  });

  it('rejects a non-contiguous netmask', () => {
    expect(maskToPrefix('255.0.255.0')).toBe(-1);
    expect(maskToPrefix('255.255.255.1')).toBe(-1);
    expect(maskToPrefix('nonsense')).toBe(-1);
  });
});

describe('computeSubnet', () => {
  it('describes a /24', () => {
    const subnet = computeSubnet('10.0.0.5', 24);
    expect(subnet).not.toBeNull();
    expect(subnet?.network).toBe('10.0.0.0');
    expect(subnet?.broadcast).toBe('10.0.0.255');
    expect(subnet?.firstHost).toBe('10.0.0.1');
    expect(subnet?.lastHost).toBe('10.0.0.254');
    expect(subnet?.total).toBe(256);
    expect(subnet?.usable).toBe(254);
    expect(subnet?.cidr).toBe('10.0.0.5/24');
  });

  it('describes a /16', () => {
    const subnet = computeSubnet('172.20.13.7', 16);
    expect(subnet?.network).toBe('172.20.0.0');
    expect(subnet?.broadcast).toBe('172.20.255.255');
    expect(subnet?.firstHost).toBe('172.20.0.1');
    expect(subnet?.lastHost).toBe('172.20.255.254');
    expect(subnet?.total).toBe(65536);
    expect(subnet?.usable).toBe(65534);
    expect(subnet?.mask).toBe('255.255.0.0');
    expect(subnet?.wildcard).toBe('0.0.255.255');
    expect(subnet?.binaryMask).toBe('11111111.11111111.00000000.00000000');
    expect(subnet?.binaryNetwork).toBe('10101100.00010100.00000000.00000000');
  });

  it('describes a /30', () => {
    const subnet = computeSubnet('192.168.4.6', 30);
    expect(subnet?.network).toBe('192.168.4.4');
    expect(subnet?.broadcast).toBe('192.168.4.7');
    expect(subnet?.firstHost).toBe('192.168.4.5');
    expect(subnet?.lastHost).toBe('192.168.4.6');
    expect(subnet?.total).toBe(4);
    expect(subnet?.usable).toBe(2);
    expect(subnet?.isPointToPoint).toBe(false);
    expect(subnet?.isSingleHost).toBe(false);
  });

  it('treats a /31 as an RFC 3021 link with 2 usable addresses', () => {
    const subnet = computeSubnet('192.168.4.5', 31);
    expect(subnet?.network).toBe('192.168.4.4');
    expect(subnet?.broadcast).toBe('192.168.4.5');
    expect(subnet?.firstHost).toBe('192.168.4.4');
    expect(subnet?.lastHost).toBe('192.168.4.5');
    expect(subnet?.usable).toBe(2);
    expect(subnet?.total).toBe(2);
    expect(subnet?.isPointToPoint).toBe(true);
    // In a /31 both addresses are hosts, so neither is "the network address"
    // in the sense that would make it unusable.
    expect(subnet?.isNetworkAddress).toBe(false);
  });

  it('treats a /32 as a single host', () => {
    const subnet = computeSubnet('203.0.113.9', 32);
    expect(subnet?.network).toBe('203.0.113.9');
    expect(subnet?.firstHost).toBe('203.0.113.9');
    expect(subnet?.lastHost).toBe('203.0.113.9');
    expect(subnet?.usable).toBe(1);
    expect(subnet?.total).toBe(1);
    expect(subnet?.isSingleHost).toBe(true);
  });

  it('flags whether the typed address is the network or broadcast address', () => {
    expect(computeSubnet('10.0.0.0', 24)?.isNetworkAddress).toBe(true);
    expect(computeSubnet('10.0.0.5', 24)?.isNetworkAddress).toBe(false);
    expect(computeSubnet('10.0.0.255', 24)?.isBroadcastAddress).toBe(true);
    expect(computeSubnet('10.0.0.5', 24)?.isBroadcastAddress).toBe(false);
  });

  it('returns null for an address or prefix it cannot use', () => {
    expect(computeSubnet('10.0.0.256', 24)).toBeNull();
    expect(computeSubnet('10.0.0.5', 33)).toBeNull();
    expect(computeSubnet('10.0.0.5', 24.5)).toBeNull();
  });
});

describe('ipClass', () => {
  it('names the class across every boundary', () => {
    expect(ipClass('1.0.0.1')).toBe('A');
    expect(ipClass('126.255.255.254')).toBe('A');
    expect(ipClass('127.0.0.1')).toBe('A');
    expect(ipClass('128.0.0.1')).toBe('B');
    expect(ipClass('191.255.255.255')).toBe('B');
    expect(ipClass('192.0.0.1')).toBe('C');
    expect(ipClass('223.255.255.255')).toBe('C');
    expect(ipClass('224.0.0.1')).toBe('D');
    expect(ipClass('239.255.255.255')).toBe('D');
    expect(ipClass('240.0.0.1')).toBe('E');
    expect(ipClass('255.255.255.255')).toBe('E');
  });
});

describe('describeScope', () => {
  it('classifies the private ranges, including 172.16/12', () => {
    expect(describeScope('10.0.0.1').kind).toBe('private');
    expect(describeScope('10.255.255.254').kind).toBe('private');
    expect(describeScope('172.16.0.1').kind).toBe('private');
    expect(describeScope('172.31.255.254').kind).toBe('private');
    expect(describeScope('192.168.1.1').kind).toBe('private');
  });

  it('does not mistake the public neighbours of 172.16/12 for private', () => {
    expect(describeScope('172.15.255.255').kind).toBe('public');
    expect(describeScope('172.32.0.1').kind).toBe('public');
    expect(describeScope('192.169.1.1').kind).toBe('public');
  });

  it('classifies loopback, link-local and multicast', () => {
    expect(describeScope('127.0.0.1').kind).toBe('loopback');
    expect(describeScope('169.254.10.20').kind).toBe('linkLocal');
    expect(describeScope('239.1.1.1').kind).toBe('multicast');
    expect(describeScope('224.0.0.1').kind).toBe('multicast');
  });

  it('keeps CGNAT 100.64/10 apart from the neighbouring public space', () => {
    expect(describeScope('100.64.0.1').kind).toBe('cgnat');
    expect(describeScope('100.127.255.254').kind).toBe('cgnat');
    expect(describeScope('100.63.255.255').kind).toBe('public');
    expect(describeScope('100.128.0.1').kind).toBe('public');
  });

  it('classifies documentation, benchmarking and reserved space', () => {
    expect(describeScope('192.0.2.5').kind).toBe('documentation');
    expect(describeScope('198.51.100.5').kind).toBe('documentation');
    expect(describeScope('203.0.113.5').kind).toBe('documentation');
    expect(describeScope('198.19.0.1').kind).toBe('benchmarking');
    expect(describeScope('240.0.0.1').kind).toBe('reserved');
    expect(describeScope('0.0.0.0').kind).toBe('reserved');
    expect(describeScope('255.255.255.255').kind).toBe('broadcast');
    expect(describeScope('8.8.8.8').kind).toBe('public');
  });

  it('returns a translation key for every scope it reports', () => {
    expect(describeScope('10.0.0.1').key).toBe('SCOPE_PRIVATE');
    expect(describeScope('100.64.0.1').key).toBe('SCOPE_CGNAT');
    expect(describeScope('203.0.113.5').key).toBe('SCOPE_DOCUMENTATION');
    expect(describeScope('8.8.8.8').key).toBe('SCOPE_PUBLIC');
  });
});

describe('binaryString', () => {
  it('writes the address as four dotted octets of bits', () => {
    expect(binaryString('192.168.1.0')).toBe('11000000.10101000.00000001.00000000');
    expect(binaryString('255.255.255.0')).toBe('11111111.11111111.11111111.00000000');
    expect(binaryString('0.0.0.0')).toBe('00000000.00000000.00000000.00000000');
  });

  it('returns an empty string for an invalid address', () => {
    expect(binaryString('999.1.1.1')).toBe('');
  });
});

describe('splitSubnets', () => {
  it('splits a /24 into four /26s', () => {
    const split = splitSubnets('192.168.1.0', 24, 26);
    expect(split.ok).toBe(true);
    expect(split.total).toBe(4);
    expect(split.slices.length).toBe(4);
    expect(split.truncated).toBe(false);
    expect(split.slices[0].network).toBe('192.168.1.0');
    expect(split.slices[0].broadcast).toBe('192.168.1.63');
    expect(split.slices[0].firstHost).toBe('192.168.1.1');
    expect(split.slices[0].lastHost).toBe('192.168.1.62');
    expect(split.slices[0].usable).toBe(62);
    expect(split.slices[1].network).toBe('192.168.1.64');
    expect(split.slices[3].network).toBe('192.168.1.192');
    expect(split.slices[3].broadcast).toBe('192.168.1.255');
  });

  it('reports the true count while rendering only the first `limit` rows', () => {
    // 10/8 holds 4,194,304 /30s; 512 of them cover the first 2,048 addresses.
    const split = splitSubnets('10.0.0.0', 8, 30, 512);
    expect(split.total).toBe(4194304);
    expect(split.slices.length).toBe(512);
    expect(split.truncated).toBe(true);
    expect(split.slices[0].network).toBe('10.0.0.0');
    expect(split.slices[511].network).toBe('10.0.7.252');
    expect(split.slices[511].broadcast).toBe('10.0.7.255');

    // 10/8 holds 262,144 /26s; slice 511 is the 512th, at 10.0.127.192/26.
    const capped = splitSubnets('10.0.0.0', 8, 26, 512);
    expect(capped.total).toBe(262144);
    expect(capped.slices.length).toBe(512);
    expect(capped.truncated).toBe(true);
    expect(capped.slices[511].network).toBe('10.0.127.192');
    expect(capped.slices[511].broadcast).toBe('10.0.127.255');
  });

  it('does not claim truncation when every slice fits', () => {
    const split = splitSubnets('10.0.0.0', 8, 16, 512);
    expect(split.total).toBe(256);
    expect(split.slices.length).toBe(256);
    expect(split.truncated).toBe(false);
    expect(split.slices[255].network).toBe('10.255.0.0');
  });

  it('aligns the slices to the network of the subnet it was given', () => {
    // 10.0.0.130/25 is inside 10.0.0.128/25, so the split starts at .128.
    const split = splitSubnets('10.0.0.130', 25, 27);
    expect(split.total).toBe(4);
    expect(split.slices[0].network).toBe('10.0.0.128');
    expect(split.slices[3].network).toBe('10.0.0.224');
  });

  it('produces /31 slices with two usable addresses each', () => {
    const split = splitSubnets('192.168.4.4', 30, 31);
    expect(split.total).toBe(2);
    expect(split.slices[0].network).toBe('192.168.4.4');
    expect(split.slices[0].broadcast).toBe('192.168.4.5');
    expect(split.slices[0].usable).toBe(2);
    expect(split.slices[0].firstHost).toBe('192.168.4.4');
    expect(split.slices[0].lastHost).toBe('192.168.4.5');
    expect(split.slices[1].network).toBe('192.168.4.6');
    expect(split.slices[1].firstHost).toBe('192.168.4.6');
    expect(split.slices[1].lastHost).toBe('192.168.4.7');
  });

  it('refuses a prefix that is not longer than the current one', () => {
    expect(splitSubnets('192.168.1.0', 24, 24).ok).toBe(false);
    expect(splitSubnets('192.168.1.0', 24, 20).ok).toBe(false);
    expect(splitSubnets('192.168.1.0', 24, 33).ok).toBe(false);
    expect(splitSubnets('192.168.1.0', 24, 23).error).toBe('ERR_SPLIT_PREFIX');
    expect(splitSubnets('bad', 24, 26).error).toBe('ERR_SPLIT_NO_SUBNET');
  });
});

describe('splitOptions', () => {
  it('offers every prefix from current + 1 up to /30', () => {
    const options = splitOptions(24);
    expect(options.length).toBe(6);
    expect(options[0]).toEqual({ prefix: 25, total: 2 });
    expect(options[5]).toEqual({ prefix: 30, total: 64 });
  });

  it('offers nothing when the subnet cannot be divided further', () => {
    expect(splitOptions(30)).toEqual([]);
    expect(splitOptions(31)).toEqual([]);
    expect(splitOptions(32)).toEqual([]);
  });
});

describe('formatCount', () => {
  it('groups thousands', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(254)).toBe('254');
    expect(formatCount(65536)).toBe('65,536');
    expect(formatCount(16777216)).toBe('16,777,216');
  });

  it('falls back to zero for a value that is not a finite number', () => {
    expect(formatCount(Number.NaN)).toBe('0');
    expect(formatCount(Number.POSITIVE_INFINITY)).toBe('0');
  });
});
