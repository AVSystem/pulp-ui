import { msg } from '@lingui/core/macro';
import { screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { StrictMode } from 'react';
import { useRoutes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppContextProvider } from 'src/app-context';
import { guardRoutes } from 'src/app-routes';
import fileDescriptor from 'src/descriptors/file/descriptor';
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
import type { CopyDef, CopyHintProps } from '../descriptor';
import { PLUGIN_MANIFESTS, type PluginManifest } from '../manifest';
import { frameworkRoutes } from '../routes';
import { WatchedTasksProvider } from '../watched-tasks';

// "Copy to..." on the Content tab of the repository that holds the content, as
// a user meets it: the tab of a file repository whose plugin copies content,
// answered by a server that holds two more repositories to copy to.

const API = '/pulp/api/v3';
const FILES = `${API}/content/file/files/`;
const TASK_HREF = `${API}/tasks/00000000-0000-4000-8000-0000000000dd/`;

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
  delete (fileDescriptor.repository as { copy?: CopyDef }).copy;
});

function Routed() {
  return useRoutes(guardRoutes(frameworkRoutes([FILE])));
}

function render({ strict = false } = {}) {
  const screenUnderTest = (
    <AppContextProvider>
      <PermissionsKnown>
        <WatchedTasksProvider>
          <Routed />
        </WatchedTasksProvider>
      </PermissionsKnown>
    </AppContextProvider>
  );
  return renderWithProviders(
    strict ? <StrictMode>{screenUnderTest}</StrictMode> : screenUnderTest,
    { route: '/file/repositories/tools/content', signedIn: true },
  );
}

const row = (n: number) => ({
  pulp_href: `${FILES}00000000-0000-4000-8000-${String(n).padStart(12, '0')}/`,
  relative_path: `docs/file-${String(n).padStart(3, '0')}.txt`,
  pulp_created: '2024-03-04T10:00:00.000000Z',
  pulp_labels: {},
});

// A hint that shows how many units are selected and adds one more on request.
const Hint = ({ sourceVersion, selected, onAdd }: CopyHintProps) => (
  <div data-cy='hint'>
    <p>{`Hint for ${selected.length} selected from ${sourceVersion}`}</p>
    <button
      type='button'
      onClick={() =>
        onAdd({
          href: `${FILES}00000000-0000-4000-8000-000000000099/`,
          row: { relative_path: 'docs/extra.txt' },
        })
      }
    >
      Add the extra one
    </button>
  </div>
);

function declareCopy(hint?: CopyDef['hint']) {
  const copy = vi.fn(async () => ({
    task: TASK_HREF,
    path: 'copy' as const,
    refused: false,
  }));
  (fileDescriptor.repository as { copy?: CopyDef }).copy = {
    copy,
    actionLabel: msg`Add packages from another repository`,
    note: msg`Dependencies are not copied: select the packages they need yourself.`,
    taskLabel: (name) => msg`Copy of packages to ${name}`,
    ...(hint ? { hint } : {}),
  };
  return copy;
}

// The repository "tools" holds files 1 to 4 in its latest version; "mirror"
// and "archive" are the repositories to copy to.
function serveLab() {
  const tools = pluginRepository('file', { name: 'tools' });
  const mirror = pluginRepository('file', { name: 'mirror' });
  const archive = pluginRepository('file', { name: 'archive' });
  const latest = `${tools.pulp_href}versions/1/`;
  tools.latest_version_href = latest;
  const rows = [1, 2, 3, 4].map(row);

  server.use(
    pluginListHandler('file', 'repository', [tools, mirror, archive], {
      pageSize: 1000,
    }).handler,
    pluginListHandler('file', 'remote', [], { pageSize: 1000 }).handler,
    distributionListHandler('file', []).handler,
    publicationListHandler('file', []).handler,
    versionSummaryHandler({ patched: true, versions: [] }).handler,
    taskListHandler([]).handler,
    listOf(`${API}/roles/`, [], { pageSize: 1000 }).handler,
    listOf(FILES, rows, {
      pageSize: 1000,
      matching: (_each, query) => query.get('repository_version') === latest,
      projected: projectedBy,
    }).handler,
    http.get(`*${mirror.pulp_href}`, () => HttpResponse.json(mirror)),
    http.get(`*${TASK_HREF}`, () =>
      HttpResponse.json(taskRow({ pulp_href: TASK_HREF, state: 'completed' })),
    ),
  );

  return { tools, mirror, archive, latest, rows };
}

