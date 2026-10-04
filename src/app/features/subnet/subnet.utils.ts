/**
 * IPv4 subnet arithmetic. Pure functions only — no Angular imports — so the
 * whole calculator can be unit tested without a browser.
 *
 * Every 32-bit address is handled as an **unsigned** integer (0 … 4294967295).
 * JavaScript bitwise operators coerce to signed int32, so the results are
 * always normalised with `>>> 0` before they leave a function here.
 */

/** Longest prefix a netmask can express. */
const MAX_PREFIX = 32;

/** Shortest prefix this tool will present as a subnet (below /0 is meaningless). */
const MIN_PREFIX = 0;

/** Human-facing names for the address ranges the calculator classifies. */
export type ScopeKind =
  | 'private'
  | 'public'
  | 'loopback'
  | 'linkLocal'
  | 'cgnat'
  | 'multicast'
  | 'reserved'
  | 'documentation'
  | 'benchmarking'
  | 'broadcast';

/** Address scope plus the translation key that names it. */
export interface ScopeInfo {
  readonly kind: ScopeKind;
  /** `SUBNET.` sub-key, e.g. `SCOPE_PRIVATE`. */
  readonly key: string;
}

/** Legacy classful network class, derived from the leading bits. */
export type IpClass = 'A' | 'B' | 'C' | 'D' | 'E';

/** A successfully parsed `address/prefix` pair. */
export interface ParsedCidr {
  /** The address as typed, e.g. `10.0.0.5`. */
  readonly ip: string;
  /** Unsigned 32-bit value of that address. */
  readonly ipInt: number;
  /** Effective prefix length, 0 … 32. */
  readonly prefix: number;
  readonly mask: string;
  readonly wildcard: string;
  /** True when the user typed a bare address and the default prefix was used. */
  readonly assumedPrefix: boolean;
}

/** Parse outcome: either a value or a specific reason it was rejected. */
export type CidrParseResult =
  | { readonly ok: true; readonly value: ParsedCidr }
  | { readonly ok: false; readonly error: string };

/** Everything the results panel needs for one subnet. */
export interface SubnetInfo {
  readonly ip: string;
  /** Address as typed, echoed back with the effective prefix. */
  readonly cidr: string;
  readonly prefix: number;
  readonly network: string;
  readonly broadcast: string;
  readonly firstHost: string;
  readonly lastHost: string;
  readonly mask: string;
  readonly wildcard: string;
  readonly total: number;
  readonly usable: number;
  readonly ipClass: IpClass;
  readonly scope: ScopeInfo;
  readonly binaryNetwork: string;
  readonly binaryMask: string;
  /** `/32` — one address that is the host. */
  readonly isSingleHost: boolean;
  /** `/31` — RFC 3021 point-to-point pair, both addresses usable. */
  readonly isPointToPoint: boolean;
  /** True when the typed address is the subnet's network address. */
  readonly isNetworkAddress: boolean;
  /** True when the typed address is the subnet's broadcast address. */
  readonly isBroadcastAddress: boolean;
}

/** One row of the "split into subnets" table. */
export interface SubnetSlice {
  readonly prefix: number;
  readonly network: string;
  readonly broadcast: string;
  readonly firstHost: string;
  readonly lastHost: string;
  /** Addresses in the slice including network and broadcast. */
  readonly total: number;
  /** Assignable addresses — 2 on a `/31`, 1 on a `/32`, otherwise total − 2. */
  readonly usable: number;
}

/** Result of splitting a subnet, with the true count kept separately. */
export interface SubnetSplit {
  readonly ok: boolean;
  readonly error?: string;
  /** Every slice, or the first `limit` of them when `limit` is set. */
  readonly slices: readonly SubnetSlice[];
  /** How many slices exist in total, whether or not they were all built. */
  readonly total: number;
  readonly truncated: boolean;
}

/** Prefix choices a subnet can actually be divided into. */
export interface SplitOption {
  readonly prefix: number;
  /** How many subnets that prefix would produce. */
  readonly total: number;
}

/** Join the 32 binary digits into the dotted four-octet form. */
function groupBinary(bits: string): string {
  return `${bits.slice(0, 8)}.${bits.slice(8, 16)}.${bits.slice(16, 24)}.${bits.slice(24, 32)}`;
}

/**
 * Parse strict dotted-decimal IPv4. Rejects empty input, partial addresses,
 * leading/trailing separators, non-numeric octets, `+`/`-` signs and any
 * octet above 255. Leading zeros are accepted (`010.0.0.1`).
 */
