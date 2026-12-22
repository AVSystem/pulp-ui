import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import { URL_BUDGET } from 'src/entities/batch';
import {
  corePublicationListHandler,
  listOf,
  pluginDistribution,
  pluginListHandler,
  pluginPublication,
  pluginRemote,
  pluginRepository,
  projectedBy,
  publicationListHandler,
  verbatimPublicationListHandler,
} from 'src/test-utils/pulp';
import { server } from 'src/test-utils/server';
import { debDistribution } from './distribution';
import {
  createVerbatimPublication,
  debPublication,
  lastPublicationSettings,
  readPublication,
} from './publication';
import { debRemote } from './remote';
import { debRepository } from './repository';
import {
  RELEASE_COMPONENT_BOUND,
  packagesInReleaseComponent,
  releaseArchitecturesOfVersion,
  releaseComponentsOfVersion,
} from './structure';

const API = '/pulp/api/v3';
const TASK = '/pulp/api/v3/tasks/00000000-0000-4000-8000-00000000d001/';

// The body and the address of every request a handler answers.
function recorder() {
  const seen: { method: string; pathname: string; body: unknown }[] = [];
  return {
    seen,
    async record(request: Request) {
      const text = await request.clone().text();
      seen.push({
        method: request.method,
        pathname: new URL(request.url).pathname,
        body: text ? JSON.parse(text) : undefined,
      });
    },
  };
}

