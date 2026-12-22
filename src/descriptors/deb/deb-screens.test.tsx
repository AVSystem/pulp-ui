import { screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { useLocation, useRoutes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppContextProvider } from 'src/app-context';
import { guardRoutes } from 'src/app-routes';
import { PLUGIN_MANIFESTS, type PluginManifest } from 'src/framework/manifest';
import { frameworkRoutes } from 'src/framework/routes';
import { SyncDialog } from 'src/framework/sync/sync-dialog';
import { PermissionsKnown, servePermissions } from 'src/test-utils/permissions';
import {
  corePublicationListHandler,
  coreRepositoryListHandler,
  distributionListHandler,
  inSetOf,
  listOf,
  page,
  pluginDistribution,
  pluginListHandler,
  pluginPublication,
  pluginRemote,
  pluginRepository,
  projectedBy,
  role,
  roleAssignment,
  signingService,
  signingServiceListHandler,
  taskListHandler,
  versionSummaryHandler,
} from 'src/test-utils/pulp';
import { renderWithProviders } from 'src/test-utils/render';
import { server } from 'src/test-utils/server';
import { openSnippets } from 'src/test-utils/snippets';
import { serveSyncLab } from 'src/test-utils/sync-lab';
import debDescriptor from './descriptor';

// The deb screens as a user meets them: the plugin is routed from the manifest,
// every list and form is drawn by the generic code from the deb descriptor, and
// a server answers only the fields a request asks for.

const API = '/pulp/api/v3';
const TASK_HREF = `${API}/tasks/00000000-0000-4000-8000-0000000000dd/`;
const REMOTE_PATH = `${API}/remotes/deb/apt/`;
const REPOSITORY_PATH = `${API}/repositories/deb/apt/`;

const DEB: PluginManifest = {
  ...(PLUGIN_MANIFESTS.find(
    ({ plugin }) => plugin === 'deb',
  ) as PluginManifest),
  onFramework: true,
};

let permissions: { stop: () => void };
let posted: Record<string, unknown>[];
let patched: Record<string, unknown>[];

beforeEach(() => {
  permissions = servePermissions({ id: 7, isStaff: true });
  posted = [];
  patched = [];
});

afterEach(() => {
  permissions.stop();
});

function Routed() {
  const { pathname } = useLocation();

  return (
    <>
      <p data-testid='location'>{pathname}</p>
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

type Remote = ReturnType<typeof pluginRemote>;
type Repository = ReturnType<typeof pluginRepository>;

// Every list the deb screens read, and the writes of a remote.
function serveLab({
  repositories = [],
  remotes = [],
  distributions = [],
  publications = [],
  signingServices = [],
}: {
  repositories?: Repository[];
  remotes?: Remote[];
  distributions?: ReturnType<typeof pluginDistribution>[];
  publications?: ReturnType<typeof pluginPublication>[];
  signingServices?: ReturnType<typeof signingService>[];
} = {}) {
  const lab = {
    signingServices: signingServiceListHandler(signingServices),
    repositories: pluginListHandler('deb', 'repository', repositories, {
      pageSize: 1000,
    }),
    remotes: pluginListHandler('deb', 'remote', remotes, { pageSize: 1000 }),
  };
  server.use(
    lab.repositories.handler,
    lab.remotes.handler,
    lab.signingServices.handler,
    distributionListHandler('deb', distributions).handler,
    corePublicationListHandler(publications).handler,
    coreRepositoryListHandler(repositories).handler,
    http.get(`*${API}/repositories/deb/apt/:id/`, ({ request }) => {
      const { pathname } = new URL(request.url);
      const row = repositories.find(({ pulp_href }) => pulp_href === pathname);

      return row
        ? HttpResponse.json({ ...row, signing_service: null })
        : new HttpResponse(null, { status: 404 });
    }),
    http.get(`*${API}/publications/deb/apt/:id/`, ({ request }) => {
      const { pathname } = new URL(request.url);
      const row = publications.find(({ pulp_href }) => pulp_href === pathname);

      return row
        ? HttpResponse.json({ ...row, simple: true, structured: false })
        : new HttpResponse(null, { status: 404 });
    }),
    versionSummaryHandler({ patched: true, versions: [] }).handler,
    taskListHandler([]).handler,
    listOf(`${API}/remotes/`, remotes, {
      pageSize: 1000,
      matching: (row, query) => {
        const hrefs = inSetOf(query, 'pulp_href__in');
        return hrefs === null || hrefs.includes(row.pulp_href);
      },
      projected: projectedBy,
    }).handler,
    listOf(`${API}/roles/`, [], { pageSize: 1000 }).handler,
    http.post(REMOTE_PATH, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      posted.push(body);
      return HttpResponse.json(
        pluginRemote('deb', {
          name: String(body.name),
          url: String(body.url),
          distributions: String(body.distributions),
        }),
        { status: 201 },
      );
    }),
    http.patch(`*${REMOTE_PATH}:id/`, async ({ request }) => {
      patched.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json({ task: TASK_HREF }, { status: 202 });
    }),
    http.patch(`*${REPOSITORY_PATH}:id/`, async ({ request }) => {
      patched.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json({ task: TASK_HREF }, { status: 202 });
    }),
    http.post(REPOSITORY_PATH, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      posted.push(body);
      return HttpResponse.json(
        pluginRepository('deb', { name: String(body.name) }),
        { status: 201 },
      );
    }),
    http.get(`*${API}/status/`, () =>
      HttpResponse.json({
        versions: [
          { component: 'core', version: '3.0.0' },
          { component: 'deb', version: '3.0.0' },
        ],
        content_settings: {
          content_origin: 'https://pulp.example',
          content_path_prefix: '/pulp/content/',
        },
      }),
    ),
  );
  return lab;
}

const upstream = (overrides: Partial<Remote> = {}) =>
  pluginRemote('deb', {
    name: 'upstream',
    url: 'https://deb.example/debian/',
    policy: 'on_demand',
    distributions: 'bookworm',
    components: null,
    architectures: null,
    gpgkey: null,
    sync_sources: false,
    sync_udebs: false,
    sync_installer: false,
    ...overrides,
  });

const manuals = (overrides: Partial<Repository> = {}) =>
  pluginRepository('deb', {
    name: 'bookworm-mirror',
    autopublish: true,
    publish_upstream_release_fields: false,
    ...overrides,
  });

const save = () => screen.getByRole('button', { name: 'Save' });
const nameField = () => screen.findByRole('textbox', { name: 'Name' });
const urlField = () => screen.getByRole('textbox', { name: /^URL/ });
const distributionsField = () =>
  screen.getByRole('textbox', { name: /^Distributions/ });

// The Details rows as label -> the element holding the value.
async function detailRows(first: string) {
  const list = (await screen.findByText(first)).closest('dl') as HTMLElement;
  const rows = new Map<string, HTMLElement>();
  for (const group of Array.from(list.querySelectorAll(':scope > div'))) {
    rows.set(
      group.querySelector('dt')?.textContent as string,
      group.querySelector('dd') as HTMLElement,
    );
  }
  return rows;
}

describe(
  'Integration: the deb remote form built from the descriptor',
  { tags: ['integration'] },
  () => {
    it('keeps Save off until the name, the URL and the distributions are given, and marks the distributions as required', async () => {
      serveLab();
      const { user } = render('/deb/remote/new');

      await user.type(await nameField(), 'upstream');
      await user.type(urlField(), 'https://deb.example/debian/');
      expect(save()).toBeDisabled();
      expect(distributionsField()).toBeRequired();

      await user.type(distributionsField(), 'bookworm');
      expect(save()).toBeEnabled();

      await user.clear(distributionsField());
      await user.type(distributionsField(), '   ');
      expect(save()).toBeDisabled();
    });

    it('sends the apt fields as typed with the default policy and nothing for a field left empty', async () => {
      serveLab();
      const { user } = render('/deb/remote/new');

      await user.type(await nameField(), 'upstream');
      await user.type(urlField(), 'https://deb.example/debian');
      await user.type(distributionsField(), 'bookworm bookworm-updates');
      await user.type(
        screen.getByRole('textbox', { name: /^Components/ }),
        'main contrib',
      );
      await user.click(save());

      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]).toStrictEqual({
        name: 'upstream',
        url: 'https://deb.example/debian/',
        policy: 'on_demand',
        tls_validation: true,
        distributions: 'bookworm bookworm-updates',
        components: 'main contrib',
        sync_sources: false,
        sync_udebs: false,
        sync_installer: false,
      });
      await waitFor(() =>
        expect(screen.getByTestId('location')).toHaveTextContent(
          /^\/deb\/remotes\/upstream\/?$/,
        ),
      );
    });

    it('takes the GPG key from an uploaded file and sends it with the sync choices that were ticked', async () => {
      serveLab();
      const { user } = render('/deb/remote/new');

      await user.type(await nameField(), 'upstream');
      await user.type(urlField(), 'https://deb.example/debian/');
      await user.type(distributionsField(), 'bookworm');
      const key =
        '-----BEGIN PGP PUBLIC KEY BLOCK-----\nabc\n-----END PGP PUBLIC KEY BLOCK-----';
      // the GPG key is the first file input: the advanced options are closed
      const uploads = document.querySelectorAll('input[type="file"]');
      await user.upload(
        uploads[0] as HTMLInputElement,
        new File([key], 'release.asc', { type: 'text/plain' }),
      );
      await waitFor(() =>
        expect(
          screen.getByLabelText(/^GPG key/, { selector: 'textarea' }),
        ).toHaveValue(key),
      );
      await user.click(
        screen.getByRole('checkbox', { name: /Source packages will be/ }),
      );
      await user.click(
        screen.getByRole('checkbox', { name: /Installer files will be/ }),
      );
      await user.click(save());

      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]).toMatchObject({
        gpgkey: key,
        sync_sources: true,
        sync_udebs: false,
        sync_installer: true,
      });
    });

    it('opens an existing remote with its values, keeps Save off for emptied distributions and sends only a changed field', async () => {
      serveLab({
        remotes: [upstream({ components: 'main', architectures: 'amd64' })],
      });
      const { user } = render('/deb/remotes/upstream/edit');

      await screen.findByDisplayValue('upstream');
      expect(distributionsField()).toHaveValue('bookworm');
      expect(screen.getByRole('textbox', { name: /^Components/ })).toHaveValue(
        'main',
      );
      expect(
        screen.getByRole('textbox', { name: /^Architectures/ }),
      ).toHaveValue('amd64');

      await user.clear(distributionsField());
      expect(save()).toBeDisabled();

      await user.type(distributionsField(), 'trixie');
      await user.clear(screen.getByRole('textbox', { name: /^Components/ }));
      await user.click(save());

      await waitFor(() => expect(patched).toHaveLength(1));
      expect(patched[0]).toStrictEqual({
        distributions: 'trixie',
        components: null,
      });
    });
  },
);