export function parseIpv4(text: string): number | null {
  if (typeof text !== 'string') {
    return null;
  }

  const parts = text.trim().split('.');
  if (parts.length !== 4) {
    return null;
  }

  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (octet > 255) {
      return null;
    }
    // `<< 8` returns a signed int32; `>>> 0` keeps it unsigned.
    value = ((value << 8) | octet) >>> 0;
  }

  return value;
}

/** True when `text` is a dotted-decimal IPv4 address. */
export function isValidIpv4(text: string): boolean {
  return parseIpv4(text) !== null;
}

/** Unsigned 32-bit value of a dotted-decimal address, or `null` if invalid. */
export function ipToInt(ip: string): number | null {
  return parseIpv4(ip);
}

/** Dotted-decimal form of an unsigned 32-bit value. */
export function intToIp(value: number): string {
  const n = value >>> 0;
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff].join('.');
}

/** Dotted netmask for a prefix length, e.g. 24 → `255.255.255.0`. */
export function prefixToMask(prefix: number): string {
  if (!Number.isInteger(prefix) || prefix < MIN_PREFIX || prefix > MAX_PREFIX) {
    return '';
  }
  const bits = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return intToIp(bits);
}

/**
 * Prefix length for a netmask. Returns `-1` when the mask is invalid or its
 * one-bits are not contiguous (`255.0.255.0`).
 */
export function maskToPrefix(mask: string): number {
  const value = parseIpv4(mask);
  if (value === null) {
    return -1;
  }

  // ~value & (value + 1) isolates the lowest zero bit: only an all-ones
  // run followed by an all-zeros run leaves exactly one such bit.
  const inverted = ~value >>> 0;
  if ((inverted & (inverted + 1)) !== 0) {
    return -1;
  }

  let prefix = 0;
  for (let bit = 31; bit >= 0; bit -= 1) {
    if (((value >>> bit) & 1) === 1) {
      prefix += 1;
    } else {
      break;
    }
  }
  return prefix;
}

/**
 * Read the prefix written after the `/`.
 *
 * Accepts a prefix length (`24`), a dotted netmask (`255.255.255.0`) and a
 * hex netmask (`0xffffff00`, `ffffff00`, `0XFFFFFF00`). Returns `-1` when the
 * text is none of those or the netmask has non-contiguous one-bits.
 */
function parsePrefixText(text: string): number {
  if (/^\d{1,3}$/.test(text)) {
    const prefix = Number(text);
    return prefix >= MIN_PREFIX && prefix <= MAX_PREFIX ? prefix : -1;
  }

  if (/^0[xX][0-9a-fA-F]{1,8}$/.test(text) || /^[0-9a-fA-F]{1,8}$/.test(text)) {
    const hex = text.replace(/^0[xX]/, '');
    const value = Number.parseInt(hex, 16) >>> 0;
    return maskToPrefix(intToIp(value));
  }

  return maskToPrefix(text);
}

/**
 * Parse anything the input box accepts:
 *
 * - `10.0.0.5/24` — CIDR
 * - `10.0.0.5 255.255.255.0` — address and netmask, whitespace separated
 * - `10.0.0.5/255.255.255.0` — address and dotted netmask
 * - `10.0.0.5/0xffffff00` — address and hex netmask
 * - `10.0.0.5` — bare address; `defaultPrefix` applies and is flagged
 *
 * Never throws: bad input comes back as `{ ok: false, error }` carrying a
 * stable `SUBNET.ERR_*` translation key.
 */
export function parseCidrInput(input: string, defaultPrefix = 24): CidrParseResult {
  const text = typeof input === 'string' ? input.trim() : '';
  if (!text) {
    return { ok: false, error: 'ERR_EMPTY' };
  }

  // `10.0.0.5 255.255.255.0` is the only accepted form with a space in it.
  const chunks = text.split(/\s+/);
  if (chunks.length > 2) {
    return { ok: false, error: 'ERR_FORMAT' };
  }

  let address: string;
  let prefix: number;
  let assumedPrefix = false;

  if (chunks.length === 2) {
    address = chunks[0];
    prefix = parsePrefixText(chunks[1]);
  } else {
    const segments = chunks[0].split('/');
    if (segments.length === 1) {
      // A bare address: the tool is explicit about the prefix it assumes.
      address = segments[0];
      prefix = defaultPrefix;
      assumedPrefix = true;
    } else if (segments.length === 2) {
      address = segments[0];
      prefix = parsePrefixText(segments[1]);
    } else {
      return { ok: false, error: 'ERR_FORMAT' };
    }
  }

  const ipInt = parseIpv4(address);
  if (ipInt === null) {
    return { ok: false, error: 'ERR_ADDRESS' };
  }

  if (prefix < MIN_PREFIX || prefix > MAX_PREFIX) {
    return { ok: false, error: 'ERR_PREFIX' };
  }

  const maskInt = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;

  return {
    ok: true,
    value: {
      ip: address.trim(),
      ipInt,
      prefix,
      mask: intToIp(maskInt),
      wildcard: intToIp(~maskInt >>> 0),
      assumedPrefix,
    },
  };
}

