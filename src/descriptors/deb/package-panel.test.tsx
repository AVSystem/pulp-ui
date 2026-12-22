import { screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppContextProvider } from 'src/app-context';
import { isDebPackageHref } from 'src/entities/deb/package';
import type { RepositoryBase } from 'src/entities/plugin/model';
import { PermissionsKnown, servePermissions } from 'src/test-utils/permissions';
import {
  corePublicationListHandler,
  distribution,
  distributionListHandler,
  listOf,
  pluginPublication,
  pluginRepository,
  projectedBy,
  readOf,
} from 'src/test-utils/pulp';
import { renderWithProviders } from 'src/test-utils/render';
import { server } from 'src/test-utils/server';
import descriptor from './descriptor';
import { PackagePanel } from './package-panel';

// The side panel of one deb package: the package read by its address and shown
// with its control fields in the order of a control file.

const PACKAGES = '/pulp/api/v3/content/deb/packages/';
const hrefOf = (n: number) =>
  `${PACKAGES}00000000-0000-4000-8000-${String(n).padStart(12, '0')}/`;

interface Fields {
  pulp_href: string;
  [field: string]: unknown;
}

// A package as the server answers a read of it: every control field it has,
// in an order that is not the one the panel shows them in, and empty texts for
// the fields the package does not carry.
const full = (overrides: Record<string, unknown> = {}): Fields => ({
  pulp_href: hrefOf(1),
  depends: 'libc6 (>= 2.34), libssl3',
  version: '2:1.4.2-1',
  description: 'A fast tool\n It does one thing\n and does it well.',
  maintainer: 'Pat Doe <pat@example.com>',
  section: '',
  installed_size: '842',
  architecture: 'amd64',
  package: 'zz-synth-tool',
  sha256: 'ab'.repeat(32),
  ...overrides,
});

const close = vi.fn();

function renderPanel(href: string, version?: string) {
  return renderWithProviders(
    <PackagePanel
      href={href}
      version={version}
      section='present'
      close={close}
    />,
    { signedIn: true },
  );
}

// Every request the browser sends, as path and query.
function recordRequests() {
  const seen: string[] = [];
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url);
    // the session check is not about the panel
    if (
      url.pathname.includes('/content/') ||
      url.pathname.includes('/users/')
    ) {
      seen.push(`${url.pathname}${url.search}`);
    }
  });

  return seen;
}

// The text beside a term of the panel, by the term.
const valueOf = (term: string) =>
  screen.getAllByRole('term').find((each) => each.textContent?.trim() === term)
    ?.nextElementSibling as HTMLElement;

afterEach(() => {
  server.events.removeAllListeners();
  close.mockClear();
});

describe('Unit: the address of a deb package', { tags: ['unit'] }, () => {
  it.each([
    hrefOf(1),
    '/pulp/api/v3/content/deb/packages/5b1c0f2e-0c4a-4b6e-9f1d-2f6c1a8e7d10/',
    '/pulp/zz-domain/api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001/',
  ])('accepts %s', (href) => {
    expect(isDebPackageHref(href)).toBe(true);
  });

  it.each([
    '',
    '/pulp/api/v3/users/1/',
    '/pulp/api/v3/content/file/files/00000000-0000-4000-8000-000000000001/',
    '/pulp/api/v3/content/deb/packages/',
    '/pulp/api/v3/content/deb/packages/../',
    '/pulp/api/v3/content/deb/packages/../../../users/1/',
    '/pulp/api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001',
    '/pulp/api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001/?x=1',
    '/pulp/api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001/set_label/',
    '//evil.example/pulp/api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001/',
    'https://evil.example/pulp/api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001/',
    '/pulp/../api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001/',
  ])('refuses %j', (href) => {
    expect(isDebPackageHref(href)).toBe(false);
  });
});