describe(
  'Integration: the deb remote list and Details',
  { tags: ['integration'] },
  () => {
    it('lists the remotes with their distributions and shows --- for a remote without any', async () => {
      serveLab({
        remotes: [
          upstream({ name: 'main-mirror', distributions: 'bookworm trixie' }),
          upstream({ name: 'bare', distributions: '' }),
        ],
      });
      render('/deb/remotes');

      const table = await screen.findByRole('grid', { name: 'Remotes' });
      const headers = within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent);
      for (const title of ['Remote name', 'URL', 'Distributions']) {
        expect(headers.map((header) => header?.trim())).toContain(title);
      }
      const row = (name: string) =>
        screen.getByRole('link', { name }).closest('tr') as HTMLElement;
      expect(row('main-mirror')).toHaveTextContent('bookworm trixie');
      expect(row('bare')).toHaveTextContent('---');
      expect(
        within(row('main-mirror')).getByRole('link', { name: 'main-mirror' }),
      ).toHaveAttribute('href', '/deb/remotes/main-mirror/');
    });

    it('shows the apt rows of a remote, with the GPG key as a code block', async () => {
      const key = '-----BEGIN PGP PUBLIC KEY BLOCK-----\nabc';
      serveLab({
        remotes: [
          upstream({
            components: 'main',
            architectures: null,
            sync_udebs: true,
            gpgkey: key,
          }),
        ],
      });
      render('/deb/remotes/upstream/');

      const rows = await detailRows('Remote name');
      expect(rows.get('Distributions')).toHaveTextContent('bookworm');
      expect(rows.get('Components')).toHaveTextContent('main');
      expect(rows.get('Architectures')).toHaveTextContent('All');
      expect(rows.get('Sync sources')).toHaveTextContent('Disabled');
      expect(rows.get('Sync installer packages')).toHaveTextContent('Enabled');
      expect(rows.get('Sync installer files')).toHaveTextContent('Disabled');
      expect(rows.get('GPG key')).toHaveTextContent('BEGIN PGP PUBLIC KEY');
    });
  },
);

