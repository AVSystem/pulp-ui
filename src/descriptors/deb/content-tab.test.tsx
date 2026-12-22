import { screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { useLocation, useRoutes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppContextProvider } from 'src/app-context';
import { guardRoutes } from 'src/app-routes';
import { PLUGIN_MANIFESTS, type PluginManifest } from 'src/framework/manifest';
import { frameworkRoutes } from 'src/framework/routes';
import { PermissionsKnown, servePermissions } from 'src/test-utils/permissions';
import {
  corePublicationListHandler,
  distributionListHandler,
  listOf,
  pluginListHandler,
  pluginRepository,
  projectedBy,
  readOf,
  taskListHandler,
  versionSummaryHandler,
} from 'src/test-utils/pulp';
import { renderWithProviders } from 'src/test-utils/render';
import { server } from 'src/test-utils/server';

// The Content tab of a deb repository as a user meets it: routed from the
// manifest, drawn from the deb descriptor, and answered by a server that cuts
// every row to the fields a request asks for.

const API = '/pulp/api/v3';
const PACKAGES = `${API}/content/deb/packages/`;

const DEB: PluginManifest = {
  ...(PLUGIN_MANIFESTS.find(
    ({ plugin }) => plugin === 'deb',
  ) as PluginManifest),
  onFramework: true,
};

let permissions: { stop: () => void };

beforeEach(() => {
  permissions = servePermissions({ id: 7, isStaff: true });
});

afterEach(() => {
  permissions.stop();
  server.events.removeAllListeners();
});

// The routes are built once: a table that is built again on every change of
// the address would be drawn from scratch, and a panel opened beside it would
// find its list reset.
const ROUTES = guardRoutes(frameworkRoutes([DEB]));

function Routed() {
  const { pathname, search } = useLocation();

  return (
    <>
      <p data-testid='location'>{`${pathname}${search}`}</p>
      {useRoutes(ROUTES)}
    </>
  );
}

function render(route: string) {
  return renderWithProviders(
    <AppContextProvider>
      <PermissionsKnown>
        <Routed />
      </PermissionsKnown>
    </AppContextProvider>,
    { route },
  );
}

interface Row {
  pulp_href: string;
  package: string;
  version: string;
  architecture: string;
  sha256: string;
  // a field the tab never asks for
  description: string;
}

const sha = (n: number) => `${String(n).padStart(2, '0')}ab`.repeat(16);

const row = (n: number, overrides: Partial<Row> = {}): Row => ({
  pulp_href: `${PACKAGES}00000000-0000-4000-8000-${String(n).padStart(12, '0')}/`,
  package: `pkg-${String(n).padStart(3, '0')}`,
  version: `1.0-${n}`,
  architecture: 'amd64',
  sha256: sha(n),
  description: 'a long description the tab does not read',
  ...overrides,
});

// The package list of a server: only the rows of the version asked for, the
// `package__contains` and `architecture` filters and the fields cut. A read
// that names a release component answers the packages of the page that are
// in it, the way the server's relationship filter does.
function servePackages(
  rows: Row[],
  version: string,
  members: Record<string, string[]> = {},
) {
  return listOf(PACKAGES, rows, {
    pageSize: 1000,
    matching: (each, query) => {
      const component = query.get('release_component');
      if (component !== null) {
        const [href, scope] = component.split(',');
        return (
          scope === version &&
          (members[href as string] ?? []).includes(each.pulp_href) &&
          (!query.has('pulp_href__in') ||
            (query.get('pulp_href__in') ?? '')
              .split(',')
              .includes(each.pulp_href))
        );
      }
      return (
        query.get('repository_version') === version &&
        (query.get('package') === null ||
          each.package === query.get('package')) &&
        (query.get('package__contains') === null ||
          each.package.includes(query.get('package__contains') as string)) &&
        (query.get('architecture') === null ||
          each.architecture === query.get('architecture')) &&
        (query.get('version') === null ||
          each.version === query.get('version')) &&
        (query.get('sha256') === null || each.sha256 === query.get('sha256'))
      );
    },
    projected: projectedBy,
  });
}

const RELEASE_COMPONENTS = `${API}/content/deb/release_components/`;
const releaseComponentHref = (n: number) =>
  `${RELEASE_COMPONENTS}00000000-0000-4000-8000-${String(n).padStart(12, '0')}/`;

interface ReleaseComponentRow {
  pulp_href: string;
  distribution: string;
  component: string;
}

// The release components of a version.
function serveReleaseComponents(rows: ReleaseComponentRow[], version: string) {
  return listOf(RELEASE_COMPONENTS, rows, {
    pageSize: 1000,
    matching: (_each, query) => query.get('repository_version') === version,
    projected: projectedBy,
  });
}

const RELEASE_ARCHITECTURES = `${API}/content/deb/release_architectures/`;

// The release architectures of a version.
function serveReleaseArchitectures(architectures: string[], version: string) {
  return listOf(
    RELEASE_ARCHITECTURES,
    architectures.map((architecture, n) => ({
      pulp_href: `${RELEASE_ARCHITECTURES}00000000-0000-4000-8000-${String(n + 1).padStart(12, '0')}/`,
      distribution: 'stable',
      architecture,
    })),
    {
      pageSize: 1000,
      matching: (_each, query) => query.get('repository_version') === version,
      projected: projectedBy,
    },
  );
}

// Every request the deb content endpoints answer, as path and query.
function recordDebReads() {
  const seen: string[] = [];
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url);
    if (url.pathname.includes('/content/deb/')) {
      seen.push(`${url.pathname}${url.search}`);
    }
  });
  return seen;
}

