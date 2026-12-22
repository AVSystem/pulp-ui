// @vitest-environment node
// Tests of the parameter resolvers of the crawler that need no server.
import { describe, expect, it } from 'vitest';
import { namedListOf, ordinaryFirst, versionNumberIn } from './params.ts';

describe('namedListOf', () => {
  it('finds the list of the plugin a repository or remote address belongs to', () => {
    expect(namedListOf('/file/repositories/:name/versions/:number')).toBe(
      'repositories/file/file/',
    );
    expect(namedListOf('/rpm/repositories/:name')).toBe(
      'repositories/rpm/rpm/',
    );
    expect(namedListOf('/python/remotes/:name/edit')).toBe(
      'remotes/python/python/',
    );
    expect(namedListOf('/deb/remotes/detail/:name')).toBe('remotes/deb/apt/');
  });

  it('finds the list of the plugin a distribution address belongs to, for every plugin that has distributions', () => {
    expect(namedListOf('/file/distributions/:name')).toBe(
      'distributions/file/file/',
    );
    expect(namedListOf('/deb/distributions/:name/edit')).toBe(
      'distributions/deb/apt/',
    );
    expect(namedListOf('/rpm/distributions/:name')).toBe(
      'distributions/rpm/rpm/',
    );
    expect(namedListOf('/python/distributions/:name')).toBe(
      'distributions/python/pypi/',
    );
    expect(namedListOf('/maven/distributions/:name')).toBe(
      'distributions/maven/maven/',
    );
    expect(namedListOf('/npm/distributions/:name/edit')).toBe(
      'distributions/npm/npm/',
    );
    expect(namedListOf('/ansible/distributions/:name')).toBe(
      'distributions/ansible/ansible/',
    );
    expect(namedListOf('/container/distributions/:name')).toBe(
      'distributions/container/container/',
    );
  });

  it('knows no list for anything else', () => {
    expect(namedListOf('/tasks/:task')).toBeNull();
    // the list of every plugin's distributions has no parameter to resolve
    expect(namedListOf('/distributions')).toBeNull();
  });
});

describe('versionNumberIn', () => {
  it('reads the number a version address ends in, including 0', () => {
    expect(
      versionNumberIn('/pulp/api/v3/repositories/file/file/abc/versions/12/'),
    ).toBe('12');
    expect(
      versionNumberIn('/pulp/api/v3/repositories/file/file/abc/versions/0/'),
    ).toBe('0');
  });

  it('reads nothing from an address that is not a version', () => {
    expect(
      versionNumberIn('/pulp/api/v3/repositories/file/file/abc/'),
    ).toBeNull();
    expect(versionNumberIn('/pulp/api/v3/x/versions/x/')).toBeNull();
    expect(versionNumberIn(null)).toBeNull();
    expect(versionNumberIn(undefined)).toBeNull();
  });
});

describe('ordinaryFirst', () => {
  it('takes the first object of a list', () => {
    expect(ordinaryFirst([{ name: 'alpha' }, { name: 'beta' }])).toEqual({
      name: 'alpha',
    });
  });

  it('passes over the lab repositories made to hold thousands of packages', () => {
    expect(
      ordinaryFirst([
        { name: 'zz-synth-debscale-10k' },
        { name: 'zz-synth-debscale-1k' },
        { name: 'zz-synth-serving-deb-repo-404' },
      ]),
    ).toEqual({ name: 'zz-synth-serving-deb-repo-404' });
  });

  it('takes an object that has no name, and is null for an empty list or only scale objects', () => {
    expect(ordinaryFirst([{ pulp_href: '/pulp/api/v3/tasks/x/' }])).toEqual({
      pulp_href: '/pulp/api/v3/tasks/x/',
    });
    expect(ordinaryFirst([])).toBeNull();
    expect(ordinaryFirst([{ name: 'zz-synth-debscale-1k' }])).toBeNull();
  });
});
