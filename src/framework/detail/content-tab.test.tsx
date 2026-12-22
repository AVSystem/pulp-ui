import { msg } from '@lingui/core/macro';
import { act, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { useEffect, useState } from 'react';
import { useLocation, useRoutes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppContextProvider } from 'src/app-context';
import { guardRoutes } from 'src/app-routes';
import fileDescriptor from 'src/descriptors/file/descriptor';
import type {
  ContentEntity,
  ContentListParams,
} from 'src/entities/plugin/content';
import { resetSessionEvents } from 'src/session/session-events';
import { type IIntervals, trackIntervals } from 'src/test-utils/intervals';
import { PermissionsKnown, servePermissions } from 'src/test-utils/permissions';
import {
  distributionListHandler,
  listOf,
  pluginListHandler,
  pluginRepository,
  projectedBy,
  publicationListHandler,
  taskListHandler,
  taskRow,
  versionSummaryHandler,
} from 'src/test-utils/pulp';
import { renderWithProviders } from 'src/test-utils/render';
import { server } from 'src/test-utils/server';
import type { CopyDef } from '../descriptor';
import { PLUGIN_MANIFESTS, type PluginManifest } from '../manifest';
import { frameworkRoutes } from '../routes';
import { WATCH_POLL_MS, WatchedTasksProvider } from '../watched-tasks';
import {
  ContentList,
  type ContentListConfig,
  type RowExtras,
} from './content-tab';

// The Content tab of a file repository as a user meets it: routed from the
// manifest, drawn from the file descriptor and answered by a server that holds
// versions, cuts every row to the fields a request asks for and starts a task
// for every change of content.

const API = '/pulp/api/v3';
const FILES = `${API}/content/file/files/`;
const TASK_ID = '00000000-0000-4000-8000-0000000000bb';
const TASK_HREF = `${API}/tasks/${TASK_ID}/`;

const FILE: PluginManifest = {
  ...(PLUGIN_MANIFESTS.find(
    ({ plugin }) => plugin === 'file',
  ) as PluginManifest),
  onFramework: true,
};

let permissions: { stop: () => void };
let intervals: IIntervals;

beforeEach(() => {
  permissions = servePermissions({ id: 7, isStaff: true });
  intervals = trackIntervals();
});

afterEach(() => {
  permissions.stop();
  intervals.restore();
  resetSessionEvents();
});

function Routed() {
  const { pathname, search } = useLocation();

  return (
    <>
      <p data-testid='location'>{`${pathname}${search}`}</p>
      {useRoutes(guardRoutes(frameworkRoutes([FILE])))}
    </>
  );
}

function render(route = '/file/repositories/tools/content') {
  return renderWithProviders(
    <AppContextProvider>
      <PermissionsKnown>
        <WatchedTasksProvider>
          <Routed />
        </WatchedTasksProvider>
      </PermissionsKnown>
    </AppContextProvider>,
    { route, signedIn: true },
  );
}

interface Row {
  pulp_href: string;
  relative_path: string;
  pulp_created: string;
  pulp_labels: Record<string, string | null>;
  // a field the tab never asks for
  sha256: string;
}

const row = (n: number, overrides: Partial<Row> = {}): Row => ({
  pulp_href: `${FILES}00000000-0000-4000-8000-${String(n).padStart(12, '0')}/`,
  relative_path: `docs/file-${String(n).padStart(3, '0')}.txt`,
  pulp_created: '2024-03-04T10:00:00.000000Z',
  pulp_labels: {},
  sha256: 'a checksum the tab does not read',
  ...overrides,
});

// The file repository "tools" with versions 0 and 1; version 0 holds the rows
// of `before`, and a removal moves the repository to version 1, which holds the
// rows that are left. Every modify request is recorded with its body.
function serveLab({
  rows,
  removing = [],
  repositoryOverrides = {},
  answer = () => HttpResponse.json({ task: TASK_HREF }, { status: 202 }),
}: {
  rows: Row[];
  // the hrefs the new version no longer holds
  removing?: string[];
  repositoryOverrides?: Partial<ReturnType<typeof pluginRepository>>;
  answer?: () => Response | Promise<Response>;
}) {
  const repository = pluginRepository('file', {
    name: 'tools',
    ...repositoryOverrides,
  });
  const first = `${repository.pulp_href}versions/0/`;
  const second = `${repository.pulp_href}versions/1/`;
  const holds = new Map<string, Set<string>>([
    [first, new Set(rows.map((each) => each.pulp_href))],
    [
      second,
      new Set(
        rows
          .map((each) => each.pulp_href)
          .filter((href) => !removing.includes(href)),
      ),
    ],
  ]);
  const modifies: { path: string; body: unknown }[] = [];
  const labelWrites: { href: string; action: string; body: unknown }[] = [];
  const taskState = { state: 'running', reads: 0 };

  const files = listOf(FILES, rows, {
    pageSize: 1000,
    matching: (each, query) =>
      holds.get(query.get('repository_version') ?? '')?.has(each.pulp_href) ===
      true,
    ordered: (selected, query) => {
      const ordering = query.get('ordering');
      if (!ordering) {
        return selected;
      }
      const field = ordering.replace(/^-/, '') as keyof Row;
      const sorted = [...selected].sort((a, b) =>
        String(a[field]).localeCompare(String(b[field])),
      );
      return ordering.startsWith('-') ? sorted.reverse() : sorted;
    },
    projected: projectedBy,
  });

  server.use(
    pluginListHandler('file', 'repository', [repository], { pageSize: 1000 })
      .handler,
    pluginListHandler('file', 'remote', [], { pageSize: 1000 }).handler,
    distributionListHandler('file', []).handler,
    publicationListHandler('file', []).handler,
    versionSummaryHandler({ patched: true, versions: [] }).handler,
    taskListHandler([]).handler,
    listOf(`${API}/roles/`, [], { pageSize: 1000 }).handler,
    files.handler,
    http.post(`*${repository.pulp_href}modify/`, async ({ request }) => {
      modifies.push({
        path: new URL(request.url).pathname,
        body: await request.json(),
      });
      return answer();
    }),
    http.post(`*${FILES}:id/:action/`, async ({ params, request }) => {
      const action = String(params.action);
      if (action !== 'set_label' && action !== 'unset_label') {
        return HttpResponse.json({}, { status: 404 });
      }
      const body = (await request.json()) as { key: string; value?: string };
      const href = `${FILES}${params.id}/`;
      labelWrites.push({ href, action, body });
      const target = rows.find((each) => each.pulp_href === href);
      if (target && action === 'set_label') {
        target.pulp_labels[body.key] = body.value ?? null;
      }
      if (target && action === 'unset_label') {
        delete target.pulp_labels[body.key];
      }
      return HttpResponse.json(body);
    }),
    http.get(`*${TASK_HREF}`, () => {
      taskState.reads += 1;
      return HttpResponse.json(
        taskRow({ pulp_href: TASK_HREF, state: taskState.state }),
      );
    }),
  );

  return {
    repository,
    first,
    second,
    modifies,
    labelWrites,
    queries: files.queries,
    // The task ends and the repository is on its new version.
    finish: async () => {
      await waitFor(() => expect(taskState.reads).toBeGreaterThan(0));
      taskState.state = 'completed';
      repository.latest_version_href = second;
      intervals.run(WATCH_POLL_MS);
    },
  };
}

const table = () => screen.findByRole('grid', { name: 'Files' });
const bodyRows = (grid: HTMLElement) =>
  within(grid)
    .getAllByRole('row')
    .filter((each) => within(each).queryAllByRole('columnheader').length === 0);
const removeButton = () =>
  screen.findByRole('button', { name: 'Remove from repository' });

async function tick(
  user: ReturnType<typeof render>['user'],
  ...paths: string[]
) {
  for (const path of paths) {
    await user.click(
      await screen.findByRole('checkbox', { name: `Select ${path}` }),
    );
  }
}

describe(
  'Integration: the Content tab of a file repository',
  { tags: ['integration'] },
  () => {
    it('lists the files of the latest version with their path, creation time and labels, and asks for the fields it shows', async () => {
      const lab = serveLab({ rows: [row(1), row(2), row(3)] });
      render();

      const grid = await table();
      await within(grid).findByText('docs/file-001.txt');

      const headers = within(grid)
        .getAllByRole('columnheader')
        .map((header) => header.textContent?.trim())
        .filter(Boolean);
      expect(headers).toEqual(['Relative path', 'Created', 'Labels']);
      expect(bodyRows(grid)).toHaveLength(3);
      const query = lab.queries[0] as URLSearchParams;
      expect(query.get('repository_version')).toBe(
        lab.repository.latest_version_href,
      );
      expect(query.get('ordering')).toBe('relative_path');
      expect(query.getAll('fields')).toContain('relative_path');
      expect(query.getAll('fields')).toContain('pulp_labels');
      expect(query.getAll('fields')).not.toContain('sha256');
      expect(screen.getByRole('link', { name: 'Content' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      // a type that declares no grouping has no layout switch
      expect(screen.queryByRole('button', { name: 'File list' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Grouped' })).toBeNull();
    });

    it('shows the empty state and sends no content request for a repository that has no version', async () => {
      const lab = serveLab({
        rows: [row(1)],
        repositoryOverrides: { latest_version_href: null },
      });
      render();

      expect(
        await screen.findByText('No files in the latest version'),
      ).toBeVisible();
      expect(lab.queries).toHaveLength(0);
    });

    it('offers check boxes to a user who may modify the repository only', async () => {
      permissions.stop();
      permissions = servePermissions({
        id: 7,
        isStaff: false,
        own: [['file.view_filerepository']],
      });
      serveLab({ rows: [row(1), row(2)] });
      render();

      const grid = await table();
      await within(grid).findByText('docs/file-002.txt');

      expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
      expect(
        screen.queryByRole('button', { name: 'Remove from repository' }),
      ).toBeNull();
    });

    it('offers check boxes to a user who holds the modify permission', async () => {
      permissions.stop();
      permissions = servePermissions({
        id: 7,
        isStaff: false,
        own: [['file.modify_filerepository']],
      });
      serveLab({ rows: [row(1), row(2)] });
      render();

      const grid = await table();
      await within(grid).findByText('docs/file-002.txt');

      expect(within(grid).getAllByRole('checkbox')).toHaveLength(3);
      expect(await removeButton()).toBeDisabled();
      expect(screen.queryByRole('button', { name: 'Copy to...' })).toBeNull();
    });

    describe('of a plugin that copies content', () => {
      beforeEach(() => {
        (fileDescriptor.repository as { copy?: CopyDef }).copy = {
          copy: async () => ({ task: TASK_HREF, path: 'copy', refused: false }),
          actionLabel: msg`Add packages from another repository`,
          note: msg`A note.`,
          taskLabel: (name) => msg`Copy of packages to ${name}`,
        };
      });

      afterEach(() => {
        delete (fileDescriptor.repository as { copy?: CopyDef }).copy;
      });

      it('offers Copy to... beside Remove to a holder of the modify permission, disabled until a row is ticked', async () => {
        permissions.stop();
        permissions = servePermissions({
          id: 7,
          isStaff: false,
          own: [['file.modify_filerepository']],
        });
        serveLab({ rows: [row(1), row(2)] });
        const { user } = render();

        const grid = await table();
        await within(grid).findByText('docs/file-002.txt');
        const copyTo = await screen.findByRole('button', {
          name: 'Copy to...',
        });

        expect(copyTo).toBeDisabled();
        expect(await removeButton()).toBeVisible();
        await tick(user, 'docs/file-001.txt');
        expect(copyTo).toBeEnabled();
      });

      it('offers neither selection nor Copy to... to a user without the permission', async () => {
        permissions.stop();
        permissions = servePermissions({
          id: 7,
          isStaff: false,
          own: [['file.view_filerepository']],
        });
        serveLab({ rows: [row(1), row(2)] });
        render();

        const grid = await table();
        await within(grid).findByText('docs/file-002.txt');

        expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
        expect(screen.queryByRole('button', { name: 'Copy to...' })).toBeNull();
      });
    });

    it('offers Upload to a holder of the modify permission and opens the upload dialog', async () => {
      permissions.stop();
      permissions = servePermissions({
        id: 7,
        isStaff: false,
        own: [['file.modify_filerepository']],
      });
      serveLab({ rows: [row(1)] });
      const { user } = render();

      await user.click(await screen.findByRole('button', { name: 'Upload' }));

      expect(
        await screen.findByRole('heading', { name: 'Upload files' }),
      ).toBeVisible();
    });

    it('offers Upload also when the repository holds nothing yet', async () => {
      serveLab({
        rows: [],
        repositoryOverrides: { latest_version_href: null },
      });
      render();

      expect(
        await screen.findByRole('button', { name: 'Upload' }),
      ).toBeEnabled();
    });

    it('offers no Upload to a user who may not modify the repository', async () => {
      permissions.stop();
      permissions = servePermissions({
        id: 7,
        isStaff: false,
        own: [['file.view_filerepository']],
      });
      serveLab({ rows: [row(1)] });
      render();

      const grid = await table();
      await within(grid).findByText('docs/file-001.txt');

      expect(screen.queryByRole('button', { name: 'Upload' })).toBeNull();
    });

    it('starts every page from an empty selection', async () => {
      serveLab({
        rows: Array.from({ length: 45 }, (_, index) => row(index + 1)),
      });
      const { user } = render();

      const grid = await table();
      await within(grid).findByText('docs/file-001.txt');
      await tick(user, 'docs/file-001.txt', 'docs/file-002.txt');
      expect(await screen.findByText('2 rows selected')).toBeVisible();

      await user.click(
        screen.getAllByRole('button', {
          name: 'Go to next page',
        })[0] as HTMLElement,
      );
      await within(await table()).findByText('docs/file-021.txt');
      expect(screen.queryByText('2 rows selected')).toBeNull();
      expect(await removeButton()).toBeDisabled();

      await user.click(
        screen.getAllByRole('button', {
          name: 'Go to previous page',
        })[0] as HTMLElement,
      );
      await within(await table()).findByText('docs/file-001.txt');
      expect(screen.queryByText('2 rows selected')).toBeNull();
    });

    it('asks for confirmation naming the count and the files before anything is sent, and Cancel sends nothing', async () => {
      const lab = serveLab({ rows: [row(1), row(2), row(3), row(4)] });
      const { user } = render();

      await within(await table()).findByText('docs/file-001.txt');
      await tick(
        user,
        'docs/file-001.txt',
        'docs/file-002.txt',
        'docs/file-003.txt',
      );
      await user.click(await removeButton());

      const dialog = await screen.findByRole('dialog');
      expect(dialog.textContent).toContain(
        'Remove 3 items from repository "tools"?',
      );
      for (const path of [
        'docs/file-001.txt',
        'docs/file-002.txt',
        'docs/file-003.txt',
      ]) {
        expect(within(dialog).getByText(path)).toBeVisible();
      }
      expect(within(dialog).queryByText('docs/file-004.txt')).toBeNull();
      expect(lab.modifies).toEqual([]);

      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(lab.modifies).toEqual([]);
    });

    it('names at most ten files and counts the others', async () => {
      serveLab({
        rows: Array.from({ length: 14 }, (_, index) => row(index + 1)),
      });
      const { user } = render();

      const grid = await table();
      await within(grid).findByText('docs/file-001.txt');
      await user.click(
        screen.getByRole('checkbox', { name: 'Select all on this page' }),
      );
      await user.click(await removeButton());

      const dialog = await screen.findByRole('dialog');
      expect(dialog.textContent).toContain(
        'Remove 14 items from repository "tools"?',
      );
      expect(within(dialog).getAllByRole('listitem')).toHaveLength(10);
      expect(within(dialog).getByText('and 4 more')).toBeVisible();
    });

    it('sends one modify request without a base version for the removal of 3 rows and shows the new version once the task ends', async () => {
      const rows = [row(1), row(2), row(3), row(4), row(5)];
      const lab = serveLab({
        rows,
        removing: [rows[0].pulp_href, rows[1].pulp_href, rows[2].pulp_href],
      });
      const { user } = render();

      const grid = await table();
      await within(grid).findByText('docs/file-001.txt');
      await tick(
        user,
        'docs/file-001.txt',
        'docs/file-002.txt',
        'docs/file-003.txt',
      );
      await user.click(await removeButton());
      await user.click(
        within(await screen.findByRole('dialog')).getByRole('button', {
          name: 'Remove',
        }),
      );

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(lab.modifies).toHaveLength(1);
      expect(lab.modifies[0].path).toMatch(
        /\/repositories\/file\/file\/[^/]+\/modify\/$/,
      );
      expect(lab.modifies[0].body).toStrictEqual({
        remove_content_units: [
          rows[0].pulp_href,
          rows[1].pulp_href,
          rows[2].pulp_href,
        ],
      });
      expect(
        await screen.findByText('Removal started for repository "tools".'),
      ).toBeVisible();
      // the old version is on screen until the task has ended
      expect(screen.getByText('docs/file-001.txt')).toBeVisible();
      expect(screen.queryByText('2 rows selected')).toBeNull();

      await lab.finish();

      await waitFor(() =>
        expect(screen.queryByText('docs/file-001.txt')).toBeNull(),
      );
      expect(await screen.findByText('docs/file-004.txt')).toBeVisible();
      expect(bodyRows(await table())).toHaveLength(2);
      expect(
        lab.queries.some(
          (query) => query.get('repository_version') === lab.second,
        ),
      ).toBe(true);
    });

    it('sends one request however often Remove is pressed while the request is pending', async () => {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const lab = serveLab({
        rows: [row(1), row(2)],
        answer: async () => {
          await gate;
          return HttpResponse.json({ task: TASK_HREF }, { status: 202 });
        },
      });
      const { user } = render();

      await within(await table()).findByText('docs/file-001.txt');
      await tick(user, 'docs/file-001.txt');
      await user.click(await removeButton());
      const button = within(await screen.findByRole('dialog')).getByRole(
        'button',
        {
          name: 'Remove',
        },
      );
      await user.click(button);
      await user.click(button);

      await waitFor(() => expect(lab.modifies).toHaveLength(1));
      expect(button).toBeDisabled();
      release();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(lab.modifies).toHaveLength(1);
    });

    it('shows the three-part refusal and closes the dialog when the request is refused', async () => {
      const lab = serveLab({
        rows: [row(1), row(2)],
        answer: () =>
          HttpResponse.json({ detail: 'Not for you.' }, { status: 403 }),
      });
      const { user } = render();

      await within(await table()).findByText('docs/file-001.txt');
      await tick(user, 'docs/file-001.txt');
      await user.click(await removeButton());
      await user.click(
        within(await screen.findByRole('dialog')).getByRole('button', {
          name: 'Remove',
        }),
      );

      expect(
        await screen.findByText(
          'Failed to remove content from repository "tools"',
        ),
      ).toBeVisible();
      expect(screen.getByText('Not for you.')).toBeVisible();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(lab.modifies).toHaveLength(1);
    });
  },
);

describe(
  'Integration: the labels of the content on the Content tab',
  { tags: ['integration'] },
  () => {
    const asHolder = (...granted: string[]) => {
      permissions.stop();
      permissions = servePermissions({
        id: 7,
        isStaff: false,
        own: [['file.view_filerepository', ...granted]],
      });
    };

    it('shows the labels of every row as chips, and none for a unit without labels', async () => {
      asHolder();
      serveLab({
        rows: [row(1, { pulp_labels: { team: 'ops', draft: null } }), row(2)],
      });
      render();

      const grid = await table();
      await within(grid).findByText('docs/file-001.txt');

      const first = bodyRows(grid)[0] as HTMLElement;
      expect(within(first).getByText('team: ops')).toBeVisible();
      expect(within(first).getByText('draft')).toBeVisible();
      expect(
        within(grid)
          .getAllByRole('columnheader')
          .map((header) => header.textContent?.trim()),
      ).toContain('Labels');
      expect(
        within(bodyRows(grid)[1] as HTMLElement).getByText('None'),
      ).toBeVisible();
    });

    it('offers no label editor to a user who lacks the permission to manage content labels', async () => {
      asHolder();
      serveLab({ rows: [row(1)] });
      render();

      await within(await table()).findByText('docs/file-001.txt');

      expect(
        screen.queryByRole('button', {
          name: 'Edit labels of docs/file-001.txt',
        }),
      ).toBeNull();
    });

    it('offers the label editor to a holder of the permission, and the dialog says a label belongs to the unit everywhere it is used', async () => {
      asHolder('core.manage_content_labels');
      serveLab({ rows: [row(1)] });
      const { user } = render();

      await within(await table()).findByText('docs/file-001.txt');
      await user.click(
        await screen.findByRole('button', {
          name: 'Edit labels of docs/file-001.txt',
        }),
      );

      const dialog = await screen.findByRole('dialog');
      expect(dialog.textContent).toContain(
        'Labels belong to the content unit and show in every repository that holds it.',
      );
      expect(within(dialog).getByLabelText('Label key')).toBeVisible();
    });

    it('sends set_label with the key and the value to the content address, and shows the new label once the server has made it', async () => {
      const lab = serveLab({ rows: [row(1), row(2)] });
      const { user } = render();

      await within(await table()).findByText('docs/file-001.txt');
      await user.click(
        await screen.findByRole('button', {
          name: 'Edit labels of docs/file-001.txt',
        }),
      );
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText('Label key'), 'team');
      await user.type(within(dialog).getByLabelText('Label value'), 'ops');
      await user.click(
        within(dialog).getByRole('button', { name: 'Add label' }),
      );

      await waitFor(() => expect(lab.labelWrites).toHaveLength(1));
      expect(lab.labelWrites[0]).toEqual({
        href: row(1).pulp_href,
        action: 'set_label',
        body: { key: 'team', value: 'ops' },
      });
      expect(await within(dialog).findByText('team: ops')).toBeVisible();
    });

    it('sends unset_label with the key when a label is removed', async () => {
      const lab = serveLab({
        rows: [row(1, { pulp_labels: { team: 'ops' } })],
      });
      const { user } = render();

      await within(await table()).findByText('docs/file-001.txt');
      await user.click(
        await screen.findByRole('button', {
          name: 'Edit labels of docs/file-001.txt',
        }),
      );
      const dialog = await screen.findByRole('dialog');
      await user.click(
        within(dialog).getByRole('button', { name: 'Remove label team' }),
      );

      await waitFor(() => expect(lab.labelWrites).toHaveLength(1));
      expect(lab.labelWrites[0]).toEqual({
        href: row(1).pulp_href,
        action: 'unset_label',
        body: { key: 'team' },
      });
    });

    it('filters the content by labels with pulp_label_select and says which filter is applied', async () => {
      const lab = serveLab({ rows: [row(1)] });
      render('/file/repositories/tools/content?pulp_label_select=team%3Dops');

      await within(await table()).findByText('docs/file-001.txt');

      const query = lab.queries.at(-1) as URLSearchParams;
      expect(query.get('pulp_label_select')).toBe('team=ops');
      expect(
        within(screen.getByRole('list', { name: 'Labels' })).getByText(
          'team=ops',
        ),
      ).toBeVisible();
    });
  },
);

interface ListRow {
  pulp_href: string;
  name: string;
}

const LIST_ROWS: ListRow[] = [
  { pulp_href: '/pulp/api/v3/content/x/y/1/', name: 'one' },
  { pulp_href: '/pulp/api/v3/content/x/y/2/', name: 'two' },
];

// An entity that answers the rows it holds, or what `answer` makes of the
// request, and records what it was asked.
function stubEntity(
  rows: ListRow[],
  answer: (params: ContentListParams) => Promise<ListRow[]> = async () => rows,
) {
  const asked: ContentListParams[] = [];
  const entity: ContentEntity<ListRow> = {
    app: 'x',
    object: 'y',
    list: async (params) => {
      asked.push(params);
      const results = await answer(params);
      return { count: results.length, next: null, previous: null, results };
    },
    urlOf: () => '/stub',
  };
  return { entity, asked };
}

describe(
  'Integration: columns a content list fills from reads of its own',
  { tags: ['integration'] },
  () => {
    function listConfig(
      entity: ContentEntity<ListRow>,
      useRowExtras: ContentListConfig<ListRow>['useRowExtras'],
      render: ContentListConfig<ListRow>['columns'][number]['render'],
    ): ContentListConfig<ListRow> {
      return {
        entity,
        fields: ['pulp_href', 'name'],
        columns: [
          { id: 'name', label: msg`Name`, render: ({ name }) => name },
          { id: 'extra', label: msg`Extra`, render },
        ],
        filters: [],
        title: msg`Things`,
        errorTitle: msg`Things could not be displayed.`,
        emptyTitle: msg`No things`,
        emptyDescription: msg`There are none.`,
        defaultPageSize: 20,
        defaultSort: 'name',
        useRowExtras,
      };
    }

    function renderList(config: ContentListConfig<ListRow>, version = '/v/1/') {
      const Host = () => {
        const [search, setSearch] = useState('');
        return (
          <ContentList
            config={config}
            version={version}
            address={{ search, onChange: setSearch }}
          />
        );
      };
      return renderWithProviders(<Host />, { signedIn: true });
    }

    it('hands the rows of the page and the version to the hook, and each column the entry of its row with the state of the read', async () => {
      const { entity } = stubEntity(LIST_ROWS);
      const calls: { rows: string[]; version: unknown }[] = [];
      const useRowExtras = (
        rows: readonly ListRow[],
        version: string | null | undefined,
      ): RowExtras => {
        calls.push({ rows: rows.map(({ name }) => name), version });
        return {
          state: 'ready',
          byHref: new Map(
            rows.map(({ pulp_href, name }) => [pulp_href, `${name}!`]),
          ),
        };
      };
      renderList(
        listConfig(entity, useRowExtras, (_row, extra) =>
          extra.state === 'ready' ? String(extra.value) : 'waiting',
        ),
      );

      const grid = await screen.findByRole('grid', { name: 'Things' });
      expect(within(grid).getByText('one!')).toBeVisible();
      expect(within(grid).getByText('two!')).toBeVisible();
      expect(
        calls.some(
          ({ rows, version }) =>
            rows.join() === 'one,two' && version === '/v/1/',
        ),
      ).toBe(true);
    });

    it('says the rows are loaded as soon as they are shown and the columns when the hook says it has settled', async () => {
      const { entity } = stubEntity(LIST_ROWS);
      let settle: () => void = () => undefined;
      const useRowExtras = (): RowExtras => {
        const [settled, setSettled] = useState(false);
        useEffect(() => {
          settle = () => setSettled(true);
        }, []);
        return {
          state: settled ? 'ready' : 'loading',
          byHref: new Map(),
        };
      };
      renderList(
        listConfig(entity, useRowExtras, (_row, extra) => extra.state),
      );

      const grid = await screen.findByRole('grid', { name: 'Things' });
      expect(grid).toHaveAttribute('data-rows-loaded', 'true');
      expect(grid).toHaveAttribute('data-columns-loaded', 'false');
      expect(within(grid).getAllByText('loading')).toHaveLength(2);

      act(() => settle());

      await waitFor(() =>
        expect(grid).toHaveAttribute('data-columns-loaded', 'true'),
      );
      expect(within(grid).getAllByText('ready')).toHaveLength(2);
    });

    it('has columns settled at once when the config declares no hook', async () => {
      const { entity } = stubEntity(LIST_ROWS);
      renderList(listConfig(entity, undefined, (_row, extra) => extra.state));

      const grid = await screen.findByRole('grid', { name: 'Things' });
      expect(grid).toHaveAttribute('data-rows-loaded', 'true');
      expect(grid).toHaveAttribute('data-columns-loaded', 'true');
      expect(within(grid).getAllByText('ready')).toHaveLength(2);
    });
  },
);

describe(
  'Integration: the filters of a content list',
  { tags: ['integration'] },
  () => {
    const CHOICES = [
      { id: '/g/1/', title: 'stable / main' },
      { id: '/g/2/', title: 'testing / main' },
    ];

    function listConfig(
      entity: ContentEntity<ListRow>,
      extra: Partial<ContentListConfig<ListRow>> = {},
    ): ContentListConfig<ListRow> {
      return {
        entity,
        fields: ['pulp_href', 'name'],
        columns: [{ id: 'name', label: msg`Name`, render: ({ name }) => name }],
        filters: [
          { param: 'name', label: msg`Name` },
          {
            param: 'group',
            label: msg`Group`,
            kind: 'select',
            needsVersion: true,
            toRequest: (value, version) => `${value},${version}`,
          },
        ],
        title: msg`Things`,
        errorTitle: msg`Things could not be displayed.`,
        emptyTitle: msg`No things`,
        emptyDescription: msg`There are none.`,
        defaultPageSize: 20,
        defaultSort: 'name',
        ...extra,
      };
    }

    function renderList(
      config: ContentListConfig<ListRow>,
      { unscoped = false, search = '' } = {},
    ) {
      const Host = () => {
        const [address, setAddress] = useState(search);
        return (
          <>
            <p data-testid='address'>{address}</p>
            <ContentList
              config={config}
              version={unscoped ? undefined : '/v/1/'}
              unscoped={unscoped}
              address={{ search: address, onChange: setAddress }}
            />
          </>
        );
      };
      return renderWithProviders(<Host />, { signedIn: true });
    }

    async function chooseFilter(
      user: ReturnType<typeof renderList>['user'],
      title: string,
    ) {
      const bar = document.querySelector('[data-cy="compound_filter"]');
      await user.click(
        within(bar as HTMLElement).getAllByRole('button')[0] as HTMLElement,
      );
      await user.click(await screen.findByRole('menuitem', { name: title }));
    }

    it('offers the choices of a select filter, keeps the chosen value in the address and sends what the filter makes of it for the version', async () => {
      const { entity, asked } = stubEntity(LIST_ROWS);
      const { user } = renderList(
        listConfig(entity, { useFilterChoices: () => ({ group: CHOICES }) }),
      );
      await screen.findByRole('grid', { name: 'Things' });

      await chooseFilter(user, 'Group');
      // the toggle of the choices follows the one that picks the field
      await user.click(
        within(
          document.querySelector('[data-cy="compound_filter"]') as HTMLElement,
        ).getAllByRole('button')[1] as HTMLElement,
      );
      expect(
        screen
          .getAllByRole('option')
          .map(({ textContent }) => textContent?.trim()),
      ).toEqual(['stable / main', 'testing / main']);
      await user.click(screen.getByRole('option', { name: 'stable / main' }));

      expect(screen.getByTestId('address')).toHaveTextContent(
        '?group=%2Fg%2F1%2F',
      );
      await waitFor(() => expect(asked.at(-1)?.group).toBe('/g/1/,/v/1/'));
      // the applied filter names the choice, not its value
      expect(await screen.findByText('stable / main')).toBeVisible();
    });

    it('takes text for a select filter that has no choices to offer', async () => {
      const { entity } = stubEntity(LIST_ROWS);
      const { user } = renderList(
        listConfig(entity, { useFilterChoices: () => ({ group: undefined }) }),
      );
      await screen.findByRole('grid', { name: 'Things' });

      await chooseFilter(user, 'Group');

      expect(screen.getByRole('textbox', { name: 'group' })).toBeVisible();
    });

    it('sends what the filter makes of a value that the address holds', async () => {
      const { entity, asked } = stubEntity(LIST_ROWS);
      renderList(listConfig(entity), { search: '?group=%2Fg%2F2%2F' });

      await screen.findByRole('grid', { name: 'Things' });

      expect(asked.at(-1)?.group).toBe('/g/2/,/v/1/');
    });

    it('has no filter about the version in a list that is not cut to one, and ignores it in the address', async () => {
      const { entity, asked } = stubEntity(LIST_ROWS);
      renderList(listConfig(entity), {
        unscoped: true,
        search: '?group=%2Fg%2F2%2F&name=on',
      });

      await screen.findByRole('grid', { name: 'Things' });

      expect(asked.at(-1)?.name).toBe('on');
      expect(asked.at(-1)?.group).toBeUndefined();
      // with one filter left there is nothing to choose between
      expect(screen.getByRole('textbox', { name: 'name' })).toBeVisible();
      expect(screen.queryByRole('button', { name: /Group/ })).toBeNull();
    });

    it('never shows the answer to an earlier filter while the read of a changed filter is pending', async () => {
      const release: (() => void)[] = [];
      const { entity } = stubEntity(LIST_ROWS, (params) =>
        params.name
          ? new Promise<ListRow[]>((resolve) => {
              release.push(() =>
                resolve([{ pulp_href: '/pulp/api/v3/x/3/', name: 'three' }]),
              );
            })
          : Promise.resolve(LIST_ROWS),
      );
      const { user } = renderList(
        listConfig(entity, {
          filters: [{ param: 'name', label: msg`Name` }],
        }),
      );
      const grid = await screen.findByRole('grid', { name: 'Things' });
      expect(within(grid).getByText('one')).toBeVisible();

      await user.type(screen.getByRole('textbox', { name: 'name' }), 'th');
      await user.keyboard('{Enter}');

      await waitFor(() => expect(release).toHaveLength(1));
      expect(screen.queryByText('one')).toBeNull();
      expect(screen.queryByText('three')).toBeNull();

      act(() => release[0]());

      expect(await screen.findByText('three')).toBeVisible();
      expect(screen.queryByText('one')).toBeNull();
    });
  },
);