describe(
  'Integration: the side panel of a deb package',
  { tags: ['integration'] },
  () => {
    it('shows Package, Version and Architecture, then the control fields in the order of a control file', async () => {
      server.use(readOf(PACKAGES, [full()]).handler);
      renderPanel(hrefOf(1));

      expect(
        await screen.findByRole('heading', {
          name: 'zz-synth-tool 2:1.4.2-1 (amd64)',
        }),
      ).toBeVisible();

      const terms = screen
        .getAllByRole('term')
        .map((term) => term.textContent?.trim());
      expect(terms).toEqual([
        'Package',
        'Version',
        'Architecture',
        'Maintainer',
        'Installed-Size',
        'Depends',
        'Description',
        'SHA256',
        'Download',
      ]);
      const value = valueOf;
      expect(value('Package')).toHaveTextContent('zz-synth-tool');
      expect(value('Version')).toHaveTextContent('2:1.4.2-1');
      expect(value('Architecture')).toHaveTextContent('amd64');
      expect(value('Maintainer')).toHaveTextContent(
        'Pat Doe <pat@example.com>',
      );
      expect(value('Installed-Size')).toHaveTextContent('842');
      expect(value('Depends')).toHaveTextContent('libc6 (>= 2.34), libssl3');
    });

    it('leaves out a field the server returns empty or does not return', async () => {
      server.use(readOf(PACKAGES, [full({ homepage: null })]).handler);
      renderPanel(hrefOf(1));

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      const terms = screen
        .getAllByRole('term')
        .map((term) => term.textContent?.trim());
      expect(terms).toContain('Maintainer');
      expect(terms).not.toContain('Section');
      expect(terms).not.toContain('Homepage');
      expect(terms).not.toContain('Priority');
    });

    it('orders every control field as the control file names them', async () => {
      const control = {
        maintainer: 'm',
        original_maintainer: 'om',
        installed_size: '1',
        depends: 'a',
        pre_depends: 'b',
        recommends: 'c',
        suggests: 'd',
        enhances: 'e',
        breaks: 'f',
        conflicts: 'g',
        provides: 'h',
        replaces: 'i',
        section: 'j',
        priority: 'k',
        essential: 'l',
        build_essential: 'n',
        multi_arch: 'o',
        source: 'p',
        built_using: 'q',
        origin: 'r',
        bugs: 's',
        homepage: 't',
        tag: 'u',
        auto_built_package: 'v',
        description: 'w',
      };
      // the server's own order is alphabetical
      const shuffled = Object.fromEntries(Object.entries(control).reverse());
      server.use(readOf(PACKAGES, [full({ ...shuffled })]).handler);
      renderPanel(hrefOf(1));

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      expect(
        screen.getAllByRole('term').map((term) => term.textContent?.trim()),
      ).toEqual([
        'Package',
        'Version',
        'Architecture',
        'Maintainer',
        'Original-Maintainer',
        'Installed-Size',
        'Depends',
        'Pre-Depends',
        'Recommends',
        'Suggests',
        'Enhances',
        'Breaks',
        'Conflicts',
        'Provides',
        'Replaces',
        'Section',
        'Priority',
        'Essential',
        'Build-Essential',
        'Multi-Arch',
        'Source',
        'Built-Using',
        'Origin',
        'Bugs',
        'Homepage',
        'Tag',
        'Auto-Built-Package',
        'Description',
        'SHA256',
        'Download',
      ]);
    });

    it('reads the package once by its address, with no narrowing of the fields', async () => {
      server.use(readOf(PACKAGES, [full()]).handler);
      const seen = recordRequests();
      renderPanel(hrefOf(1));

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      expect(seen).toEqual([hrefOf(1)]);
    });

    it('shows a control field holding markup as the characters, never as markup', async () => {
      const markup = '<script>x</script><img src=x onerror=alert(1)>';
      server.use(
        readOf(PACKAGES, [
          full({ description: markup, maintainer: '<b>bold</b>' }),
        ]).handler,
      );
      const { container } = renderPanel(hrefOf(1));

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      const description = valueOf('Description');
      expect(description).toHaveTextContent(markup);
      expect(valueOf('Maintainer')).toHaveTextContent('<b>bold</b>');
      expect(container.querySelector('script')).toBeNull();
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('b')).toBeNull();
      expect(within(description).queryAllByRole('img')).toHaveLength(0);
    });

    it('keeps the lines of a multi-line description as text', async () => {
      server.use(readOf(PACKAGES, [full()]).handler);
      renderPanel(hrefOf(1));

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      const description = valueOf('Description');
      expect(description.textContent).toBe(
        'A fast tool\n It does one thing\n and does it well.',
      );
    });

    it('says that a package that is gone no longer exists', async () => {
      server.use(readOf(PACKAGES, [full()]).handler);
      renderPanel(hrefOf(2));

      expect(
        await screen.findByText('This package no longer exists'),
      ).toBeVisible();
      expect(screen.queryAllByRole('term')).toHaveLength(0);
    });

    it.each([
      '/pulp/api/v3/users/1/',
      '/pulp/api/v3/content/deb/packages/../',
      '//evil.example/pulp/api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001/',
      'not an address',
    ])('says the same for %j and sends no request', async (href) => {
      server.use(readOf(PACKAGES, [full()]).handler);
      const seen = recordRequests();
      renderPanel(href);

      expect(
        await screen.findByText('This package no longer exists'),
      ).toBeVisible();
      expect(seen).toEqual([]);
    });

    it('closes through the Close button, also when the package is gone', async () => {
      server.use(readOf(PACKAGES, [full()]).handler);
      const { user } = renderPanel(hrefOf(2));

      await screen.findByText('This package no longer exists');
      await user.click(screen.getByRole('button', { name: 'Close' }));

      expect(close).toHaveBeenCalledTimes(1);
    });

    it('shows the error of a failed read with Retry and reads again on it', async () => {
      let attempts = 0;
      server.use(
        http.get(`*${PACKAGES}:id/`, () => {
          attempts += 1;

          return attempts === 1
            ? HttpResponse.json({ detail: 'Boom.' }, { status: 500 })
            : HttpResponse.json(full());
        }),
      );
      const { user } = renderPanel(hrefOf(1));

      await user.click(await screen.findByRole('button', { name: 'Retry' }));

      expect(
        await screen.findByRole('heading', { name: /zz-synth-tool/ }),
      ).toBeVisible();
    });
  },
);