function serveRepository(
  overrides: Partial<ReturnType<typeof pluginRepository>> = {},
) {
  const repository = pluginRepository('deb', {
    name: 'baseos',
    ...overrides,
  });
  server.use(
    pluginListHandler('deb', 'repository', [repository], { pageSize: 1000 })
      .handler,
    pluginListHandler('deb', 'remote', [], { pageSize: 1000 }).handler,
    distributionListHandler('deb', []).handler,
    corePublicationListHandler([]).handler,
    versionSummaryHandler({ patched: true, versions: [] }).handler,
    taskListHandler([]).handler,
    listOf(`${API}/roles/`, [], { pageSize: 1000 }).handler,
    serveReleaseComponents([], repository.latest_version_href as string)
      .handler,
    serveReleaseArchitectures([], repository.latest_version_href as string)
      .handler,
  );
  return repository;
}

const table = () => screen.findByRole('grid', { name: 'Packages' });
const bodyRows = (grid: HTMLElement) =>
  within(grid)
    .getAllByRole('row')
    .filter((each) => within(each).queryAllByRole('columnheader').length === 0);

describe(
  'Integration: the Content tab of a deb repository',
  { tags: ['integration'] },
  () => {
    it('lists the packages of the latest version with the package, the version and the architecture, and asks for nothing else', async () => {
      const repository = serveRepository();
      const lab = servePackages(
        [row(1), row(2, { architecture: 'all' })],
        repository.latest_version_href as string,
      );
      server.use(lab.handler);
      render('/deb/repositories/baseos/content?view=flat');

      const grid = await table();
      await within(grid).findByText('pkg-001');

      const headers = within(grid)
        .getAllByRole('columnheader')
        .map((header) => header.textContent?.trim())
        // the first column holds the check boxes
        .slice(1);
      expect(headers).toEqual([
        'Package',
        'Version',
        'Architecture',
        'Release / component',
        'SHA256',
        'Labels',
      ]);
      const cells = (index: number) =>
        within(bodyRows(grid)[index] as HTMLElement)
          .getAllByRole('cell')
          .map((cell) => cell.textContent)
          // the first cell holds the check box
          .slice(1);
      await waitFor(() =>
        expect(grid).toHaveAttribute('data-columns-loaded', 'true'),
      );
      // the version has no release components, so a package is in none
      expect(cells(0)).toEqual([
        'pkg-001',
        '1.0-1',
        'amd64',
        expect.stringMatching(/^None/),
        sha(1).slice(0, 12),
        'None',
      ]);
      expect(cells(1).slice(0, 3)).toEqual(['pkg-002', '1.0-2', 'all']);

      const pageReads = lab.queries.filter(
        (each) => !each.has('pulp_href__in'),
      );
      expect(pageReads).toHaveLength(1);
      const query = pageReads[0] as URLSearchParams;
      expect(query.get('repository_version')).toBe(
        repository.latest_version_href,
      );
      expect(query.get('ordering')).toBe('package');
      expect(query.getAll('fields').sort()).toEqual([
        'architecture',
        'package',
        'pulp_href',
        'pulp_labels',
        'sha256',
        'version',
      ]);
    });

    describe('the release and component column', () => {
      const STABLE = releaseComponentHref(1);
      const TESTING = releaseComponentHref(2);

      function serveStructure(rows: Row[]) {
        const repository = serveRepository();
        const version = repository.latest_version_href as string;
        const [first, second, third] = rows as [Row, Row, Row];
        const lab = servePackages(rows, version, {
          [STABLE]: [first.pulp_href, second.pulp_href],
          [TESTING]: [first.pulp_href],
        });
        const components = serveReleaseComponents(
          [
            { pulp_href: STABLE, distribution: 'stable', component: 'main' },
            { pulp_href: TESTING, distribution: 'testing', component: 'main' },
          ],
          version,
        );
        server.use(lab.handler, components.handler);
        return { repository, version, lab, components, third };
      }

      it('reads the release components of the version once and the packages of the page once per release component, and nothing per row', async () => {
        const rows = [row(1), row(2), row(3)];
        const { version, lab, components } = serveStructure(rows);
        const seen = recordDebReads();
        render('/deb/repositories/baseos/content?view=flat');

        const grid = await table();
        await waitFor(() =>
          expect(grid).toHaveAttribute('data-columns-loaded', 'true'),
        );

        const cell = (index: number) =>
          within(bodyRows(grid)[index] as HTMLElement).getAllByRole('cell')[4];
        // the package that is in both release components shows both
        expect(cell(0)).toHaveTextContent('stable / main, testing / main');
        expect(cell(1)).toHaveTextContent('stable / main');
        expect(cell(1)).not.toHaveTextContent('testing');
        // a package in none says so and why it matters
        expect(cell(2)).toHaveTextContent('None');
        expect(cell(2)).toHaveTextContent(
          'A structured publication does not publish this package.',
        );

        expect(components.queries).toHaveLength(1);
        const componentRead = components.queries[0] as URLSearchParams;
        expect(componentRead.get('repository_version')).toBe(version);
        expect(componentRead.getAll('fields').sort()).toEqual([
          'component',
          'distribution',
          'pulp_href',
        ]);

        const memberReads = lab.queries.filter((each) =>
          each.has('pulp_href__in'),
        );
        expect(
          memberReads.map((each) => each.get('release_component')).sort(),
        ).toEqual([`${STABLE},${version}`, `${TESTING},${version}`].sort());
        for (const each of memberReads) {
          expect(each.get('repository_version')).toBe(version);
          expect(each.get('pulp_href__in')?.split(',').sort()).toEqual(
            rows.map(({ pulp_href }) => pulp_href).sort(),
          );
          expect(each.getAll('fields')).toEqual(['pulp_href']);
        }

        // the page, the release components and one read per release component
        // (the release architectures are read once for the filter)
        const structure = seen.filter(
          (path) => !path.includes('/release_architectures/'),
        );
        expect(structure).toHaveLength(4);
        expect(seen).toHaveLength(5);
        expect(
          seen.filter((path) => /packages\/[0-9a-f-]{36}\//.test(path)),
        ).toEqual([]);
      });

      it('shows a placeholder while the release components are being read, and says when the columns have settled', async () => {
        const rows = [row(1), row(2), row(3)];
        const { lab } = serveStructure(rows);
        let open: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => {
          open = resolve;
        });
        server.use(
          http.get(`*${PACKAGES}`, async ({ request }) => {
            if (new URL(request.url).searchParams.has('pulp_href__in')) {
              await gate;
            }
            return undefined;
          }),
          lab.handler,
        );
        render('/deb/repositories/baseos/content?view=flat');

        const grid = await table();
        await within(grid).findByText('pkg-001');
        expect(grid).toHaveAttribute('data-rows-loaded', 'true');
        expect(grid).toHaveAttribute('data-columns-loaded', 'false');

        open();
        await waitFor(() =>
          expect(grid).toHaveAttribute('data-columns-loaded', 'true'),
        );
      });

      it('says Not loaded with the reason and sends no read per release component when the version has more than ten', async () => {
        const repository = serveRepository();
        const version = repository.latest_version_href as string;
        const lab = servePackages([row(1), row(2)], version);
        const components = serveReleaseComponents(
          Array.from({ length: 11 }, (_, n) => ({
            pulp_href: releaseComponentHref(n + 1),
            distribution: `suite-${n + 1}`,
            component: 'main',
          })),
          version,
        );
        server.use(lab.handler, components.handler);
        const seen = recordDebReads();
        render('/deb/repositories/baseos/content?view=flat');

        const grid = await table();
        await waitFor(() =>
          expect(grid).toHaveAttribute('data-columns-loaded', 'true'),
        );

        const cell = within(bodyRows(grid)[0] as HTMLElement).getAllByRole(
          'cell',
        )[4];
        expect(cell).toHaveTextContent('Not loaded');
        expect(cell).toHaveTextContent(
          'more than 10 release components in this version',
        );
        expect(lab.queries.filter((each) => each.has('pulp_href__in'))).toEqual(
          [],
        );
        expect(
          seen.filter((path) => !path.includes('/release_architectures/')),
        ).toHaveLength(2);
      });

      it('says Not loaded when the release components cannot be read, and the rest of the row still shows', async () => {
        const repository = serveRepository();
        const version = repository.latest_version_href as string;
        server.use(
          servePackages([row(1)], version).handler,
          http.get(`*${RELEASE_COMPONENTS}`, () =>
            HttpResponse.json({ detail: 'no' }, { status: 403 }),
          ),
        );
        render('/deb/repositories/baseos/content?view=flat');

        const grid = await table();
        await within(grid).findByText('pkg-001');
        await waitFor(() =>
          expect(grid).toHaveAttribute('data-columns-loaded', 'true'),
        );
        expect(
          within(bodyRows(grid)[0] as HTMLElement).getAllByRole('cell')[4],
        ).toHaveTextContent('Not loaded');
      });
    });

    it('filters by package name and architecture, each by the parameter the server takes', async () => {
      const repository = serveRepository();
      const lab = servePackages(
        [
          row(1, { package: 'bash' }),
          row(2, { package: 'bash-completion', architecture: 'all' }),
          row(3, { package: 'zsh' }),
        ],
        repository.latest_version_href as string,
      );
      server.use(lab.handler);
      render(
        '/deb/repositories/baseos/content?package__contains=bash&architecture=all',
      );

      const grid = await table();
      await within(grid).findByText('bash-completion');

      expect(bodyRows(grid)).toHaveLength(1);
      const query = lab.queries.at(-1) as URLSearchParams;
      expect(query.get('package__contains')).toBe('bash');
      expect(query.get('architecture')).toBe('all');
    });

    describe('the filters and the SHA256 column', () => {
      const STABLE = releaseComponentHref(1);
      const TESTING = releaseComponentHref(2);

      // The version's structure: two release components and the release
      // architectures given.
      function serveFilterLab(rows: Row[], architectures: string[] = []) {
        const repository = serveRepository();
        const version = repository.latest_version_href as string;
        const lab = servePackages(rows, version, {
          [STABLE]: rows.map(({ pulp_href }) => pulp_href),
        });
        server.use(
          lab.handler,
          serveReleaseComponents(
            [
              { pulp_href: STABLE, distribution: 'stable', component: 'main' },
              {
                pulp_href: TESTING,
                distribution: 'testing',
                component: 'main',
              },
            ],
            version,
          ).handler,
          serveReleaseArchitectures(architectures, version).handler,
        );
        return { version, lab };
      }

      const pageRead = (lab: ReturnType<typeof servePackages>) =>
        lab.queries
          .filter((each) => !each.has('pulp_href__in'))
          .at(-1) as URLSearchParams;

      // The toggle of a filter that offers choices: after the one that picks
      // the field.
      const selectToggle = () =>
        within(
          document.querySelector('[data-cy="compound_filter"]') as HTMLElement,
        ).getAllByRole('button')[1] as HTMLElement;

      async function chooseFilter(
        user: ReturnType<typeof render>['user'],
        title: string,
      ) {
        const bar = document.querySelector('[data-cy="compound_filter"]');
        await user.click(
          within(bar as HTMLElement).getAllByRole('button')[0] as HTMLElement,
        );
        await user.click(await screen.findByRole('menuitem', { name: title }));
      }

      it('sends the version, the SHA256 and the package name each under the parameter the server takes', async () => {
        const rows = [
          row(1, { package: 'bash', version: '1.10' }),
          row(2, { package: 'bash', version: '1.9' }),
        ];
        const { lab } = serveFilterLab(rows);
        render(
          `/deb/repositories/baseos/content?package__contains=ba&version=1.10&sha256=${sha(1)}`,
        );

        const grid = await table();
        await within(grid).findByText('1.10');

        expect(bodyRows(grid)).toHaveLength(1);
        const query = pageRead(lab);
        expect(query.get('package__contains')).toBe('ba');
        expect(query.get('version')).toBe('1.10');
        expect(query.get('sha256')).toBe(sha(1));
      });

      it('offers the release components of the version as a choice, keeps the release component in the address and sends it with the version', async () => {
        const { version, lab } = serveFilterLab([row(1), row(2)]);
        const { user } = render('/deb/repositories/baseos/content?view=flat');
        await within(await table()).findByText('pkg-001');

        await chooseFilter(user, 'Release / component');
        await user.click(selectToggle());
        expect(
          screen
            .getAllByRole('option')
            .map(({ textContent }) => textContent?.trim()),
        ).toEqual(['stable / main', 'testing / main']);
        await user.click(screen.getByRole('option', { name: 'stable / main' }));

        await waitFor(() =>
          expect(screen.getByTestId('location')).toHaveTextContent(
            `release_component=${encodeURIComponent(STABLE)}`,
          ),
        );
        // the address names the release component only, never the version
        expect(screen.getByTestId('location').textContent).not.toContain(
          encodeURIComponent(version),
        );
        await waitFor(() =>
          expect(pageRead(lab).get('release_component')).toBe(
            `${STABLE},${version}`,
          ),
        );
        // the applied filter names the choice
        expect(
          await within(
            await screen.findByRole('list', { name: 'Release / component' }),
          ).findByText('stable / main'),
        ).toBeVisible();
      });

      it('sends the release component of the address with the version of the tab', async () => {
        const { version, lab } = serveFilterLab([row(1)]);
        render(
          `/deb/repositories/baseos/content?release_component=${encodeURIComponent(STABLE)}`,
        );

        await within(await table()).findByText('pkg-001');

        expect(pageRead(lab).get('release_component')).toBe(
          `${STABLE},${version}`,
        );
      });

      it('offers the release architectures of the version as a choice of architecture', async () => {
        serveFilterLab([row(1)], ['amd64', 'all', 'amd64']);
        const { user } = render('/deb/repositories/baseos/content?view=flat');
        await within(await table()).findByText('pkg-001');

        await chooseFilter(user, 'Architecture');
        await user.click(selectToggle());

        expect(
          screen
            .getAllByRole('option')
            .map(({ textContent }) => textContent?.trim()),
        ).toEqual(['all', 'amd64']);
      });

      it('takes the architecture as text when the version has no release architectures', async () => {
        serveFilterLab([row(1)], []);
        const { user } = render('/deb/repositories/baseos/content?view=flat');
        await within(await table()).findByText('pkg-001');

        await chooseFilter(user, 'Architecture');

        expect(
          screen.getByRole('textbox', { name: 'architecture' }),
        ).toBeVisible();
      });

      it('shows the first 12 characters of the SHA256 and copies the whole value', async () => {
        serveFilterLab([row(1)]);
        const { user } = render('/deb/repositories/baseos/content?view=flat');
        const grid = await table();
        await within(grid).findByText('pkg-001');

        const cell = within(bodyRows(grid)[0] as HTMLElement).getAllByRole(
          'cell',
        )[5] as HTMLElement;
        expect(cell).toHaveTextContent(sha(1).slice(0, 12));
        expect(cell).not.toHaveTextContent(sha(1));

        await user.click(
          within(cell).getByRole('button', {
            name: 'Copy the SHA256 checksum',
          }),
        );
        await expect(navigator.clipboard.readText()).resolves.toBe(sha(1));
      });
    });

    it('says there are no packages in the latest version when the list is empty', async () => {
      const repository = serveRepository();
      server.use(
        servePackages([], repository.latest_version_href as string).handler,
      );
      render('/deb/repositories/baseos/content');

      expect(
        await screen.findByText('No packages in the latest version'),
      ).toBeVisible();
    });

    it('opens the upload dialog with the distribution and component of a deb upload', async () => {
      const repository = serveRepository();
      server.use(
        servePackages([row(1)], repository.latest_version_href as string)
          .handler,
      );
      const { user } = render('/deb/repositories/baseos/content');

      await within(await table()).findByText('pkg-001');
      await user.click(screen.getByRole('button', { name: 'Upload' }));

      const dialog = await screen.findByRole('dialog');
      expect(
        within(dialog).getByRole('textbox', { name: 'Distribution' }),
      ).toHaveValue('stable');
      expect(
        within(dialog).getByRole('textbox', { name: 'Component' }),
      ).toHaveValue('main');
    });

    it('is a tab of the repository, at its own address', async () => {
      const repository = serveRepository();
      server.use(
        servePackages([row(1)], repository.latest_version_href as string)
          .handler,
      );
      render('/deb/repositories/baseos/content');

      await within(await table()).findByText('pkg-001');
      const tabs = screen
        .getAllByRole('link')
        .filter((link) =>
          /\/deb\/repositories\/baseos\//.test(link.getAttribute('href') ?? ''),
        )
        .map((link) => link.textContent);
      expect(tabs).toEqual(
        expect.arrayContaining([
          'Details',
          'Versions',
          'Content',
          'Distributions',
        ]),
      );
    });
  },
);