describe(
  'Integration: the deb repository screens',
  { tags: ['integration'] },
  () => {
    it('shows the rows of every repository and the deb rows in one list', async () => {
      serveLab({ repositories: [manuals({ retain_repo_versions: 5 })] });
      render('/deb/repositories/bookworm-mirror/');

      const rows = await detailRows('Repository name');
      expect(Array.from(rows.keys())).toEqual([
        'Repository name',
        'Description',
        'Retained version count',
        'Autopublish',
        'Publish upstream release fields',
        'Signing service',
        'Repository URL',
        'Labels',
        'Remote',
        'Last sync',
      ]);
      expect(rows.get('Retained version count')).toHaveTextContent('5');
      expect(rows.get('Autopublish')).toHaveTextContent('Enabled');
      expect(rows.get('Publish upstream release fields')).toHaveTextContent(
        'Disabled',
      );
      expect(rows.get('Signing service')).toHaveTextContent('None');
    });

    it('names the signing service of the repository on the Details tab, with its fingerprint', async () => {
      const service = signingService({
        name: 'zz-apt-release',
        pubkey_fingerprint: 'AAAA1111',
      });
      serveLab({
        repositories: [manuals({ signing_service: service.pulp_href })],
        signingServices: [service],
      });
      render('/deb/repositories/bookworm-mirror/');

      const rows = await detailRows('Repository name');
      expect(
        await within(rows.get('Signing service') as HTMLElement).findByText(
          'zz-apt-release (AAAA1111)',
        ),
      ).toBeInTheDocument();
    });

    it('shows the signing service of each release when there are any, and no such row when there are none', async () => {
      const first = signingService({
        name: 'zz-apt-release',
        pubkey_fingerprint: 'AAAA1111',
      });
      const second = signingService({
        name: 'zz-other',
        pubkey_fingerprint: 'BBBB2222',
      });
      serveLab({
        repositories: [
          manuals({
            signing_service_release_overrides: {
              bookworm: first.pulp_href,
              trixie: second.pulp_href,
            },
          }),
        ],
        signingServices: [first, second],
      });
      const view = render('/deb/repositories/bookworm-mirror/');

      const rows = await detailRows('Repository name');
      const row = rows.get('Signing service per release') as HTMLElement;
      expect(
        await within(row).findByText('bookworm: zz-apt-release (AAAA1111)'),
      ).toBeInTheDocument();
      expect(
        within(row).getByText('trixie: zz-other (BBBB2222)'),
      ).toBeInTheDocument();
      view.unmount();

      serveLab({
        repositories: [manuals({ signing_service_release_overrides: {} })],
      });
      render('/deb/repositories/bookworm-mirror/');
      const without = await detailRows('Repository name');
      expect(without.has('Signing service per release')).toBe(false);
    });

    it('shows a service of a release as set when the services cannot be listed', async () => {
      serveLab({
        repositories: [
          manuals({
            signing_service:
              '/pulp/api/v3/signing-services/00000000-0000-4000-8000-0000000000aa/',
            signing_service_release_overrides: {
              bookworm:
                '/pulp/api/v3/signing-services/00000000-0000-4000-8000-0000000000aa/',
            },
          }),
        ],
      });
      server.use(
        http.get(`*${API}/signing-services/`, () =>
          HttpResponse.json({ detail: 'refused' }, { status: 403 }),
        ),
      );
      render('/deb/repositories/bookworm-mirror/');

      const rows = await detailRows('Repository name');
      expect(
        await within(
          rows.get('Signing service per release') as HTMLElement,
        ).findByText('bookworm: Set (name not readable)'),
      ).toBeInTheDocument();
      expect(
        within(rows.get('Signing service') as HTMLElement).getByText(
          'Set (name not readable)',
        ),
      ).toBeInTheDocument();
    });

    it('lists the repositories with a Sync, Edit, Delete menu where a remote is set and no Sync where it is not', async () => {
      const remote = upstream();
      serveLab({
        remotes: [remote],
        repositories: [
          manuals({ name: 'synced', remote: remote.pulp_href }),
          manuals({ name: 'alone' }),
        ],
      });
      const { user } = render('/deb/repositories');

      await screen.findByRole('link', { name: 'synced' });
      const menu = async (name: string) => {
        const row = screen
          .getByRole('link', { name })
          .closest('tr') as HTMLElement;
        await user.click(within(row).getByRole('button', { name: /actions/i }));
        return screen.getAllByRole('menuitem').map((item) => item.textContent);
      };

      expect(await menu('synced')).toEqual(['Sync', 'Edit', 'Delete']);
      await user.keyboard('{Escape}');
      expect(await menu('alone')).toEqual(['Edit', 'Delete']);
    });

    it('names the suites and components of the publication a distribution serves in the APT sources', async () => {
      const repository = manuals();
      serveLab({
        repositories: [repository],
        distributions: [
          pluginDistribution('deb', {
            name: 'bookworm-dist',
            base_path: 'bookworm',
            base_url: 'https://pulp.example/pulp/content/bookworm/',
            repository: repository.pulp_href,
          }),
        ],
        publications: [
          pluginPublication('deb', { repository: repository.pulp_href }),
        ],
      });
      const { user } = render(
        '/deb/repositories/bookworm-mirror/distributions',
      );
      await openSnippets(user, 'bookworm-dist', 'APT sources');

      const text = await screen.findByText(/Suites: default/);
      expect(text.textContent).toContain('Components: all');
    });

    it('shows the command line of a distribution with the suite left to fill in, quoted', async () => {
      const repository = manuals();
      serveLab({
        repositories: [repository],
        distributions: [
          pluginDistribution('deb', {
            name: 'bookworm-dist',
            base_path: 'bookworm',
            base_url: 'https://pulp.example/pulp/content/bookworm/',
            repository: repository.pulp_href,
          }),
        ],
        publications: [
          pluginPublication('deb', { repository: repository.pulp_href }),
        ],
      });
      const { user } = render(
        '/deb/repositories/bookworm-mirror/distributions',
      );
      await openSnippets(user, 'bookworm-dist', 'CLI configuration');

      const line = await screen.findByText(/--distributions/);
      expect(line.textContent).toBe(
        "pulp deb remote create --name 'bookworm-mirror' --url 'https://pulp.example/pulp/content/bookworm/' --distributions '<suite>'",
      );
    });
  },
);