describe(
  'Integration: sha256, labels and release components in the panel',
  { tags: ['integration'] },
  () => {
    const RELEASE_COMPONENTS = '/pulp/api/v3/content/deb/release_components/';
    const VERSION =
      '/pulp/api/v3/repositories/deb/apt/00000000-0000-4000-8000-0000000000aa/versions/3/';
    const STABLE = `${RELEASE_COMPONENTS}00000000-0000-4000-8000-000000000001/`;
    const TESTING = `${RELEASE_COMPONENTS}00000000-0000-4000-8000-000000000002/`;

    // The release components of a version and which packages each holds, as
    // the server answers the two reads that find where a package sits.
    function serveStructure(members: Record<string, string[]>) {
      const components = listOf(
        RELEASE_COMPONENTS,
        [
          { pulp_href: STABLE, distribution: 'stable', component: 'main' },
          { pulp_href: TESTING, distribution: 'testing', component: 'contrib' },
        ],
        {
          pageSize: 1000,
          matching: (_each, query) =>
            query.get('repository_version') === VERSION,
          projected: projectedBy,
        },
      );
      const packages = listOf(PACKAGES, [full()], {
        pageSize: 1000,
        matching: (each, query) => {
          const [component] = (query.get('release_component') ?? '').split(',');

          return (members[component as string] ?? []).includes(each.pulp_href);
        },
        projected: projectedBy,
      });
      server.use(components.handler, packages.handler);

      return { components, packages };
    }

    it('shows the sha256 in full, then the labels, then the release components of the package in the version, after the control fields', async () => {
      server.use(
        readOf(PACKAGES, [full({ pulp_labels: { team: 'ops', stable: null } })])
          .handler,
      );
      serveStructure({ [STABLE]: [hrefOf(1)], [TESTING]: [hrefOf(1)] });
      renderPanel(hrefOf(1), VERSION);

      await screen.findByRole('heading', { name: /zz-synth-tool/ });
      await screen.findByText(/stable\/main/);

      const terms = screen
        .getAllByRole('term')
        .map((term) => term.textContent?.trim());
      expect(terms).toEqual([
        'Package',
        'Version',
        'Architecture',
        'Maintainer',
        'Installed-Size',
        'Depends',
        'Description',
        'SHA256',
        'Labels',
        'Release / component',
        'Download',
      ]);
      expect(valueOf('SHA256')).toHaveTextContent('ab'.repeat(32));
      expect(valueOf('Labels')).toHaveTextContent('team: ops');
      expect(valueOf('Labels')).toHaveTextContent('stable');
      expect(valueOf('Release / component').textContent).toBe(
        'stable/main\ntesting/contrib',
      );
    });

    it('leaves out the labels when the package has none, and the sha256 when it has none', async () => {
      server.use(
        readOf(PACKAGES, [full({ pulp_labels: {}, sha256: '' })]).handler,
      );
      serveStructure({ [STABLE]: [hrefOf(1)] });
      renderPanel(hrefOf(1), VERSION);

      await screen.findByText(/stable\/main/);

      const terms = screen
        .getAllByRole('term')
        .map((term) => term.textContent?.trim());
      expect(terms).not.toContain('Labels');
      expect(terms).not.toContain('SHA256');
      expect(terms).toContain('Release / component');
    });

    it('says that a package that is in no release component of the version is in none', async () => {
      server.use(readOf(PACKAGES, [full()]).handler);
      serveStructure({});
      renderPanel(hrefOf(1), VERSION);

      expect(
        await screen.findByText(/A structured publication does not publish/),
      ).toBeVisible();
      expect(valueOf('Release / component')).toHaveTextContent('None');
    });

    it('has no release / component row, and reads no release component, without a repository version', async () => {
      server.use(readOf(PACKAGES, [full()]).handler);
      const { components } = serveStructure({ [STABLE]: [hrefOf(1)] });
      renderPanel(hrefOf(1), undefined);

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      expect(
        screen.getAllByRole('term').map((term) => term.textContent?.trim()),
      ).not.toContain('Release / component');
      expect(components.queries).toHaveLength(0);
    });

    it('has no release / component row for what a version removed', async () => {
      server.use(readOf(PACKAGES, [full()]).handler);
      const { components } = serveStructure({ [STABLE]: [hrefOf(1)] });
      renderWithProviders(
        <PackagePanel
          href={hrefOf(1)}
          version={VERSION}
          section='removed'
          close={close}
        />,
        { signedIn: true },
      );

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      expect(
        screen.getAllByRole('term').map((term) => term.textContent?.trim()),
      ).not.toContain('Release / component');
      expect(components.queries).toHaveLength(0);
    });

    it('shows the error of a failed release components read with Retry in that row only, and keeps the other rows', async () => {
      server.use(readOf(PACKAGES, [full()]).handler);
      let attempts = 0;
      serveStructure({ [STABLE]: [hrefOf(1)] });
      server.use(
        http.get(`*${RELEASE_COMPONENTS}`, () => {
          attempts += 1;

          return attempts === 1
            ? HttpResponse.json({ detail: 'Boom.' }, { status: 500 })
            : undefined;
        }),
      );
      const { user } = renderPanel(hrefOf(1), VERSION);

      const row = await screen.findByRole('button', { name: 'Retry' });
      // the rest of the panel is where it was
      expect(valueOf('SHA256')).toHaveTextContent('ab'.repeat(32));
      expect(valueOf('Maintainer')).toHaveTextContent('Pat Doe');
      expect(row.closest('dd')).toBe(valueOf('Release / component'));

      await user.click(row);

      expect(await screen.findByText('stable/main')).toBeVisible();
    });
  },
);

