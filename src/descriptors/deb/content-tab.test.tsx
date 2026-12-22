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
  distributionListHandler,
  listOf,
  pluginListHandler,
  pluginRepository,
  projectedBy,
  publicationListHandler,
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

function Routed() {
  const { pathname, search } = useLocation();

  return (
    <>
      <p data-testid='location'>{`${pathname}${search}`}</p>
      {useRoutes(guardRoutes(frameworkRoutes([DEB])))}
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
  // a field the tab never asks for
  description: string;
}

const row = (n: number, overrides: Partial<Row> = {}): Row => ({
  pulp_href: `${PACKAGES}00000000-0000-4000-8000-${String(n).padStart(12, '0')}/`,
  package: `pkg-${String(n).padStart(3, '0')}`,
  version: `1.0-${n}`,
  architecture: 'amd64',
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
          (query.get('pulp_href__in') ?? '').split(',').includes(each.pulp_href)
        );
      }
      return (
        query.get('repository_version') === version &&
        (query.get('package__contains') === null ||
          each.package.includes(query.get('package__contains') as string)) &&
        (query.get('architecture') === null ||
          each.architecture === query.get('architecture'))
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
    publicationListHandler('deb', []).handler,
    versionSummaryHandler({ patched: true, versions: [] }).handler,
    taskListHandler([]).handler,
    listOf(`${API}/roles/`, [], { pageSize: 1000 }).handler,
    serveReleaseComponents([], repository.latest_version_href as string)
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
      render('/deb/repositories/baseos/content');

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
        'None',
      ]);
      expect(cells(1).slice(0, 3)).toEqual(['pkg-002', '1.0-2', 'all']);

      const pageReads = lab.queries.filter(
        (each) => !each.has('release_component'),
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
        render('/deb/repositories/baseos/content');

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
          each.has('release_component'),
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
        expect(seen).toHaveLength(4);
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
            if (new URL(request.url).searchParams.has('release_component')) {
              await gate;
            }
            return undefined;
          }),
          lab.handler,
        );
        render('/deb/repositories/baseos/content');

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
        render('/deb/repositories/baseos/content');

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
        expect(
          lab.queries.filter((each) => each.has('release_component')),
        ).toEqual([]);
        expect(seen).toHaveLength(2);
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
        render('/deb/repositories/baseos/content');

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