describe(
  'Integration: the grouped layout of a deb repository',
  { tags: ['integration'] },
  () => {
    const NAME = 'zz-synth-pkg-0001';
    const VERSIONS = ['1.9', '1.10', '1.10~rc1', '2:0.1'];

    // four versions of one package, each for all and amd64
    const synthetic = () =>
      VERSIONS.flatMap((version, v) =>
        ['all', 'amd64'].map((architecture, a) =>
          row(v * 2 + a + 1, { package: NAME, version, architecture }),
        ),
      );

    it('opens grouped by package name: the newest version by Debian order, the versions, the files and the architectures', async () => {
      const repository = serveRepository();
      const lab = servePackages(
        [...synthetic(), row(20, { package: 'zz-synth-pkg-0002' })],
        repository.latest_version_href as string,
      );
      server.use(lab.handler);
      render('/deb/repositories/baseos/content');

      const grid = await table();
      expect(
        within(grid)
          .getAllByRole('columnheader')
          .map((header) => header.textContent?.trim())
          // the first column holds the expansion buttons
          .slice(1),
      ).toEqual([
        'Package',
        'Newest version',
        'Versions',
        'Files',
        'Architectures',
      ]);
      const first = bodyRows(grid)[0] as HTMLElement;
      expect(
        within(first)
          .getAllByRole('cell')
          .map((cell) => cell.textContent)
          .slice(1),
      ).toEqual([NAME, '2:0.1', '4', '8', 'all, amd64']);
      expect(bodyRows(grid)).toHaveLength(2);
      expect(grid).toHaveAttribute('data-rows-loaded', 'true');
    });

    it('reads pages of 1,000 packages cut to the package, the version and the architecture', async () => {
      const repository = serveRepository();
      const lab = servePackages(
        synthetic(),
        repository.latest_version_href as string,
      );
      server.use(lab.handler);
      render('/deb/repositories/baseos/content');

      await within(await table()).findByText(NAME);

      expect(lab.queries).toHaveLength(1);
      const query = lab.queries[0] as URLSearchParams;
      expect(query.get('limit')).toBe('1000');
      expect(query.getAll('fields').sort()).toEqual([
        'architecture',
        'package',
        'pulp_href',
        'version',
      ]);
      expect(query.get('repository_version')).toBe(
        repository.latest_version_href,
      );
    });

    it('expands a package to its files with the columns of the file list', async () => {
      const repository = serveRepository();
      const lab = servePackages(
        [...synthetic(), row(20, { package: 'zz-synth-pkg-0002' })],
        repository.latest_version_href as string,
      );
      server.use(lab.handler);
      const { user } = render('/deb/repositories/baseos/content');

      const grid = await table();
      const group = (await within(grid).findByText(NAME)).closest(
        'tr',
      ) as HTMLElement;
      await user.click(within(group).getByRole('button'));

      const files = await screen.findByRole('grid', {
        name: `Files of ${NAME}`,
      });
      expect(
        within(files)
          .getAllByRole('columnheader')
          .map((header) => header.textContent?.trim()),
      ).toEqual([
        'Package',
        'Version',
        'Architecture',
        'Release / component',
        'SHA256',
        'Labels',
      ]);
      await waitFor(() =>
        expect(within(files).getAllByText(NAME)).toHaveLength(8),
      );
      // the newest first, by Debian order
      const versions = within(files)
        .getAllByRole('row')
        .slice(1)
        .map((each) => within(each).getAllByRole('cell')[1]?.textContent);
      expect(versions).toEqual([
        '2:0.1',
        '2:0.1',
        '1.10',
        '1.10',
        '1.10~rc1',
        '1.10~rc1',
        '1.9',
        '1.9',
      ]);
      expect(within(files).getAllByText(sha(7).slice(0, 12))).toHaveLength(1);
    });
  },
);