describe('Integration: the deb sync dialog', { tags: ['integration'] }, () => {
  it('starts with mirror off even for a repository that publishes by itself, optimize on, and sends them with the remote', async () => {
    const repository = pluginRepository('deb', {
      name: 'bookworm-mirror',
      autopublish: true,
      remote: `${REMOTE_PATH}00000000-0000-4000-8000-000000000999/`,
    });
    serveSyncLab({ repository });
    const syncs: Record<string, unknown>[] = [];
    server.use(
      http.post(
        `*${API}/repositories/deb/apt/:id/sync/`,
        async ({ request }) => {
          syncs.push((await request.json()) as Record<string, unknown>);
          return HttpResponse.json({ task: TASK_HREF }, { status: 202 });
        },
      ),
    );
    const { user } = renderWithProviders(
      <SyncDialog
        descriptor={debDescriptor}
        repository={repository}
        onClose={() => undefined}
      />,
    );

    const mirror = screen.getByRole('switch', {
      name: /Content not present in remote repository/,
    });
    expect(mirror).not.toBeChecked();
    expect(mirror).toBeEnabled();
    expect(
      screen.getByRole('switch', { name: /Only perform the sync if changes/ }),
    ).toBeChecked();
    await user.click(screen.getByRole('button', { name: /^Sync/ }));

    await waitFor(() => expect(syncs).toHaveLength(1));
    expect(syncs[0]).toStrictEqual({
      remote: repository.remote,
      mirror: false,
      optimize: true,
    });
  });
});