describe(
  'Integration: the paths and the download link of a deb package',
  { tags: ['integration'] },
  () => {
    const API = '/pulp/api/v3';
    const RELEASE_COMPONENTS = `${API}/content/deb/release_components/`;
    const APT_PUBLICATIONS = `${API}/publications/deb/apt/`;
    const FILE = 'zz-synth-tool_1.4.2-1_amd64.deb';
    const REPOSITORY = pluginRepository('deb', { name: 'zz-synth-apt' });
    const SERVED_VERSION = `${REPOSITORY.pulp_href}versions/2/`;
    const OTHER_VERSION = `${REPOSITORY.pulp_href}versions/1/`;
    const STABLE = `${RELEASE_COMPONENTS}00000000-0000-4000-8000-0000000000b1/`;
    const TESTING = `${RELEASE_COMPONENTS}00000000-0000-4000-8000-0000000000b2/`;
    const BASE_URL = 'https://pulp.example/pulp/content/zz-synth-tool-repo/';
    const SHA = 'ab'.repeat(32);
    const VERBATIM_ID = '00000000-0000-4000-8000-0000000000c9';
    const GUARD = `${API}/contentguards/core/rbac/00000000-0000-4000-8000-0000000000c1/`;
    const NO_DISTRIBUTION = 'No distribution serves this repository';

    let permissions: { stop: () => void };

    beforeEach(() => {
      permissions = servePermissions({ id: 7, isStaff: true });
    });

    afterEach(() => {
      permissions.stop();
    });

    interface Setup {
      // the repository version the served publication was made from
      served?: string;
      layout?: string | null;
      simple?: boolean;
      // the packages of each version
      versions?: Record<string, string[]>;
      // the packages of each release component of the served version
      members?: Record<string, string[]>;
      distributions?: Partial<ReturnType<typeof distribution>>[];
      // the distributions are bound to a verbatim publication
      verbatim?: boolean;
      // the repository has a publication at all
      published?: boolean;
    }

    // A server with one repository, the distributions that serve it, the
    // publication they serve and what that version holds. Answers the reads of
    // the panel and records them.
    function serve({
      served = SERVED_VERSION,
      layout = 'nested_alphabetically',
      simple = false,
      versions = { [SERVED_VERSION]: [hrefOf(1)] },
      members = { [STABLE]: [hrefOf(1)] },
      distributions = [{}],
      verbatim = false,
      published = true,
    }: Setup = {}) {
      const publication = pluginPublication('deb', {
        repository: REPOSITORY.pulp_href,
        repository_version: served,
        ...(verbatim
          ? { pulp_href: `${API}/publications/deb/verbatim/${VERBATIM_ID}/` }
          : {}),
      });
      const aptReads: URLSearchParams[] = [];
      const memberships: URLSearchParams[] = [];
      const componentReads: URLSearchParams[] = [];

      server.use(
        distributionListHandler(
          'deb',
          distributions.map((overrides, position) =>
            distribution({
              name: `zz-synth-dist-${position}`,
              base_path: `zz-synth-tool-repo${position === 0 ? '' : position}`,
              ...(verbatim
                ? { repository: null, publication: publication.pulp_href }
                : { repository: REPOSITORY.pulp_href }),
              ...overrides,
            }),
          ),
        ).handler,
        corePublicationListHandler(published ? [publication] : []).handler,
        http.get(`*${APT_PUBLICATIONS}:id/`, ({ request }) => {
          const url = new URL(request.url);
          aptReads.push(new URLSearchParams(url.searchParams));

          return url.pathname === publication.pulp_href
            ? HttpResponse.json(
                projectedBy(
                  { ...publication, layout, simple, structured: !simple },
                  url.searchParams,
                ),
              )
            : HttpResponse.json({ detail: 'Not found.' }, { status: 404 });
        }),
        http.get(`*${RELEASE_COMPONENTS}`, ({ request }) => {
          const { searchParams } = new URL(request.url);
          componentReads.push(new URLSearchParams(searchParams));
          const results =
            searchParams.get('repository_version') === served
              ? [
                  {
                    pulp_href: STABLE,
                    distribution: 'stable',
                    component: 'main',
                  },
                  {
                    pulp_href: TESTING,
                    distribution: 'testing',
                    component: 'contrib',
                  },
                ]
              : [];

          return HttpResponse.json({
            count: results.length,
            next: null,
            previous: null,
            results,
          });
        }),
        http.get(`*${PACKAGES}`, ({ request }) => {
          const url = new URL(request.url);
          const query = new URLSearchParams(url.searchParams);
          const asked = (query.get('pulp_href__in') ?? '')
            .split(',')
            .filter(Boolean);
          const component = query.get('release_component');
          let found: string[];

          if (component) {
            found = (members[component.split(',')[0] as string] ?? []).filter(
              (each) => asked.includes(each),
            );
          } else {
            memberships.push(query);
            found = (
              versions[query.get('repository_version') ?? ''] ?? []
            ).filter((each) => asked.includes(each));
          }

          return HttpResponse.json({
            count: found.length,
            next: null,
            previous: null,
            results: found.map((pulp_href) => ({ pulp_href })),
          });
        }),
      );

      return { publication, aptReads, memberships, componentReads };
    }

    function renderScoped(
      overrides: Record<string, unknown> = {},
      { version = OTHER_VERSION }: { version?: string } = {},
    ) {
      server.use(
        readOf(PACKAGES, [
          full({
            relative_path: FILE,
            sha256: SHA,
            package: 'zz-synth-tool',
            ...overrides,
          }),
        ]).handler,
      );

      return renderWithProviders(
        <AppContextProvider>
          <PermissionsKnown>
            <PackagePanel
              href={hrefOf(1)}
              version={version}
              section='present'
              repository={
                {
                  ...REPOSITORY,
                  latest_version_href: SERVED_VERSION,
                } as unknown as RepositoryBase
              }
              plugin='deb'
              descriptor={descriptor}
              close={close}
            />
          </PermissionsKnown>
        </AppContextProvider>,
      );
    }

    const termsOf = () =>
      screen.getAllByRole('term').map((term) => term.textContent?.trim());

    it('shows the upstream path of the package after the release components, where it is', async () => {
      server.use(readOf(PACKAGES, [full({ relative_path: FILE })]).handler);
      renderPanel(hrefOf(1));

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      expect(termsOf()).toContain('Upstream path');
      expect(valueOf('Upstream path')).toHaveTextContent(FILE);
      expect(termsOf().indexOf('Upstream path')).toBe(
        termsOf().indexOf('SHA256') + 1,
      );
    });

    it('leaves out the upstream path when the package has none', async () => {
      server.use(readOf(PACKAGES, [full()]).handler);
      renderPanel(hrefOf(1));

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      expect(termsOf()).not.toContain('Upstream path');
    });

    it('asks to open the package from a repository when the list is not about one', async () => {
      server.use(readOf(PACKAGES, [full({ relative_path: FILE })]).handler);
      renderPanel(hrefOf(1));

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      expect(valueOf('Download')).toHaveTextContent(
        'Open the package from a repository to get a download link',
      );
      expect(termsOf()).not.toContain('Published path');
      expect(screen.queryByRole('link')).toBeNull();
    });

    it('shows the published path of each release component and a download link of a public distribution', async () => {
      serve({ members: { [STABLE]: [hrefOf(1)], [TESTING]: [hrefOf(1)] } });
      renderScoped();

      const link = await screen.findByRole('link', { name: FILE });

      expect(valueOf('Published path').textContent).toBe(
        `pool/contrib/z/zz-synth-tool/${FILE}\npool/main/z/zz-synth-tool/${FILE}`,
      );
      expect(link).toHaveAttribute(
        'href',
        `${BASE_URL}pool/contrib/z/zz-synth-tool/${FILE}`,
      );
      expect(link).toHaveAttribute('download');
      expect(valueOf('Download')).toContainElement(link);
      // after the upstream path, which the plan names first
      expect(termsOf().slice(-3)).toEqual([
        'Upstream path',
        'Published path',
        'Download',
      ]);
      expect(valueOf('Upstream path')).toHaveTextContent(FILE);
    });

    it('puts the file under by-digest for a layout by digest', async () => {
      serve({ layout: 'nested_by_both' });
      renderScoped();

      const link = await screen.findByRole('link', {
        name: `ababab-${FILE}`,
      });

      expect(valueOf('Published path').textContent).toBe(
        `pool/main/z/zz-synth-tool/by-digest/ababab-${FILE}`,
      );
      expect(link).toHaveAttribute(
        'href',
        `${BASE_URL}pool/main/z/zz-synth-tool/by-digest/ababab-${FILE}`,
      );
    });

    it('uses the component all for a simple publication, without reading release components', async () => {
      const { componentReads } = serve({ simple: true });
      renderScoped();

      const link = await screen.findByRole('link', { name: FILE });

      expect(valueOf('Published path').textContent).toBe(
        `pool/all/z/zz-synth-tool/${FILE}`,
      );
      expect(link).toHaveAttribute(
        'href',
        `${BASE_URL}pool/all/z/zz-synth-tool/${FILE}`,
      );
      // the release components of the version the list shows are read for the
      // row of its own; the served version's are not
      expect(
        componentReads.filter(
          (query) => query.get('repository_version') === SERVED_VERSION,
        ),
      ).toHaveLength(0);
    });

    it('reads each served apt publication once, narrowed, and the membership of the package once', async () => {
      const { aptReads, memberships } = serve();
      renderScoped();

      await screen.findByRole('link', { name: FILE });

      expect(aptReads).toHaveLength(1);
      expect(
        (aptReads[0] as URLSearchParams)
          .getAll('fields')
          .flatMap((field) => field.split(','))
          .sort(),
      ).toEqual(['layout', 'repository_version', 'simple']);
      expect(memberships).toHaveLength(1);
      const membership = memberships[0] as URLSearchParams;
      expect(Object.fromEntries(membership.entries())).toEqual({
        repository_version: SERVED_VERSION,
        pulp_href__in: hrefOf(1),
        fields: 'pulp_href',
      });
    });

    it('offers no link for a version the distribution does not serve, whatever version the list shows', async () => {
      serve({
        versions: { [OTHER_VERSION]: [hrefOf(1)], [SERVED_VERSION]: [] },
      });
      renderScoped({}, { version: OTHER_VERSION });

      await screen.findByRole('heading', { name: /zz-synth-tool/ });
      await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());

      expect(screen.queryByRole('link')).toBeNull();
    });

    it('never builds the link from the upstream path alone', async () => {
      serve({ versions: { [SERVED_VERSION]: [] } });
      renderScoped({
        relative_path: 'upstream/dir/zz-synth-tool_1.4.2-1_amd64.deb',
      });

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      expect(screen.queryByRole('link')).toBeNull();
      expect(document.body.innerHTML).not.toContain(`${BASE_URL}upstream/dir`);
    });

    it('shows a guarded distribution as a URL with a copy button and a command with placeholders, never as a link', async () => {
      serve({ distributions: [{ content_guard: GUARD }] });
      renderScoped();

      const url = `${BASE_URL}pool/main/z/zz-synth-tool/${FILE}`;
      expect(await screen.findByText(url)).toBeVisible();

      const download = valueOf('Download');
      expect(
        within(download).getByRole('button', { name: 'Copy to clipboard' }),
      ).toBeVisible();
      expect(download.textContent).toContain(
        `curl -fsSLO -u '<user>:<token>' '${url}'`,
      );
      expect(screen.queryByRole('link')).toBeNull();
      expect(download.querySelector('a')).toBeNull();
      expect(document.body.innerHTML).not.toMatch(/href="[^"]*pool\//);
    });

    it('quotes the address of the command for a shell', async () => {
      serve({
        distributions: [
          { content_guard: GUARD, base_url: "https://pulp.example/it's/" },
        ],
      });
      renderScoped();

      await screen.findByText(/curl -fsSLO/);

      expect(valueOf('Download').textContent).toContain(
        `'https://pulp.example/it'\\''s/pool/main/z/zz-synth-tool/${FILE}'`,
      );
    });

    it('says that the distribution serves a version without the package, and offers no link', async () => {
      serve({ versions: { [SERVED_VERSION]: [] } });
      renderScoped();

      expect(
        await screen.findByText(
          'The distribution serves a version without this package',
        ),
      ).toBeVisible();
      expect(screen.queryByRole('link')).toBeNull();
      expect(termsOf()).not.toContain('Published path');
    });

    it('says that the distribution serves a verbatim publication, without reading an apt publication', async () => {
      const { aptReads, memberships } = serve({ verbatim: true });
      renderScoped();

      expect(
        await screen.findByText(
          'The distribution serves a verbatim publication',
        ),
      ).toBeVisible();
      expect(screen.queryByRole('link')).toBeNull();
      expect(aptReads).toHaveLength(0);
      expect(memberships).toHaveLength(0);
    });

    it('says that no distribution serves the repository', async () => {
      serve({ distributions: [] });
      renderScoped();

      expect(await screen.findByText(NO_DISTRIBUTION)).toBeVisible();
      expect(screen.queryByRole('link')).toBeNull();
      expect(termsOf()).not.toContain('Published path');
    });

    it('says that the distribution serves no publication when the repository has none', async () => {
      serve({ published: false });
      renderScoped();

      expect(
        await screen.findByText('The distribution serves no publication'),
      ).toBeVisible();
      expect(screen.queryByRole('link')).toBeNull();
    });

    it('says that a version of a structured publication that has the package in no release component publishes nothing', async () => {
      serve({ members: {} });
      renderScoped();

      expect(
        await screen.findByText(
          'The distribution publishes this package in no release component',
        ),
      ).toBeVisible();
      expect(screen.queryByRole('link')).toBeNull();
    });

    it('gives one named line for each distribution that serves the repository', async () => {
      serve({
        distributions: [{}, { content_guard: GUARD }],
      });
      renderScoped();

      await screen.findByRole('link', { name: FILE });
      const download = valueOf('Download');
      await within(download).findByText(/curl -fsSLO/);

      const lines = Array.from(
        download.querySelectorAll('[data-cy="DownloadLine"]'),
      );
      expect(lines).toHaveLength(2);
      expect(lines[0]).toHaveTextContent('zz-synth-dist-0');
      expect(lines[0]?.querySelector('a')).not.toBeNull();
      expect(lines[1]).toHaveTextContent('zz-synth-dist-1');
      expect(lines[1]?.querySelector('a')).toBeNull();
      expect(lines[1]).toHaveTextContent('curl -fsSLO');
    });

    it('offers no link for an address that is not a web address', async () => {
      serve({
        distributions: [{ base_url: 'javascript:alert(1)//' }],
      });
      renderScoped();

      expect(
        await screen.findByText(
          'The server reports no address to download from for this distribution',
        ),
      ).toBeVisible();
      expect(screen.queryByRole('link')).toBeNull();
    });
  },
);

