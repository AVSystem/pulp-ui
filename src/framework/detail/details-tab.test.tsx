import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppContextProvider } from 'src/app-context';
import debDescriptor from 'src/descriptors/deb/descriptor';
import { PermissionsKnown, servePermissions } from 'src/test-utils/permissions';
import { pluginRepository } from 'src/test-utils/pulp';
import { renderWithProviders } from 'src/test-utils/render';
import type { PluginDescriptor } from '../descriptor';
import { DetailsTab } from './details-tab';

// A descriptor that adds two rows, the second one only for a repository that
// has a description. It declares no distribution and no sync, so the tab reads
// nothing but what is shown.
const descriptor = {
  ...debDescriptor,
  distribution: undefined,
  repository: {
    ...debDescriptor.repository,
    sync: undefined,
    detailRows: [
      {
        id: 'always',
        label: { id: 'Always shown', message: 'Always shown' },
        render: () => 'one',
      },
      {
        id: 'sometimes',
        label: { id: 'Sometimes shown', message: 'Sometimes shown' },
        render: () => 'two',
        isShown: (row: { description?: string | null }) => !!row.description,
      },
    ],
  },
} as unknown as PluginDescriptor;

let permissions: { stop: () => void };

beforeEach(() => {
  permissions = servePermissions({ id: 7, isStaff: true });
});

afterEach(() => {
  permissions.stop();
});

function renderTab(description: string | null) {
  return renderWithProviders(
    <AppContextProvider>
      <PermissionsKnown>
        <DetailsTab
          plugin='deb'
          descriptor={descriptor}
          repository={pluginRepository('deb', { name: 'tools', description })}
        />
      </PermissionsKnown>
    </AppContextProvider>,
  );
}

describe(
  'Integration: the rows a plugin adds to Details',
  { tags: ['integration'] },
  () => {
    it('draws a row that declares no condition', async () => {
      renderTab(null);

      expect(await screen.findByText('Always shown')).toBeInTheDocument();
      expect(screen.getByText('one')).toBeInTheDocument();
    });

    it('leaves out a row whose condition is not met by the repository', async () => {
      renderTab(null);

      await screen.findByText('Always shown');
      expect(screen.queryByText('Sometimes shown')).toBeNull();
      expect(screen.queryByText('two')).toBeNull();
    });

    it('draws a row whose condition is met by the repository', async () => {
      renderTab('Mirror');

      expect(await screen.findByText('Sometimes shown')).toBeInTheDocument();
      expect(screen.getByText('two')).toBeInTheDocument();
    });
  },
);