// The actions of a deb list follow the permissions held on every deb object.
// A role granted on one repository is not consulted: the screens show what
// the account may do everywhere, which hides an action the server would allow
// rather than showing one it would refuse.
describe(
  'Integration: who may act on deb repositories',
  { tags: ['integration'] },
  () => {
    const CHANGE = 'deb.change_aptrepository';
    const DELETE = 'deb.delete_aptrepository';
    const SYNC = 'deb.sync_aptrepository';
    const OWNER = 'deb.aptrepository_owner';
    const stops: { stop: () => void }[] = [];

    afterEach(() => {
      for (const served of stops.splice(0)) {
        served.stop();
      }
    });

    function serveAccount(held: string[]) {
      stops.push(servePermissions({ id: 7, isStaff: false, own: [held] }));
    }

    // The roles of the account on single repositories, as the server lists them.
    function serveOwnerOf(repository: Repository) {
      server.use(
        listOf(
          `${API}/users/7/roles/`,
          [roleAssignment(OWNER, repository.pulp_href)],
          {
            pageSize: 1000,
            matching: (row, query) =>
              query.get('content_object') !== 'null' ||
              row.content_object === null,
            projected: projectedBy,
          },
        ).handler,
        http.get(`*${API}/roles/`, () =>
          HttpResponse.json(
            page([role({ name: OWNER, permissions: [CHANGE, DELETE, SYNC] })]),
          ),
        ),
      );
    }

    const rowOf = (name: string) =>
      screen.getByRole('link', { name }).closest('tr') as HTMLElement;

    it('offers the row actions to an account that holds the permissions on every repository', async () => {
      serveAccount([CHANGE, DELETE, SYNC]);
      const remote = upstream();
      serveLab({
        remotes: [remote],
        repositories: [manuals({ name: 'mirror', remote: remote.pulp_href })],
      });
      const { user } = render('/deb/repositories');

      await screen.findByRole('link', { name: 'mirror' });
      await user.click(
        within(rowOf('mirror')).getByRole('button', { name: /actions/i }),
      );

      expect(
        screen.getAllByRole('menuitem').map((item) => item.textContent),
      ).toEqual(['Sync', 'Edit', 'Delete']);
    });

    it('shows an account that may only view neither the add button nor a row action', async () => {
      serveAccount(['deb.view_aptrepository']);
      serveLab({ repositories: [manuals({ name: 'viewed' })] });
      render('/deb/repositories');

      const table = await screen.findByRole('grid', { name: 'Repositories' });
      await waitFor(() =>
        expect(table).toHaveAttribute('data-columns-loaded', 'true'),
      );

      expect(
        screen.queryByRole('button', { name: 'Add repository' }),
      ).toBeNull();
      expect(
        within(rowOf('viewed')).queryByRole('button', { name: /actions/i }),
      ).toBeNull();
    });

    it('offers no row action for a repository the account holds a role on, and reads no role of it', async () => {
      const owned = manuals({ name: 'owned' });
      serveAccount([]);
      serveLab({ repositories: [owned] });
      serveOwnerOf(owned);
      const seen: string[] = [];
      server.events.on('request:start', ({ request }) => {
        seen.push(new URL(request.url).pathname + new URL(request.url).search);
      });
      render('/deb/repositories');

      const table = await screen.findByRole('grid', { name: 'Repositories' });
      await waitFor(() =>
        expect(table).toHaveAttribute('data-columns-loaded', 'true'),
      );

      expect(
        within(rowOf('owned')).queryByRole('button', { name: /actions/i }),
      ).toBeNull();
      expect(
        seen.filter((path) => /\/roles\/\?.*fields=|my_permissions/.test(path)),
      ).toEqual([]);
      server.events.removeAllListeners();
    });
  },
);

