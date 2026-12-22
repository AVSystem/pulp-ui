import { describe, expect, it } from 'vitest';
import { dependencyNames } from './dependency-names';

describe('Unit: the names in a Depends field', { tags: ['unit'] }, () => {
  it('reduces constraints, qualifiers, architecture lists and alternatives to bare names', () => {
    expect(
      dependencyNames('libc6 (>= 2.34), foo | bar, baz:any, qux [amd64]'),
    ).toEqual(['libc6', 'foo', 'bar', 'baz', 'qux']);
  });

  it('drops build profiles and keeps the plus, dot and hyphen of a name', () => {
    expect(
      dependencyNames('libstdc++6 (>= 4.1), g++-12 <!nocheck>, python3.11'),
    ).toEqual(['libstdc++6', 'g++-12', 'python3.11']);
  });

  it('drops duplicates and keeps the first place of a name', () => {
    expect(dependencyNames('a, b, a (>= 1), c | b')).toEqual(['a', 'b', 'c']);
  });

  it('gives nothing for empty, blank or missing text', () => {
    expect(dependencyNames('')).toEqual([]);
    expect(dependencyNames('  ,  | , ')).toEqual([]);
    expect(dependencyNames(null)).toEqual([]);
    expect(dependencyNames(undefined)).toEqual([]);
  });

  it('keeps only the characters of a package name from hostile text', () => {
    const names = dependencyNames(
      '<script>alert(1)</script>, evil"name, <img src=x onerror=1>, ok-name',
    );

    expect(names).toContain('ok-name');
    for (const name of names) {
      expect(name).toMatch(/^[A-Za-z0-9][A-Za-z0-9+.-]*$/);
    }
  });

  it('splits lines as well as commas', () => {
    expect(dependencyNames('a,\n b\n, c')).toEqual(['a', 'b', 'c']);
  });
});
