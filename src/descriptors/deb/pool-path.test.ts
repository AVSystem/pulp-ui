import { describe, expect, it } from 'vitest';
import { poolPath } from './pool-path';

// Where an apt publication puts a package file: the pool directory of its
// component, a prefix directory, the source name and the file name.

const SHA = 'abcdef0123456789'.repeat(4);

const smoke = {
  package: 'avs-smoke',
  sha256: SHA,
  relative_path: 'avs-smoke_1.0_all.deb',
};

describe(
  'Unit: the published path of a deb package',
  { tags: ['unit'] },
  () => {
    it('puts a package of the default layout under its first letter', () => {
      expect(poolPath(smoke, 'main', 'nested_alphabetically')).toBe(
        'pool/main/a/avs-smoke/avs-smoke_1.0_all.deb',
      );
    });

    it('takes the default layout for a publication that recorded none', () => {
      expect(poolPath(smoke, 'main', null)).toBe(
        'pool/main/a/avs-smoke/avs-smoke_1.0_all.deb',
      );
      expect(poolPath(smoke, 'main', undefined)).toBe(
        'pool/main/a/avs-smoke/avs-smoke_1.0_all.deb',
      );
    });

    it('uses the first four characters as the prefix of a name that starts with lib', () => {
      expect(
        poolPath(
          {
            ...smoke,
            package: 'libfoo1',
            relative_path: 'libfoo1_2_amd64.deb',
          },
          'main',
          'nested_alphabetically',
        ),
      ).toBe('pool/main/libf/libfoo1/libfoo1_2_amd64.deb');
    });

    it('names the directory after the source, without the version suffix', () => {
      expect(
        poolPath(
          { ...smoke, package: 'foo-doc', source: 'foo (1.2-3)' },
          'main',
          'nested_alphabetically',
        ),
      ).toBe('pool/main/f/foo/avs-smoke_1.0_all.deb');
      expect(
        poolPath(
          { ...smoke, package: 'libbar-dev', source: 'libbar' },
          'contrib',
          'nested_alphabetically',
        ),
      ).toBe('pool/contrib/libb/libbar/avs-smoke_1.0_all.deb');
    });

    it('falls back to the package name for an empty or missing source', () => {
      for (const source of [undefined, null, '']) {
        expect(poolPath({ ...smoke, source }, 'main', null)).toBe(
          'pool/main/a/avs-smoke/avs-smoke_1.0_all.deb',
        );
      }
    });

    it('uses only the last segment of a relative path with directories', () => {
      expect(
        poolPath(
          {
            ...smoke,
            relative_path: 'pool/main/a/avs-smoke/avs-smoke_1.0_all.deb',
          },
          'main',
          'nested_alphabetically',
        ),
      ).toBe('pool/main/a/avs-smoke/avs-smoke_1.0_all.deb');
    });

    it.each(['nested_by_digest', 'nested_by_both'])(
      'puts the file under by-digest with the first six characters of the digest for %s',
      (layout) => {
        expect(poolPath(smoke, 'main', layout)).toBe(
          'pool/main/a/avs-smoke/by-digest/abcdef-avs-smoke_1.0_all.deb',
        );
      },
    );

    it('has no path by digest for a package without a digest', () => {
      expect(
        poolPath({ ...smoke, sha256: null }, 'main', 'nested_by_digest'),
      ).toBeNull();
      expect(
        poolPath({ ...smoke, sha256: '' }, 'main', 'nested_by_both'),
      ).toBeNull();
    });

    it('puts a simple publication under the component all', () => {
      expect(poolPath(smoke, 'all', 'nested_alphabetically')).toBe(
        'pool/all/a/avs-smoke/avs-smoke_1.0_all.deb',
      );
      expect(poolPath(smoke, 'all', 'nested_by_digest')).toBe(
        'pool/all/a/avs-smoke/by-digest/abcdef-avs-smoke_1.0_all.deb',
      );
    });

    it('has no path for a package with no name or no file name', () => {
      expect(poolPath({ ...smoke, package: '' }, 'main', null)).toBeNull();
      expect(
        poolPath({ ...smoke, relative_path: '' }, 'main', null),
      ).toBeNull();
      expect(
        poolPath({ ...smoke, relative_path: 'dir/' }, 'main', null),
      ).toBeNull();
    });
  },
);