describe(
  'Integration: the deb repository forms',
  { tags: ['integration'] },
  () => {
    it('creates a repository that does not publish by itself and publishes the upstream release fields, as the server does when told nothing', async () => {
      serveLab();
      const { user } = render('/deb/repository/new');

      await user.type(
        await screen.findByRole('textbox', { name: /Name/ }),
        'bookworm-mirror',
      );
      expect(
        screen.getByRole('checkbox', {
          name: /Publish new versions automatically/,
        }),
      ).not.toBeChecked();
      expect(
        screen.getByRole('checkbox', {
          name: /Publish the release fields of the upstream repository/,
        }),
      ).toBeChecked();
      await user.click(screen.getByRole('button', { name: /^Save/ }));

      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]).toMatchObject({
        name: 'bookworm-mirror',
        autopublish: false,
        publish_upstream_release_fields: true,
      });
      await waitFor(() =>
        expect(screen.getByTestId('location')).toHaveTextContent(
          /^\/deb\/repositories\/bookworm-mirror\/?$/,
        ),
      );
    });

    it('edits a repository with one PATCH of the box that was changed and offers no distribution', async () => {
      serveLab({ repositories: [manuals()] });
      const { user } = render('/deb/repositories/bookworm-mirror/edit');

      const upstreamFields = await screen.findByRole('checkbox', {
        name: /Publish the release fields of the upstream repository/,
      });
      expect(upstreamFields).not.toBeChecked();
      expect(
        screen.getByRole('checkbox', {
          name: /Publish new versions automatically/,
        }),
      ).toBeChecked();
      expect(
        screen.queryByRole('checkbox', { name: /Create a distribution/ }),
      ).toBeNull();

      await user.click(upstreamFields);
      await user.click(screen.getByRole('button', { name: /^Save/ }));

      await waitFor(() => expect(patched).toHaveLength(1));
      expect(patched[0]).toStrictEqual({
        publish_upstream_release_fields: true,
      });
    });

    it('sends no request and says nothing changed when Save is pressed without a change', async () => {
      serveLab({ repositories: [manuals()] });
      const { user } = render('/deb/repositories/bookworm-mirror/edit');

      await screen.findByRole('checkbox', {
        name: /Publish the release fields of the upstream repository/,
      });
      await user.click(screen.getByRole('button', { name: /^Save/ }));

      expect(await screen.findByText(/Nothing changed/)).toBeInTheDocument();
      expect(patched).toEqual([]);
    });

    describe('the signing service', () => {
      const FIRST = signingService({
        name: 'zz-apt-release',
        pubkey_fingerprint: 'AAAA1111',
      });
      const SECOND = signingService({
        name: 'zz-other',
        pubkey_fingerprint: 'BBBB2222',
      });
      const field = () =>
        screen.findByRole('combobox', { name: /^Signing service/ });

      it('offers the services by name and fingerprint and sends the address of the one chosen, and nothing else', async () => {
        serveLab({
          repositories: [manuals()],
          signingServices: [SECOND, FIRST],
        });
        const { user } = render('/deb/repositories/bookworm-mirror/edit');

        const select = await field();
        await screen.findByRole('option', {
          name: 'zz-apt-release (AAAA1111)',
        });
        expect(select).toHaveValue('');
        await user.selectOptions(select, FIRST.pulp_href);
        await user.click(save());

        await waitFor(() => expect(patched).toHaveLength(1));
        expect(patched[0]).toStrictEqual({ signing_service: FIRST.pulp_href });
      });

      it('opens a repository with its service selected and sends null when None is chosen', async () => {
        serveLab({
          repositories: [manuals({ signing_service: FIRST.pulp_href })],
          signingServices: [FIRST, SECOND],
        });
        const { user } = render('/deb/repositories/bookworm-mirror/edit');

        const select = await field();
        await screen.findByRole('option', {
          name: 'zz-apt-release (AAAA1111)',
        });
        expect(select).toHaveValue(FIRST.pulp_href);
        await user.selectOptions(select, '');
        await user.click(save());

        await waitFor(() => expect(patched).toHaveLength(1));
        expect(patched[0]).toStrictEqual({ signing_service: null });
      });

      describe('when the services cannot be listed', () => {
        const refuse = (status: number) =>
          server.use(
            http.get(`*${API}/signing-services/`, () =>
              HttpResponse.json({ detail: 'refused' }, { status }),
            ),
          );

        it.each([
          [403, 'Signing services cannot be listed with this account'],
          [500, /Signing services could not be loaded/],
        ])(
          'keeps a service the repository has when another field is saved (list answered %i)',
          async (status, reason) => {
            serveLab({
              repositories: [manuals({ signing_service: FIRST.pulp_href })],
            });
            refuse(status);
            const { user } = render('/deb/repositories/bookworm-mirror/edit');

            expect(await screen.findByText(reason)).toBeInTheDocument();
            const select = await field();
            expect(select).toBeDisabled();
            expect(select).toHaveValue(FIRST.pulp_href);
            await user.click(
              screen.getByRole('checkbox', {
                name: /Publish new versions automatically/,
              }),
            );
            await user.click(save());

            await waitFor(() => expect(patched).toHaveLength(1));
            expect(patched[0]).toStrictEqual({ autopublish: false });
          },
        );

        it('creates a repository without sending a signing service', async () => {
          serveLab();
          refuse(403);
          const { user } = render('/deb/repository/new');

          await user.type(
            await screen.findByRole('textbox', { name: /Name/ }),
            'bookworm-mirror',
          );
          await screen.findByText(
            'Signing services cannot be listed with this account',
          );
          await user.click(screen.getByRole('button', { name: /^Save/ }));

          await waitFor(() => expect(posted).toHaveLength(1));
          expect(posted[0]).not.toHaveProperty('signing_service');
        });
      });

      it('creates a repository without a signing service when None stays chosen, sending no signing service', async () => {
        serveLab({ signingServices: [FIRST] });
        const { user } = render('/deb/repository/new');

        await user.type(
          await screen.findByRole('textbox', { name: /Name/ }),
          'bookworm-mirror',
        );
        await screen.findByRole('option', {
          name: 'zz-apt-release (AAAA1111)',
        });
        await user.click(screen.getByRole('button', { name: /^Save/ }));

        await waitFor(() => expect(posted).toHaveLength(1));
        expect(posted[0]).not.toHaveProperty('signing_service');
      });

      it('creates a repository with the service that was chosen', async () => {
        serveLab({ signingServices: [FIRST] });
        const { user } = render('/deb/repository/new');

        await user.type(
          await screen.findByRole('textbox', { name: /Name/ }),
          'bookworm-mirror',
        );
        await screen.findByRole('option', {
          name: 'zz-apt-release (AAAA1111)',
        });
        await user.selectOptions(await field(), FIRST.pulp_href);
        await user.click(screen.getByRole('button', { name: /^Save/ }));

        await waitFor(() => expect(posted).toHaveLength(1));
        expect(posted[0]).toMatchObject({ signing_service: FIRST.pulp_href });
      });

      it('shows the reason under the field when the server refuses the service, and keeps the form open', async () => {
        serveLab({
          repositories: [manuals()],
          signingServices: [FIRST],
        });
        server.use(
          http.patch(`*${REPOSITORY_PATH}:id/`, async ({ request }) => {
            patched.push((await request.json()) as Record<string, unknown>);
            return HttpResponse.json(
              {
                signing_service: ['Invalid hyperlink - Object does not exist.'],
              },
              { status: 400 },
            );
          }),
        );
        const { user } = render('/deb/repositories/bookworm-mirror/edit');

        await screen.findByRole('option', {
          name: 'zz-apt-release (AAAA1111)',
        });
        await user.selectOptions(await field(), FIRST.pulp_href);
        await user.click(save());

        expect(
          await screen.findByText('Invalid hyperlink - Object does not exist.'),
        ).toBeInTheDocument();
        expect(patched).toStrictEqual([{ signing_service: FIRST.pulp_href }]);
        expect(screen.getByTestId('location')).toHaveTextContent(/edit/);
        expect(await field()).toHaveValue(FIRST.pulp_href);
      });

      it('says in the help that only a service registered for apt Release files is accepted', async () => {
        serveLab({ repositories: [manuals()] });
        const { user } = render('/deb/repositories/bookworm-mirror/edit');

        const group = (await field()).closest(
          '.pf-v6-c-form__group',
        ) as HTMLElement;
        await user.click(
          within(group).getByRole('button', { name: 'More information' }),
        );

        expect(
          await screen.findByText(
            /Only a service registered for apt Release files is accepted/,
          ),
        ).toBeInTheDocument();
      });
    });
  },
);
