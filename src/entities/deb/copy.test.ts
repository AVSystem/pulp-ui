import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from 'src/test-utils/server';
import { copyDebPackages } from './copy';

const API = '/pulp/api/v3';
const TASK = `${API}/tasks/00000000-0000-4000-8000-00000000c001/`;
const MODIFY_TASK = `${API}/tasks/00000000-0000-4000-8000-00000000c002/`;
const TARGET = `${API}/repositories/deb/apt/00000000-0000-4000-8000-0000000000a1/`;
const SOURCE = `${API}/repositories/deb/apt/00000000-0000-4000-8000-0000000000a2/versions/3/`;
const PACKAGES = `${API}/content/deb/packages/`;
const id = (kind: string, n: number) =>
  `${API}/content/deb/${kind}/00000000-0000-4000-8000-${String(n).padStart(12, '0')}/`;
const P1 = `${PACKAGES}00000000-0000-4000-9000-000000000001/`;
const P2 = `${PACKAGES}00000000-0000-4000-9000-000000000002/`;
const PRC = [
  id('package_release_components', 1),
  id('package_release_components', 2),
];
const RC1 = id('release_components', 1);
const RA_ALL = id('release_architectures', 1);
const RA_AMD64 = id('release_architectures', 2);
const RA_ARM64 = id('release_architectures', 3);
const REL1 = id('releases', 1);

const page = (results: unknown[]) =>
  HttpResponse.json({
    count: results.length,
    next: null,
    previous: null,
    results,
  });

// Answers every read of the release structure of the source version; the
// request log holds the address of each request.
function structure(seen: string[], failing?: string) {
  const answer = (name: string, results: unknown[]) =>
    http.get(`${API}/content/deb/${name}/`, ({ request }) => {
      seen.push(`${name}${new URL(request.url).search}`);
      return name === failing
        ? new HttpResponse(null, { status: 500 })
        : page(results);
    });

  return [
    answer('release_components', [
      { pulp_href: RC1, distribution: 'stable', component: 'main' },
    ]),
    answer('release_architectures', [
      { pulp_href: RA_ALL, distribution: 'stable', architecture: 'all' },
      { pulp_href: RA_AMD64, distribution: 'stable', architecture: 'amd64' },
      { pulp_href: RA_ARM64, distribution: 'stable', architecture: 'arm64' },
    ]),
    answer('releases', [{ pulp_href: REL1, distribution: 'stable' }]),
  ];
}

// The package release component reads answer one unit per package.
function prcHandler(seen: string[]) {
  return http.get(
    `${API}/content/deb/package_release_components/`,
    ({ request }) => {
      const url = new URL(request.url);
      seen.push(`package_release_components${url.search}`);
      const at = url.searchParams.get('package') === P1 ? 0 : 1;
      return page([{ pulp_href: PRC[at], release_component: RC1 }]);
    },
  );
}

const PACKAGES_TO_COPY = [
  { href: P1, architecture: 'amd64' },
  { href: P2, architecture: 'all' },
];

const modifyOf = (sent: unknown[]) => async (href: string, body: unknown) => {
  sent.push({ href, body });
  return MODIFY_TASK;
};

describe('Unit: copying deb packages', { tags: ['unit'] }, () => {
  it('asks the server to copy with exactly the config and structured, and never the dependency switch', async () => {
    const bodies: string[] = [];
    server.use(
      http.post(`${API}/deb/copy/`, async ({ request }) => {
        bodies.push(await request.text());
        return HttpResponse.json({ task: TASK }, { status: 202 });
      }),
    );

    const started = await copyDebPackages({
      sourceVersion: SOURCE,
      repository: TARGET,
      packages: PACKAGES_TO_COPY,
      serverCopy: true,
      modify: modifyOf([]),
    });

    expect(started).toEqual({ task: TASK, path: 'copy', refused: false });
    expect(bodies).toEqual([
      JSON.stringify({
        config: [
          { source_repo_version: SOURCE, dest_repo: TARGET, content: [P1, P2] },
        ],
        structured: true,
      }),
    ]);
    expect(bodies[0]).not.toContain('dependency_solving');
  });

  it('continues through the repository change with the packages and their structure when the server refuses', async () => {
    const reads: string[] = [];
    const sent: unknown[] = [];
    const calls: string[] = [];
    server.use(
      http.post(`${API}/deb/copy/`, () => {
        calls.push('copy');
        return new HttpResponse(null, { status: 403 });
      }),
      ...structure(reads),
      prcHandler(reads),
    );

    const started = await copyDebPackages({
      sourceVersion: SOURCE,
      repository: TARGET,
      packages: PACKAGES_TO_COPY,
      serverCopy: true,
      modify: modifyOf(sent),
    });

    expect(calls).toEqual(['copy']);
    expect(started).toEqual({
      task: MODIFY_TASK,
      path: 'modify',
      refused: true,
    });
    expect(sent).toEqual([
      {
        href: TARGET,
        body: {
          add_content_units: [P1, P2, ...PRC, RC1, RA_ALL, RA_AMD64, REL1],
        },
      },
    ]);
  });

  it('goes straight to the repository change for a user who may not ask the server to copy', async () => {
    const copies: string[] = [];
    const modified: unknown[] = [];
    server.use(
      http.post(`${API}/deb/copy/`, () => {
        copies.push('copy');
        return HttpResponse.json({ task: TASK }, { status: 202 });
      }),
      ...structure([]),
      prcHandler([]),
    );

    const started = await copyDebPackages({
      sourceVersion: SOURCE,
      repository: TARGET,
      packages: PACKAGES_TO_COPY,
      serverCopy: false,
      modify: modifyOf(modified),
    });

    expect(copies).toEqual([]);
    expect(started).toEqual({
      task: MODIFY_TASK,
      path: 'modify',
      refused: false,
    });
    expect(modified).toEqual([
      {
        href: TARGET,
        body: {
          add_content_units: [P1, P2, ...PRC, RC1, RA_ALL, RA_AMD64, REL1],
        },
      },
    ]);
  });

  it('sends no change when a read of the structure fails, and says why', async () => {
    const modified: unknown[] = [];
    server.use(...structure([], 'release_architectures'), prcHandler([]));

    await expect(
      copyDebPackages({
        sourceVersion: SOURCE,
        repository: TARGET,
        packages: PACKAGES_TO_COPY,
        serverCopy: false,
        modify: modifyOf(modified),
      }),
    ).rejects.toMatchObject({ response: { status: 500 } });
    expect(modified).toEqual([]);
  });

  it.each([400, 500])(
    'answers a %s of the server copy as it is, with no other way tried',
    async (status) => {
      const reads: string[] = [];
      const modified: unknown[] = [];
      server.use(
        http.post(`${API}/deb/copy/`, () => new HttpResponse(null, { status })),
        ...structure(reads),
        prcHandler(reads),
      );

      await expect(
        copyDebPackages({
          sourceVersion: SOURCE,
          repository: TARGET,
          packages: PACKAGES_TO_COPY,
          serverCopy: true,
          modify: modifyOf(modified),
        }),
      ).rejects.toMatchObject({ response: { status } });
      expect(reads).toEqual([]);
      expect(modified).toEqual([]);
    },
  );
});