/**
 * Address scope of a single address. CGNAT (`100.64.0.0/10`) and the
 * documentation ranges are tested before the classful ranges they sit inside
 * so the more specific label wins.
 */
export function describeScope(ip: string): ScopeInfo {
  const value = parseIpv4(ip);
  if (value === null) {
    return { kind: 'reserved', key: 'SCOPE_RESERVED' };
  }

  const inRange = (base: string, prefix: number): boolean => {
    const baseInt = parseIpv4(base);
    if (baseInt === null) {
      return false;
    }
    const mask = (0xffffffff << (32 - prefix)) >>> 0;
    return (value & mask) >>> 0 === (baseInt & mask) >>> 0;
  };

  // Ordered: the narrower ranges come before the classful blocks they sit
  // inside (CGNAT sits inside 100/8, the documentation blocks inside the
  // public space), so the first match is also the most specific one.
  const ranges: readonly [string, number, ScopeKind, string][] = [
    ['0.0.0.0', 8, 'reserved', 'SCOPE_THIS_NETWORK'],
    ['10.0.0.0', 8, 'private', 'SCOPE_PRIVATE'],
    ['100.64.0.0', 10, 'cgnat', 'SCOPE_CGNAT'],
    ['127.0.0.0', 8, 'loopback', 'SCOPE_LOOPBACK'],
    ['169.254.0.0', 16, 'linkLocal', 'SCOPE_LINK_LOCAL'],
    ['172.16.0.0', 12, 'private', 'SCOPE_PRIVATE'],
    ['192.0.0.0', 24, 'reserved', 'SCOPE_PROTOCOL_ASSIGNMENT'],
    ['192.0.2.0', 24, 'documentation', 'SCOPE_DOCUMENTATION'],
    ['192.88.99.0', 24, 'reserved', 'SCOPE_SIX_TO_FOUR'],
    ['192.168.0.0', 16, 'private', 'SCOPE_PRIVATE'],
    ['198.18.0.0', 15, 'benchmarking', 'SCOPE_BENCHMARKING'],
    ['198.51.100.0', 24, 'documentation', 'SCOPE_DOCUMENTATION'],
    ['203.0.113.0', 24, 'documentation', 'SCOPE_DOCUMENTATION'],
    ['224.0.0.0', 4, 'multicast', 'SCOPE_MULTICAST'],
  ];

  for (const [base, prefix, kind, key] of ranges) {
    if (inRange(base, prefix)) {
      return { kind, key };
    }
  }

  if (inRange('240.0.0.0', 4)) {
    return value === 0xffffffff
      ? { kind: 'broadcast', key: 'SCOPE_LIMITED_BROADCAST' }
      : { kind: 'reserved', key: 'SCOPE_RESERVED' };
  }

  return { kind: 'public', key: 'SCOPE_PUBLIC' };
}

/**
 * Classful network class from the leading bits:
 * A `0xxxxxxx` (1–126), B `10xxxxxx` (128–191), C `110xxxxx` (192–223),
 * D `1110xxxx` (224–239, multicast), E `1111xxxx` (240–255, reserved).
 */
export function ipClass(ip: string): IpClass {
  const value = parseIpv4(ip);
  if (value === null) {
    return 'E';
  }

  const first = (value >>> 24) & 0xff;
  if (first < 128) return 'A';
  if (first < 192) return 'B';
  if (first < 224) return 'C';
  if (first < 240) return 'D';
  return 'E';
}

/**
 * 32-bit binary form of an address, octets separated by dots:
 * `192.168.1.0` → `11000000.10101000.00000001.00000000`.
 */
export function binaryString(ip: string): string {
  const value = parseIpv4(ip);
  if (value === null) {
    return '';
  }
  return groupBinary(value.toString(2).padStart(32, '0'));
}

/**
 * Usable host addresses in a subnet, honouring the two special cases:
 * a `/31` is an RFC 3021 point-to-point link with 2 usable addresses, and a
 * `/32` is a single host.
 */
function usableHostCount(prefix: number): number {
  if (prefix >= 32) {
    return 1;
  }
  if (prefix === 31) {
    return 2;
  }
  return 2 ** (32 - prefix) - 2;
}