describe(
  'Integration: Copy to... on the Content tab',
  { tags: ['integration'] },
  () => {
    it('copies the ticked files from the version shown into the repository chosen, never offering the repository itself', async () => {
      const copy = declareCopy();
      const lab = serveLab();
      const { user } = render();

      await user.click(
        await screen.findByRole('checkbox', {
          name: 'Select docs/file-002.txt',
        }),
      );
      await user.click(
        await screen.findByRole('checkbox', {
          name: 'Select docs/file-004.txt',
        }),
      );
      await user.click(
        await screen.findByRole('button', { name: 'Copy to...' }),
      );
      const dialog = await screen.findByRole('dialog');

      expect(
        within(dialog).getByText(
          'Dependencies are not copied: select the packages they need yourself.',
        ),
      ).toBeVisible();
      const copyButton = within(dialog).getByRole('button', { name: 'Copy' });
      expect(copyButton).toBeDisabled();
      await user.click(
        await within(dialog).findByRole('combobox', {
          name: 'Select a repository',
        }),
      );
      expect(
        await screen.findByRole('option', { name: 'mirror' }),
      ).toBeVisible();
      expect(screen.getByRole('option', { name: 'archive' })).toBeVisible();
      expect(screen.queryByRole('option', { name: 'tools' })).toBeNull();
      await user.click(screen.getByRole('option', { name: 'mirror' }));
      await user.click(copyButton);

      await waitFor(() => expect(copy).toHaveBeenCalledTimes(1));
      const sent = copy.mock.calls[0] as unknown as [
        {
          sourceVersion: string;
          repository: string;
          serverCopy: boolean;
          content: { href: string }[];
        },
      ];
      expect(sent[0].sourceVersion).toBe(lab.latest);
      expect(sent[0].repository).toBe(lab.mirror.pulp_href);
      expect(sent[0].serverCopy).toBe(true);
      expect(sent[0].content.map(({ href }) => href)).toEqual([
        lab.rows[1].pulp_href,
        lab.rows[3].pulp_href,
      ]);
      expect(
        await within(dialog).findByText(
          'Nothing new was added: the target already holds these packages.',
        ),
      ).toBeVisible();
    });

    it('sends the copy with a request that is still alive when the app runs under StrictMode', async () => {
      const copy = declareCopy();
      serveLab();
      const { user } = render({ strict: true });

      await user.click(
        await screen.findByRole('checkbox', {
          name: 'Select docs/file-001.txt',
        }),
      );
      await user.click(
        await screen.findByRole('button', { name: 'Copy to...' }),
      );
      const dialog = await screen.findByRole('dialog');
      await user.click(
        await within(dialog).findByRole('combobox', {
          name: 'Select a repository',
        }),
      );
      await user.click(await screen.findByRole('option', { name: 'mirror' }));
      await user.click(within(dialog).getByRole('button', { name: 'Copy' }));

      await waitFor(() => expect(copy).toHaveBeenCalledTimes(1));
      const sent = copy.mock.calls[0] as unknown as [{ signal?: AbortSignal }];
      expect(sent[0].signal).toBeDefined();
      expect(sent[0].signal?.aborted).toBe(false);
    });

    it('shows the hint of the plugin above Copy and copies the units it adds with the ticked ones', async () => {
      const copy = declareCopy(Hint);
      const lab = serveLab();
      const { user } = render();

      await user.click(
        await screen.findByRole('checkbox', {
          name: 'Select docs/file-001.txt',
        }),
      );
      await user.click(
        await screen.findByRole('button', { name: 'Copy to...' }),
      );
      const dialog = await screen.findByRole('dialog');

      expect(
        within(dialog).getByText(`Hint for 1 selected from ${lab.latest}`),
      ).toBeVisible();
      await user.click(
        within(dialog).getByRole('button', { name: 'Add the extra one' }),
      );
      expect(
        within(dialog).getByText(`Hint for 2 selected from ${lab.latest}`),
      ).toBeVisible();
      await user.click(
        await within(dialog).findByRole('combobox', {
          name: 'Select a repository',
        }),
      );
      await user.click(await screen.findByRole('option', { name: 'mirror' }));
      await user.click(within(dialog).getByRole('button', { name: 'Copy' }));

      await waitFor(() => expect(copy).toHaveBeenCalledTimes(1));
      const sent = copy.mock.calls[0] as unknown as [
        { content: { href: string }[] },
      ];
      expect(sent[0].content.map(({ href }) => href)).toEqual([
        lab.rows[0].pulp_href,
        `${FILES}00000000-0000-4000-8000-000000000099/`,
      ]);
    });

    it('offers no selection to a user who holds no modify permission', async () => {
      permissions.stop();
      permissions = servePermissions({
        id: 7,
        isStaff: false,
        own: [['file.view_filerepository']],
      });
      declareCopy();
      serveLab();
      render();

      await screen.findByText('docs/file-002.txt');

      expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
      expect(screen.queryByRole('button', { name: 'Copy to...' })).toBeNull();
    });
  },
);
