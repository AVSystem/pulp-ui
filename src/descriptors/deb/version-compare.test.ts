import { describe, expect, it } from 'vitest';
import { compareDebianVersions } from './version-compare';

// The order of Debian Policy 5.6.12: an epoch, then the upstream version, then
// the Debian revision, each part compared alternately by its non-digit and its
// digit runs.

// Each pair is in ascending order.
const ASCENDING: [string, string][] = [
  ['1.0', '1.0-1'],
  ['1.9', '1.10'],
  ['1.0~rc1', '1.0'],
  ['1:9.9', '2:0.1'],
  ['2.0', '1:0.1'],
  ['1.0-1', '1.0-2'],
  ['1.0-9', '1.0-10'],
  ['1.0a', '1.0+'],
  ['1.0~rc1', '1.0~rc2'],
  ['1.0~~', '1.0~'],
  ['1.0-1~bpo1', '1.0-1'],
  ['1.0+dfsg', '1.0+dfsg1'],
  ['1.0', '1.0.1'],
  ['1.99999999999999999999', '1.100000000000000000000'],
  ['1.0-1.1', '1.0-1.2'],
  ['1.0-1', '1.0-1+b1'],
];

describe('Unit: compareDebianVersions', { tags: ['unit'] }, () => {
  it.each(ASCENDING)('puts %s before %s', (lower, higher) => {
    expect(compareDebianVersions(lower, higher)).toBeLessThan(0);
    expect(compareDebianVersions(higher, lower)).toBeGreaterThan(0);
  });

  it('orders ~~, ~~a, ~, the empty text and a as the policy says', () => {
    const shuffled = ['a', '~', '', '~~a', '~~'];

    expect(
      [...shuffled].sort((first, second) =>
        compareDebianVersions(first, second),
      ),
    ).toEqual(['~~', '~~a', '~', '', 'a']);
  });

  it('compares epochs as numbers, and takes a missing epoch as zero', () => {
    expect(compareDebianVersions('10:1.0', '9:9.0')).toBeGreaterThan(0);
    expect(compareDebianVersions('0:1.0', '1.0')).toBe(0);
    expect(compareDebianVersions('1:0', '1.0')).toBeGreaterThan(0);
  });

  it('takes a missing revision as an empty one, which is the revision 0', () => {
    expect(compareDebianVersions('1.0', '1.0-0')).toBe(0);
    expect(compareDebianVersions('1.0-', '1.0')).toBe(0);
    expect(compareDebianVersions('1.0', '1.0-0.1')).toBeLessThan(0);
  });

  it('takes the revision after the last hyphen, so the upstream version may hold hyphens', () => {
    expect(compareDebianVersions('1.0-1-1', '1.0-1-2')).toBeLessThan(0);
    expect(compareDebianVersions('1.0-2-1', '1.0-10-1')).toBeLessThan(0);
    expect(compareDebianVersions('1.0-1-1', '1.0-1')).toBeGreaterThan(0);
  });

  it('compares long digit runs without overflow and ignores leading zeros', () => {
    expect(
      compareDebianVersions(
        '1.123456789012345678901234567890',
        '1.123456789012345678901234567891',
      ),
    ).toBeLessThan(0);
    expect(compareDebianVersions('1.007', '1.7')).toBe(0);
    expect(compareDebianVersions('1.0', '1.00')).toBe(0);
  });

  it('is zero for the same text and antisymmetric', () => {
    for (const [lower, higher] of ASCENDING) {
      expect(compareDebianVersions(lower, lower)).toBe(0);
      expect(
        Math.sign(compareDebianVersions(lower, higher)) +
          Math.sign(compareDebianVersions(higher, lower)),
      ).toBe(0);
    }
  });

  it('is transitive over the pairs of the table', () => {
    const texts = Array.from(new Set(ASCENDING.flat()));
    const sorted = [...texts].sort(compareDebianVersions);

    for (let first = 0; first < sorted.length; first += 1) {
      for (let second = first + 1; second < sorted.length; second += 1) {
        expect(
          compareDebianVersions(
            sorted[first] as string,
            sorted[second] as string,
          ),
        ).toBeLessThanOrEqual(0);
      }
    }
  });
});
