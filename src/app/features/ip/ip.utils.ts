/**
 * Pure address helpers for the IP lookup page — no Angular imports, so the
 * range checks are unit-tested without a browser.
 */

/** Parses a dotted-quad IPv4 address into octets, or `null` if malformed. */
function parseIpv4(address: string): number[] | null {
  const parts = address.split('.');
  if (parts.length !== 4) {
    return null;
  }

  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  return octets.every((value) => Number.isInteger(value) && value >= 0 && value <= 255)
    ? octets
    : null;
}

/**
 * Whether an address is unreachable from the public internet, so the lookup
 * clearly ran behind a router or a carrier-grade NAT instead of reporting the
 * connection's real public address.
 *
 * Covers the RFC 1918 blocks, loopback, link-local (APIPA), the RFC 6598
 * carrier-grade NAT range, and the IPv6 loopback, unique-local and
 * link-local prefixes.
 */
export function isPrivateAddress(address: string): boolean {
  const value = address.trim().toLowerCase();
  if (!value || value === 'n/a') {
    return false;
  }

  const octets = parseIpv4(value);
  if (octets) {
    const [first, second] = octets;
    if (first === 0 || first === 10 || first === 127) {
      return true;
    }
    if (first === 172 && second >= 16 && second <= 31) {
      return true;
    }
    if (first === 192 && second === 168) {
      return true;
    }
    if (first === 169 && second === 254) {
      return true;
    }
    // 100.64.0.0/10 — shared address space used by carrier-grade NAT.
    return first === 100 && second >= 64 && second <= 127;
  }

  if (!value.includes(':')) {
    return false;
  }

  // An IPv4-mapped address carries a dotted quad at the end.
  const mapped = value.split(':').at(-1);
  if (mapped?.includes('.')) {
    return isPrivateAddress(mapped);
  }

  if (value === '::' || value === '::1') {
    return true;
  }
  if (/^f[cd][0-9a-f]{0,2}:/.test(value)) {
    return true;
  }
  return /^fe[89ab][0-9a-f]?:/.test(value);
}