describe('Unit: the deb entities', { tags: ['unit'] }, () => {
  describe('the repository', () => {
    it('names the plugin and the object it keys its reads by', () => {
      expect(debRepository.app).toBe('deb');
      expect(debRepository.object).toBe('repository');
    });

    it('lists and finds a repository by name at the apt repositories address', async () => {
      const row = pluginRepository('deb', { name: 'bookworm-mirror' });
      const lab = pluginListHandler('deb', 'repository', [row]);
      server.use(lab.handler);

      const found = await debRepository.byName('bookworm-mirror');

      expect(found).toMatchObject({ name: 'bookworm-mirror' });
      expect(lab.path).toBe(`${API}/repositories/deb/apt/`);
      expect(Object.fromEntries(lab.queries[0])).toEqual({
        name: 'bookworm-mirror',
        limit: '1',
      });
    });

    it('keeps the fields only deb has, as they came', async () => {
      const row = pluginRepository('deb', {
        name: 'a',
        autopublish: true,
        publish_upstream_release_fields: false,
      });
      server.use(pluginListHandler('deb', 'repository', [row]).handler);

      const answer = await debRepository.list({});

      expect(answer.results[0]).toMatchObject({
        autopublish: true,
        publish_upstream_release_fields: false,
      });
    });

    it('creates with one POST to the apt address and updates with one PATCH of the changed fields', async () => {
      const row = pluginRepository('deb', { name: 'new' });
      const calls = recorder();
      server.use(
        http.post(`*${API}/repositories/deb/apt/`, async ({ request }) => {
          await calls.record(request);
          return HttpResponse.json(row, { status: 201 });
        }),
        http.patch(`*${row.pulp_href}`, async ({ request }) => {
          await calls.record(request);
          return HttpResponse.json({ task: TASK }, { status: 202 });
        }),
      );

      await debRepository.create({
        name: 'new',
        autopublish: false,
        publish_upstream_release_fields: true,
      });
      const result = await debRepository.update(row.pulp_href, {
        publish_upstream_release_fields: false,
      });

      expect(result).toEqual({ kind: 'task', task: TASK });
      expect(calls.seen.map(({ method, body }) => [method, body])).toEqual([
        [
          'POST',
          {
            name: 'new',
            autopublish: false,
            publish_upstream_release_fields: true,
          },
        ],
        ['PATCH', { publish_upstream_release_fields: false }],
      ]);
      expect(calls.seen[0]?.pathname).toBe(`${API}/repositories/deb/apt/`);
    });

    it('starts a sync, a modify and a label change at the addresses of the repository', async () => {
      const row = pluginRepository('deb');
      const calls = recorder();
      server.use(
        http.post(`*${row.pulp_href}sync/`, async ({ request }) => {
          await calls.record(request);
          return HttpResponse.json({ task: TASK }, { status: 202 });
        }),
        http.post(`*${row.pulp_href}modify/`, async ({ request }) => {
          await calls.record(request);
          return HttpResponse.json({ task: TASK }, { status: 202 });
        }),
        http.post(`*${row.pulp_href}set_label/`, async ({ request }) => {
          await calls.record(request);
          return HttpResponse.json({ key: 'team', value: 'ops' });
        }),
      );

      expect(
        await debRepository.sync?.(row.pulp_href, {
          mirror: false,
          optimize: true,
        }),
      ).toBe(TASK);
      expect(
        await debRepository.modify?.(row.pulp_href, {
          base_version: `${row.pulp_href}versions/1/`,
        }),
      ).toBe(TASK);
      await debRepository.setLabel(row.pulp_href, {
        key: 'team',
        value: 'ops',
      });

      expect(calls.seen.map(({ pathname }) => pathname)).toEqual([
        `${row.pulp_href}sync/`,
        `${row.pulp_href}modify/`,
        `${row.pulp_href}set_label/`,
      ]);
      expect(calls.seen[0]?.body).toEqual({ mirror: false, optimize: true });
    });

    it('reads the versions of a repository from its own versions address', async () => {
      const row = pluginRepository('deb');
      const versions = listOf(`${row.pulp_href}versions/`, [
        {
          pulp_href: `${row.pulp_href}versions/1/`,
          number: 1,
          pulp_created: '2000-01-01T00:00:00.000000Z',
        },
      ]);
      server.use(versions.handler);

      const answer = await debRepository.versions(row.pulp_href, {});

      expect(answer.results.map(({ number }) => number)).toEqual([1]);
    });
  });

  describe('the remote', () => {
    it('names the plugin and the object it keys its reads by', () => {
      expect(debRemote.app).toBe('deb');
      expect(debRemote.object).toBe('remote');
    });

    it('lists and finds a remote by name at the apt remotes address, keeping the apt fields', async () => {
      const row = pluginRemote('deb', {
        name: 'upstream',
        distributions: 'bookworm bookworm-updates',
        components: 'main',
        architectures: 'amd64',
        gpgkey: '-----BEGIN PGP PUBLIC KEY BLOCK-----',
        sync_sources: false,
        sync_udebs: true,
        sync_installer: false,
      });
      const lab = pluginListHandler('deb', 'remote', [row]);
      server.use(lab.handler);

      const found = await debRemote.byName('upstream');

      expect(lab.path).toBe(`${API}/remotes/deb/apt/`);
      expect(found).toMatchObject({
        distributions: 'bookworm bookworm-updates',
        components: 'main',
        architectures: 'amd64',
        sync_udebs: true,
      });
    });

    it('creates with one POST to the apt remotes address and sets a label there', async () => {
      const row = pluginRemote('deb', { name: 'r' });
      const calls = recorder();
      server.use(
        http.post(`*${API}/remotes/deb/apt/`, async ({ request }) => {
          await calls.record(request);
          return HttpResponse.json(row, { status: 201 });
        }),
        http.post(`*${row.pulp_href}set_label/`, async ({ request }) => {
          await calls.record(request);
          return HttpResponse.json({ key: 'k', value: 'v' });
        }),
      );

      await debRemote.create({
        name: 'r',
        url: 'https://deb.example/debian/',
        distributions: 'bookworm',
      });
      await debRemote.setLabel(row.pulp_href, { key: 'k', value: 'v' });

      expect(
        calls.seen.map(({ method, pathname }) => [method, pathname]),
      ).toEqual([
        ['POST', `${API}/remotes/deb/apt/`],
        ['POST', `${row.pulp_href}set_label/`],
      ]);
      expect(calls.seen[0]?.body).toEqual({
        name: 'r',
        url: 'https://deb.example/debian/',
        distributions: 'bookworm',
      });
    });
  });

  describe('the distribution and the publication', () => {
    it('read the apt distributions and publications', async () => {
      const distributions = listOf(`${API}/distributions/deb/apt/`, [
        pluginDistribution('deb', { name: 'bookworm', base_path: 'deb/x' }),
      ]);
      const publications = corePublicationListHandler([
        pluginPublication('deb'),
      ]);
      server.use(distributions.handler, publications.handler);

      const served = await debDistribution.list({});
      const published = await debPublication.list({});

      expect(served.results[0]).toMatchObject({ base_path: 'deb/x' });
      expect(published.results).toHaveLength(1);
      expect(distributions.queries).toHaveLength(1);
      expect(publications.queries).toHaveLength(1);
    });

    describe('publications of both kinds', () => {
      const REPOSITORY = `${API}/repositories/deb/apt/0001/`;
      const apt = pluginPublication('deb', {
        pulp_href: `${API}/publications/deb/apt/0001/`,
        repository: REPOSITORY,
        repository_version: `${REPOSITORY}versions/1/`,
        pulp_created: '2026-01-01T00:00:00Z',
      });
      const verbatim = pluginPublication('deb', {
        pulp_href: `${API}/publications/deb/verbatim/0002/`,
        repository: REPOSITORY,
        repository_version: `${REPOSITORY}versions/2/`,
        pulp_created: '2026-02-01T00:00:00Z',
      });

      it('lists apt and verbatim publications together, newest first, with the count of both', async () => {
        const publications = corePublicationListHandler([apt, verbatim]);
        server.use(publications.handler);

        const page = await debPublication.list({ sort: '-pulp_created' });

        expect(page.count).toBe(2);
        expect(page.results.map((row) => row.pulp_href)).toEqual([
          verbatim.pulp_href,
          apt.pulp_href,
        ]);
        expect(publications.queries).toHaveLength(1);
        expect(publications.queries[0]?.get('pulp_type__in')).toBe(
          'deb.apt-publication,deb.verbatim-publication',
        );
      });

      it('leaves out the publications of other plugins', async () => {
        const file = pluginPublication('file');
        server.use(corePublicationListHandler([apt, file]).handler);

        const page = await debPublication.list({});

        expect(page.results.map((row) => row.pulp_href)).toEqual([
          apt.pulp_href,
        ]);
      });

      it('resolves a verbatim publication by address, with one request for the group', async () => {
        const publications = corePublicationListHandler([apt, verbatim]);
        server.use(publications.handler);

        const rows = await debPublication.ofHrefs([verbatim.pulp_href]);

        expect(rows.map((row) => row.pulp_href)).toEqual([verbatim.pulp_href]);
        expect(publications.queries).toHaveLength(1);
        expect(debPublication.chunks([verbatim.pulp_href])).toEqual([
          [verbatim.pulp_href],
        ]);
      });

      it('finds the publications of a repository of both kinds and indexes the newest version', async () => {
        server.use(corePublicationListHandler([apt, verbatim]).handler);

        const rows = await debPublication.ofRepository(REPOSITORY);
        const index = await debPublication.index();

        expect(rows).toHaveLength(2);
        expect(index.newestPublishedVersion(REPOSITORY)).toBe(2);
        expect(index.versionHasPublication(verbatim.repository_version)).toBe(
          true,
        );
      });

      it('reads one publication of either kind by its address and refuses others', async () => {
        const seen: string[] = [];
        server.use(
          http.get(`*${API}/publications/deb/:kind/:id/`, ({ request }) => {
            seen.push(new URL(request.url).pathname);
            return HttpResponse.json({
              pulp_href: new URL(request.url).pathname,
              repository_version: `${REPOSITORY}versions/2/`,
            });
          }),
        );

        const fromVerbatim = await readPublication(verbatim.pulp_href, [
          'repository_version',
        ]);
        const fromApt = await readPublication(apt.pulp_href, [
          'repository_version',
        ]);

        expect(fromVerbatim.repository_version).toBe(
          `${REPOSITORY}versions/2/`,
        );
        expect(fromApt.pulp_href).toBe(apt.pulp_href);
        expect(seen).toEqual([verbatim.pulp_href, apt.pulp_href]);
        await expect(
          readPublication(`${API}/publications/file/file/0003/`, []),
        ).rejects.toThrow();
        await expect(
          readPublication(`${API}/publications/deb/verbatim/../../x/`, []),
        ).rejects.toThrow();
        expect(seen).toHaveLength(2);
      });
    });

    it('starts a verbatim publication with one POST to the verbatim address and answers the task', async () => {
      const calls = recorder();
      server.use(
        http.post(`*${API}/publications/deb/verbatim/`, async ({ request }) => {
          await calls.record(request);
          return HttpResponse.json({ task: TASK }, { status: 202 });
        }),
      );

      const task = await createVerbatimPublication({
        repository: `${API}/repositories/deb/apt/0001/`,
      });

      expect(task).toBe(TASK);
      expect(calls.seen).toEqual([
        {
          method: 'POST',
          pathname: `${API}/publications/deb/verbatim/`,
          body: { repository: `${API}/repositories/deb/apt/0001/` },
        },
      ]);
    });
  });

  describe('the settings of the last publication', () => {
    const repository = `${API}/repositories/deb/apt/0001/`;
    const verbatim = (created: string) => ({
      ...pluginPublication('deb', { repository, pulp_created: created }),
      pulp_href: `${API}/publications/deb/verbatim/${created.slice(0, 4)}/`,
    });
    const apt = (created: string, settings = {}) =>
      pluginPublication('deb', {
        repository,
        pulp_created: created,
        simple: false,
        structured: true,
        signing_service: `${API}/signing-services/0001/`,
        layout: 'nested_by_digest',
        publish_legacy_release_files: true,
        publish_upstream_release_fields: false,
        ...settings,
      });

    it('answers the apt settings of the newest publication when no verbatim one is newer', async () => {
      const aptRows = publicationListHandler('deb', [
        apt('2001-01-01T00:00:00Z', { layout: 'nested_by_both' }),
        apt('2003-01-01T00:00:00Z'),
        pluginPublication('deb', {
          repository: `${API}/repositories/deb/apt/other/`,
          pulp_created: '2009-01-01T00:00:00Z',
        }),
      ]);
      const verbatimRows = verbatimPublicationListHandler([
        verbatim('2002-01-01T00:00:00Z'),
      ]);
      server.use(aptRows.handler, verbatimRows.handler);

      const last = await lastPublicationSettings(repository);

      expect(last).toStrictEqual({
        variant: 'apt',
        values: {
          simple: false,
          structured: true,
          signing_service: `${API}/signing-services/0001/`,
          layout: 'nested_by_digest',
          publish_legacy_release_files: true,
          publish_upstream_release_fields: false,
        },
      });
      expect(Object.fromEntries(aptRows.queries[0] ?? [])).toMatchObject({
        repository,
        ordering: '-pulp_created',
        limit: '1',
      });
      expect(aptRows.queries[0]?.getAll('fields').sort()).toEqual([
        'layout',
        'publish_legacy_release_files',
        'publish_upstream_release_fields',
        'pulp_created',
        'signing_service',
        'simple',
        'structured',
      ]);
      expect(Object.fromEntries(verbatimRows.queries[0] ?? [])).toMatchObject({
        repository,
        ordering: '-pulp_created',
        limit: '1',
        fields: 'pulp_created',
      });
    });

    it('answers verbatim, with no values, when a verbatim publication is the newest', async () => {
      server.use(
        publicationListHandler('deb', [apt('2001-01-01T00:00:00Z')]).handler,
        verbatimPublicationListHandler([verbatim('2005-01-01T00:00:00Z')])
          .handler,
      );

      await expect(lastPublicationSettings(repository)).resolves.toStrictEqual({
        variant: 'verbatim',
        values: {},
      });
    });

    it('leaves out an option the publication does not record, and an unrecorded signing service', async () => {
      server.use(
        publicationListHandler('deb', [
          apt('2001-01-01T00:00:00Z', {
            signing_service: null,
            layout: undefined,
            publish_upstream_release_fields: null,
          }),
        ]).handler,
        verbatimPublicationListHandler([]).handler,
      );

      await expect(lastPublicationSettings(repository)).resolves.toStrictEqual({
        variant: 'apt',
        values: {
          simple: false,
          structured: true,
          publish_legacy_release_files: true,
        },
      });
    });

    it('answers null for a repository without a publication', async () => {
      server.use(
        publicationListHandler('deb', []).handler,
        verbatimPublicationListHandler([]).handler,
      );

      await expect(lastPublicationSettings(repository)).resolves.toBeNull();
    });

    it('fails when either read fails, so settings are never taken from half of the publications', async () => {
      server.use(
        publicationListHandler('deb', [apt('2001-01-01T00:00:00Z')]).handler,
        http.get(`*${API}/publications/deb/verbatim/`, () =>
          HttpResponse.json({ detail: 'no' }, { status: 403 }),
        ),
      );

      await expect(lastPublicationSettings(repository)).rejects.toBeDefined();
    });
  });
  describe('the release structure of a version', () => {
    const VERSION = `${API}/repositories/deb/apt/00000000-0000-4000-8000-0000000000a1/versions/3/`;
    const RELEASE_COMPONENTS = `${API}/content/deb/release_components/`;
    const RELEASE_ARCHITECTURES = `${API}/content/deb/release_architectures/`;
    const PACKAGES = `${API}/content/deb/packages/`;
    const rc = (n: number) => `${RELEASE_COMPONENTS}${rcId(n)}/`;
    const rcId = (n: number) =>
      `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const packageHref = (n: number) =>
      `${PACKAGES}00000000-0000-4000-9000-${String(n).padStart(12, '0')}/`;

    it('bounds the release components a column reads at ten', () => {
      expect(RELEASE_COMPONENT_BOUND).toBe(10);
    });

    it('reads the release components of the version with the fields the column needs, and keeps the count', async () => {
      const lab = listOf(
        RELEASE_COMPONENTS,
        [
          {
            pulp_href: rc(1),
            distribution: 'stable',
            component: 'main',
            plain_component: 'main',
          },
          { pulp_href: rc(2), distribution: 'testing', component: 'main' },
        ],
        {
          matching: (_row, query) =>
            query.get('repository_version') === VERSION,
        },
      );
      server.use(lab.handler);

      const answer = await releaseComponentsOfVersion(VERSION);

      expect(answer.count).toBe(2);
      expect(answer.results.map((each) => each.pulp_href)).toEqual([
        rc(1),
        rc(2),
      ]);
      expect(lab.queries).toHaveLength(1);
      const query = lab.queries[0] as URLSearchParams;
      expect(query.get('repository_version')).toBe(VERSION);
      expect(query.getAll('fields').sort()).toEqual([
        'component',
        'distribution',
        'pulp_href',
      ]);
      expect(query.get('limit')).toBe('1000');
    });

    it('throws when the read fails or the answer has another shape, and never answers an empty page', async () => {
      server.use(
        http.get(`*${RELEASE_COMPONENTS}`, () =>
          HttpResponse.json({ detail: 'no' }, { status: 403 }),
        ),
      );
      await expect(releaseComponentsOfVersion(VERSION)).rejects.toBeDefined();

      server.use(
        http.get(`*${RELEASE_COMPONENTS}`, () =>
          HttpResponse.json({
            count: 1,
            next: null,
            previous: null,
            results: [{ pulp_href: rc(1), component: 'main' }],
          }),
        ),
      );
      await expect(releaseComponentsOfVersion(VERSION)).rejects.toBeDefined();
    });

    it('reads the release architectures of the version', async () => {
      const lab = listOf(
        RELEASE_ARCHITECTURES,
        [
          {
            pulp_href: `${RELEASE_ARCHITECTURES}a/`,
            architecture: 'amd64',
            distribution: 'stable',
          },
          {
            pulp_href: `${RELEASE_ARCHITECTURES}b/`,
            architecture: 'all',
            distribution: 'stable',
          },
        ],
        { projected: (row, query) => projectedBy(row, query) },
      );
      server.use(lab.handler);

      const answer = await releaseArchitecturesOfVersion(VERSION);

      expect(answer.results.map((each) => each.architecture)).toEqual([
        'amd64',
        'all',
      ]);
      const query = lab.queries[0] as URLSearchParams;
      expect(query.get('repository_version')).toBe(VERSION);
      expect(query.getAll('fields').sort()).toEqual([
        'architecture',
        'distribution',
        'pulp_href',
      ]);
    });

    it('asks which of the given packages are in a release component, with the release component and the version in one filter', async () => {
      const members = new Set([packageHref(1), packageHref(3)]);
      const lab = listOf(
        PACKAGES,
        [1, 2, 3].map((n) => ({ pulp_href: packageHref(n) })),
        {
          matching: (row, query) =>
            query.get('release_component') === `${rc(1)},${VERSION}` &&
            query.get('repository_version') === VERSION &&
            (query.get('pulp_href__in') ?? '')
              .split(',')
              .includes(row.pulp_href) &&
            members.has(row.pulp_href),
        },
      );
      server.use(lab.handler);

      const found = await packagesInReleaseComponent(VERSION, rc(1), [
        packageHref(1),
        packageHref(2),
        packageHref(3),
      ]);

      expect(found).toEqual([packageHref(1), packageHref(3)]);
      expect(lab.queries).toHaveLength(1);
      const query = lab.queries[0] as URLSearchParams;
      expect(query.getAll('fields')).toEqual(['pulp_href']);
      expect(query.get('limit')).toBe('3');
    });

    it('splits the hrefs into reads whose addresses stay within the budget, and reads each href once', async () => {
      const hrefs = Array.from({ length: 150 }, (_, n) => packageHref(n + 1));
      const urls: string[] = [];
      server.use(
        http.get(`*${PACKAGES}`, ({ request }) => {
          urls.push(
            new URL(request.url).pathname + new URL(request.url).search,
          );
          const asked = (
            new URL(request.url).searchParams.get('pulp_href__in') ?? ''
          )
            .split(',')
            .filter(Boolean);
          return HttpResponse.json({
            count: asked.length,
            next: null,
            previous: null,
            results: asked.map((pulp_href) => ({ pulp_href })),
          });
        }),
      );

      const found = await packagesInReleaseComponent(VERSION, rc(1), hrefs);

      expect(urls.length).toBeGreaterThan(1);
      for (const url of urls) {
        expect(url.length).toBeLessThanOrEqual(URL_BUDGET);
      }
      expect([...found].sort()).toEqual([...hrefs].sort());
    });

    it('sends no read for no hrefs', async () => {
      const lab = listOf(PACKAGES, []);
      server.use(lab.handler);

      await expect(
        packagesInReleaseComponent(VERSION, rc(1), []),
      ).resolves.toEqual([]);
      expect(lab.queries).toHaveLength(0);
    });
  });
});