/**
 * Everything the results panel shows for one `address/prefix`. The address
 * itself may sit anywhere in the subnet; the network and broadcast addresses
 * are derived from the prefix, not from the typed address.
 */
export function computeSubnet(ip: string, prefix: number): SubnetInfo | null {
  const ipInt = parseIpv4(ip);
  if (ipInt === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    return null;
  }

  const maskInt = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const networkInt = (ipInt & maskInt) >>> 0;
  const broadcastInt = (networkInt | (~maskInt >>> 0)) >>> 0;
  const total = 2 ** (32 - prefix);
  const usable = usableHostCount(prefix);
  const isPointToPoint = prefix === 31;
  const isSingleHost = prefix === 32;

  // A /31 has no network or broadcast address to reserve: both ends of the
  // pair are assignable, so the range spans the whole subnet either way.
  const firstHostInt = isSingleHost || isPointToPoint ? networkInt : networkInt + 1;
  const lastHostInt = isSingleHost
    ? networkInt
    : isPointToPoint
      ? broadcastInt
      : broadcastInt - 1;

  const mask = intToIp(maskInt);

  return {
    ip,
    cidr: `${ip}/${prefix}`,
    prefix,
    network: intToIp(networkInt),
    broadcast: intToIp(broadcastInt),
    firstHost: intToIp(firstHostInt),
    lastHost: intToIp(lastHostInt),
    mask,
    wildcard: intToIp(~maskInt >>> 0),
    total,
    usable,
    ipClass: ipClass(ip),
    scope: describeScope(ip),
    binaryNetwork: groupBinary(networkInt.toString(2).padStart(32, '0')),
    binaryMask: groupBinary(maskInt.toString(2).padStart(32, '0')),
    isSingleHost,
    isPointToPoint,
    isNetworkAddress: ipInt === networkInt,
    isBroadcastAddress: ipInt === broadcastInt,
  };
}

/**
 * Divide `network/prefix` into subnets of `newPrefix`.
 *
 * `limit` caps how many rows are built (the UI passes 512 so a `/8 → /30`
 * split cannot freeze the tab) while `total` still reports the real count.
 */
export function splitSubnets(
  network: string,
  prefix: number,
  newPrefix: number,
  limit = Number.POSITIVE_INFINITY,
): SubnetSplit {
  const empty = { slices: [] as readonly SubnetSlice[], total: 0, truncated: false };

  const networkInt = parseIpv4(network);
  if (networkInt === null) {
    return { ok: false, error: 'ERR_SPLIT_NO_SUBNET', ...empty };
  }
  if (!Number.isInteger(newPrefix) || newPrefix <= prefix || newPrefix > MAX_PREFIX) {
    return { ok: false, error: 'ERR_SPLIT_PREFIX', ...empty };
  }

  const maskInt = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const base = (networkInt & maskInt) >>> 0;
  const total = 2 ** (newPrefix - prefix);
  const step = 2 ** (32 - newPrefix);
  const wanted = Math.min(total, Math.max(0, Math.floor(limit)));
  const slices: SubnetSlice[] = [];

  for (let index = 0; index < wanted; index += 1) {
    const startInt = (base + index * step) >>> 0;
    const endInt = (startInt + step - 1) >>> 0;
    const singleHost = newPrefix === 32;
    const pointToPoint = newPrefix === 31;

    slices.push({
      prefix: newPrefix,
      network: intToIp(startInt),
      broadcast: intToIp(endInt),
      firstHost: intToIp(singleHost || pointToPoint ? startInt : startInt + 1),
      lastHost: intToIp(singleHost ? startInt : pointToPoint ? endInt : endInt - 1),
      total: step,
      usable: usableHostCount(newPrefix),
    });
  }

  return { ok: true, slices, total, truncated: wanted < total };
}

/**
 * Prefix choices for the split panel: everything from `prefix + 1` up to
 * `/30`, each with the number of subnets it produces. Empty for a `/30` or
 * longer prefix, which cannot be divided further.
 */
export function splitOptions(prefix: number, maxPrefix = 30): readonly SplitOption[] {
  const options: SplitOption[] = [];
  for (let next = prefix + 1; next <= maxPrefix; next += 1) {
    options.push({ prefix: next, total: 2 ** (next - prefix) });
  }
  return options;
}

/** `1234` → `"1,234"`; defensive about values that are not finite numbers. */
export function formatCount(value: number): string {
  if (!Number.isFinite(value)) {
    return '0';
  }
  return Math.round(value).toLocaleString('en-AU');
}