describe(
  'Integration: the side panel of a deb package opened from the lists',
  { tags: ['integration'] },
  () => {
    const open = (n: number) => row(n).pulp_href;
    // what a read of one package answers: every control field it has
    const whole = (n: number, overrides: Partial<Row> = {}) => ({
      ...row(n, overrides),
      maintainer: 'Pat Doe <pat@example.com>',
      installed_size: '842',
      depends: 'libc6 (>= 2.34)',
    });
    const unitIn = () =>
      new URLSearchParams(
        (screen.getByTestId('location').textContent ?? '').split('?')[1],
      ).get('unit');

    it('opens from a file row, holds the package in the address, and survives a reload', async () => {
      const repository = serveRepository();
      server.use(
        servePackages(
          [row(1), row(2)],
          repository.latest_version_href as string,
        ).handler,
        readOf(PACKAGES, [whole(1), whole(2)]).handler,
      );
      const { user, unmount } = render(
        '/deb/repositories/baseos/content?view=flat',
      );

      const grid = await table();
      await user.click(
        await within(grid).findByRole('button', { name: 'pkg-002' }),
      );

      expect(
        await screen.findByRole('heading', { name: 'pkg-002 1.0-2 (amd64)' }),
      ).toBeVisible();
      expect(
        screen
          .getAllByRole('term')
          .find((term) => term.textContent === 'Maintainer')
          ?.nextElementSibling,
      ).toHaveTextContent('Pat Doe <pat@example.com>');
      expect(unitIn()).toBe(open(2));
      const address = screen.getByTestId('location').textContent ?? '';
      unmount();

      // the same address in a fresh page opens the same panel
      render(address);
      expect(
        await screen.findByRole('heading', { name: 'pkg-002 1.0-2 (amd64)' }),
      ).toBeVisible();
    });

    it('opens from the expanded files of a package in the grouped layout, and closes back to the row', async () => {
      const repository = serveRepository();
      server.use(
        servePackages(
          [row(1), row(2, { package: 'pkg-001', version: '2.0' })],
          repository.latest_version_href as string,
        ).handler,
        readOf(PACKAGES, [
          whole(1),
          whole(2, { package: 'pkg-001', version: '2.0' }),
        ]).handler,
      );
      const { user } = render('/deb/repositories/baseos/content');

      const grid = await table();
      const group = (await within(grid).findByText('pkg-001')).closest(
        'tr',
      ) as HTMLElement;
      await user.click(within(group).getByRole('button'));
      const files = await screen.findByRole('grid', {
        name: 'Files of pkg-001',
      });
      await user.click(
        (
          await within(files).findAllByRole('button', { name: 'pkg-001' })
        )[0] as HTMLElement,
      );

      expect(
        await screen.findByRole('heading', { name: /^pkg-001 / }),
      ).toBeVisible();
      expect(unitIn()).not.toBeNull();

      await user.click(screen.getByRole('button', { name: 'Close' }));

      await waitFor(() => expect(unitIn()).toBeNull());
      await waitFor(() =>
        expect(
          within(files).getAllByRole('button', { name: 'pkg-001' })[0],
        ).toHaveFocus(),
      );
    });
  },
);