describe(
  'Integration: the size of the package file in the panel',
  { tags: ['integration'] },
  () => {
    const ARTIFACTS = '/pulp/api/v3/artifacts/';
    const ARTIFACT = `${ARTIFACTS}00000000-0000-4000-8000-0000000000d1/`;

    // Serves the artifact the package names with the given answer, and records
    // the query of each read.
    function serveArtifact(answer: () => Response) {
      const queries: URLSearchParams[] = [];
      server.use(
        http.get(`*${ARTIFACTS}:id/`, ({ request }) => {
          queries.push(new URL(request.url).searchParams);

          return answer();
        }),
      );

      return queries;
    }

    const termsOf = () =>
      screen.getAllByRole('term').map((term) => term.textContent?.trim());

    it('shows the size of the artifact in human units after the sha256, and keeps Installed-Size', async () => {
      server.use(
        readOf(PACKAGES, [
          full({
            artifact: ARTIFACT,
            pulp_labels: { team: 'ops' },
          }),
        ]).handler,
      );
      const queries = serveArtifact(() =>
        HttpResponse.json({ pulp_href: ARTIFACT, size: 3 * 1024 * 1024 }),
      );
      renderPanel(hrefOf(1));

      expect(await screen.findByText('3.0 MiB')).toBeVisible();

      expect(valueOf('Size')).toHaveTextContent('3.0 MiB');
      const terms = termsOf();
      expect(terms.indexOf('Size')).toBe(terms.indexOf('SHA256') + 1);
      expect(terms.indexOf('Labels')).toBe(terms.indexOf('Size') + 1);
      expect(terms).toContain('Installed-Size');
      expect(queries).toHaveLength(1);
      expect(
        (queries[0] as URLSearchParams)
          .getAll('fields')
          .flatMap((field) => field.split(','))
          .sort(),
      ).toEqual(['pulp_href', 'size']);
    });

    it.each([403, 404])(
      'leaves the Size row out, without an error, when the artifact read answers %i',
      async (status) => {
        server.use(readOf(PACKAGES, [full({ artifact: ARTIFACT })]).handler);
        const queries = serveArtifact(() =>
          HttpResponse.json({ detail: 'No.' }, { status }),
        );
        renderPanel(hrefOf(1));

        await screen.findByRole('heading', { name: /zz-synth-tool/ });
        await waitFor(() => expect(queries).toHaveLength(1));

        expect(termsOf()).not.toContain('Size');
        expect(termsOf()).toContain('Installed-Size');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
      },
    );

    it('shows the failure of any other read in the row, with Retry', async () => {
      server.use(readOf(PACKAGES, [full({ artifact: ARTIFACT })]).handler);
      let attempts = 0;
      serveArtifact(() => {
        attempts += 1;

        return attempts === 1
          ? HttpResponse.json({ detail: 'Boom.' }, { status: 500 })
          : HttpResponse.json({ pulp_href: ARTIFACT, size: 512 });
      });
      const { user } = renderPanel(hrefOf(1));

      const retry = await screen.findByRole('button', { name: 'Retry' });
      expect(retry.closest('dd')).toBe(valueOf('Size'));
      // the rest of the panel is where it was
      expect(valueOf('Maintainer')).toHaveTextContent('Pat Doe');

      await user.click(retry);

      expect(await screen.findByText('512 bytes')).toBeVisible();
    });

    it('reads no artifact for a package that names none, or one outside the artifact path', async () => {
      server.use(
        readOf(PACKAGES, [
          full(),
          full({ pulp_href: hrefOf(2), artifact: '/pulp/api/v3/users/1/' }),
        ]).handler,
      );
      const queries = serveArtifact(() => HttpResponse.json({ size: 1 }));
      renderPanel(hrefOf(2));

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      expect(termsOf()).not.toContain('Size');
      expect(queries).toHaveLength(0);
    });
  },
);
