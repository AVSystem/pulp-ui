import { screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { useLocation, useRoutes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppContextProvider } from 'src/app-context';
import { guardRoutes } from 'src/app-routes';
import { PermissionsKnown, servePermissions } from 'src/test-utils/permissions';
import {
  corePublicationListHandler,
  distributionListHandler,
  listOf,
  pluginListHandler,
  pluginPublication,
  pluginRepository,
  publicationListHandler,
  signingService,
  signingServiceListHandler,
} from 'src/test-utils/pulp';
import { renderWithProviders } from 'src/test-utils/render';
import { server } from 'src/test-utils/server';
import { PLUGIN_MANIFESTS, type PluginManifest } from '../manifest';
import { frameworkRoutes } from '../routes';

const API = '/pulp/api/v3';

const manifestOf = (plugin: string): PluginManifest => ({
  ...(PLUGIN_MANIFESTS.find(
    (manifest) => manifest.plugin === plugin,
  ) as PluginManifest),
  onFramework: true,
});

// What the cross-plugin publication list answers for an apt publication: the
// address, the repository, the version and the creation time. The options of
// the publication are only in the apt read.
const crossPluginRow = <T extends { pulp_href: string }>(row: T) =>
  Object.fromEntries(
    Object.entries(row).filter(
      ([key]) => !['simple', 'structured', 'signing_service'].includes(key),
    ),
  ) as { pulp_href: string };

function Routed({ plugin }: { plugin: string }) {
  const { pathname } = useLocation();

  return (
    <>
      <p data-testid='location'>{pathname}</p>
      {useRoutes(guardRoutes(frameworkRoutes([manifestOf(plugin)])))}
    </>
  );
}

let permissions: { stop: () => void };

beforeEach(() => {
  permissions = servePermissions({ id: 7, isStaff: true });
});

afterEach(() => {
  permissions.stop();
});

function renderTab(plugin: 'deb' | 'rpm', name: string) {
  return renderWithProviders(
    <AppContextProvider>
      <PermissionsKnown>
        <Routed plugin={plugin} />
      </PermissionsKnown>
    </AppContextProvider>,
    { route: `/${plugin}/repositories/${name}/publications` },
  );
}

const rowOf = async (version: number) =>
  (await screen.findByRole('link', { name: String(version) })).closest(
    'tr',
  ) as HTMLElement;

describe(
  'Integration: the Publications tab of deb and rpm',
  { tags: ['integration'] },
  () => {
    it('lists the apt and the verbatim publications of a deb repository, each with its type and the modes of an apt one', async () => {
      const repository = pluginRepository('deb', { name: 'dists' });
      const apt = pluginPublication('deb', {
        repository: repository.pulp_href,
        repository_version: `${repository.pulp_href}versions/2/`,
        pulp_created: '2024-01-03T00:00:00.000000Z',
        simple: true,
        structured: false,
      });
      const verbatim = {
        pulp_href:
          '/pulp/api/v3/publications/deb/verbatim/00000000-0000-4000-8000-0000000000c1/',
        repository: repository.pulp_href,
        repository_version: `${repository.pulp_href}versions/1/`,
        pulp_created: '2024-01-02T00:00:00.000000Z',
      };
      server.use(
        pluginListHandler('deb', 'repository', [repository]).handler,
        corePublicationListHandler([crossPluginRow(apt), verbatim]).handler,
        publicationListHandler('deb', [apt]).handler,
        distributionListHandler('deb', []).handler,
        listOf(`${API}/roles/`, [], { pageSize: 1000 }).handler,
      );

      renderTab('deb', 'dists');

      // the options of the rows are read after the rows
      expect(await screen.findByText('Apt')).toBeVisible();
      const newest = await rowOf(2);
      expect(within(newest).getByText('Yes')).toBeVisible();
      expect(within(newest).getByText('No')).toBeVisible();
      const older = await rowOf(1);
      expect(within(older).getByText('Verbatim')).toBeVisible();
      expect(within(older).getAllByText('Not applicable')).toHaveLength(3);
    });

    describe('the signing service column', () => {
      const repository = pluginRepository('deb', { name: 'dists' });
      const signer = signingService({
        name: 'zz-synth-release',
        pubkey_fingerprint: 'ABCD1234',
      });
      const aptAt = (version: number, overrides = {}) =>
        pluginPublication('deb', {
          repository: repository.pulp_href,
          repository_version: `${repository.pulp_href}versions/${version}/`,
          pulp_created: `2024-01-0${version}T00:00:00.000000Z`,
          simple: false,
          structured: true,
          ...overrides,
        });
      const verbatim = {
        pulp_href:
          '/pulp/api/v3/publications/deb/verbatim/00000000-0000-4000-8000-0000000000c1/',
        repository: repository.pulp_href,
        repository_version: `${repository.pulp_href}versions/1/`,
        pulp_created: '2024-01-01T00:00:00.000000Z',
      };

      function serve(
        publications: Record<string, unknown>[],
        apt: ReturnType<typeof aptAt>[],
        signing: ReturnType<typeof signingServiceListHandler>,
      ) {
        server.use(
          pluginListHandler('deb', 'repository', [repository]).handler,
          corePublicationListHandler(
            publications.map((row) =>
              crossPluginRow(row as { pulp_href: string }),
            ) as never,
          ).handler,
          publicationListHandler('deb', apt).handler,
          distributionListHandler('deb', []).handler,
          listOf(`${API}/roles/`, [], { pageSize: 1000 }).handler,
          signing.handler,
        );
      }

      it('names the service and its fingerprint, and says when none is recorded or the row is verbatim', async () => {
        const signed = aptAt(3, { signing_service: signer.pulp_href });
        const unnamed = aptAt(2, { signing_service: null });
        serve(
          [signed, unnamed, verbatim],
          [signed, unnamed],
          signingServiceListHandler([signer]),
        );

        renderTab('deb', 'dists');

        expect(
          await screen.findByRole('columnheader', { name: 'Signing service' }),
        ).toBeVisible();
        const row3 = await rowOf(3);
        expect(
          await within(row3).findByText('zz-synth-release (ABCD1234)'),
        ).toBeVisible();
        expect(within(await rowOf(2)).getByText('Not recorded')).toBeVisible();
        expect(
          within(await rowOf(1)).getAllByText('Not applicable'),
        ).toHaveLength(3);
      });

      it('reads the signing services once for a whole page, not once per row', async () => {
        const rows = [3, 2, 1].map((version) =>
          aptAt(version, { signing_service: signer.pulp_href }),
        );
        const signing = signingServiceListHandler([signer]);
        serve(rows, rows, signing);

        renderTab('deb', 'dists');

        await waitFor(() =>
          expect(
            screen.getAllByText('zz-synth-release (ABCD1234)'),
          ).toHaveLength(3),
        );
        expect(signing.queries).toHaveLength(1);
      });

      it('says a service is set when the services cannot be listed', async () => {
        const signed = aptAt(1, { signing_service: signer.pulp_href });
        serve([signed], [signed], signingServiceListHandler([signer]));
        server.use(
          http.get(`*${API}/signing-services/`, () =>
            HttpResponse.json({ detail: 'no' }, { status: 403 }),
          ),
        );

        renderTab('deb', 'dists');

        expect(
          await within(await rowOf(1)).findByText('Set (name not readable)'),
        ).toBeVisible();
      });
    });

    it('deletes a verbatim publication through its own collection', async () => {
      const repository = pluginRepository('deb', { name: 'dists' });
      const verbatim = {
        pulp_href:
          '/pulp/api/v3/publications/deb/verbatim/00000000-0000-4000-8000-0000000000c1/',
        repository: repository.pulp_href,
        repository_version: `${repository.pulp_href}versions/1/`,
        pulp_created: '2024-01-02T00:00:00.000000Z',
      };
      const deleted: string[] = [];
      server.use(
        pluginListHandler('deb', 'repository', [repository]).handler,
        corePublicationListHandler([verbatim]).handler,
        publicationListHandler('deb', []).handler,
        distributionListHandler('deb', []).handler,
        listOf(`${API}/roles/`, [], { pageSize: 1000 }).handler,
        http.delete(`*${API}/publications/deb/verbatim/:id/`, ({ request }) => {
          deleted.push(new URL(request.url).pathname);
          return new HttpResponse(null, { status: 204 });
        }),
      );

      const { user } = renderTab('deb', 'dists');
      const row = await rowOf(1);
      await user.click(
        await within(row).findByRole('button', { name: 'Actions' }),
      );
      await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(
        await within(dialog).findByRole('button', { name: 'Delete' }),
      );

      await waitFor(() => expect(deleted).toEqual([verbatim.pulp_href]));
    });

    it('shows the checksum and compression type of an rpm publication', async () => {
      const repository = pluginRepository('rpm', { name: 'packages' });
      const published = pluginPublication('rpm', {
        repository: repository.pulp_href,
        repository_version: `${repository.pulp_href}versions/1/`,
        checksum_type: 'sha256',
        compression_type: 'gz',
      });
      server.use(
        pluginListHandler('rpm', 'repository', [repository]).handler,
        corePublicationListHandler([published]).handler,
        publicationListHandler('rpm', [published]).handler,
        distributionListHandler('rpm', []).handler,
        listOf(`${API}/roles/`, [], { pageSize: 1000 }).handler,
      );

      renderTab('rpm', 'packages');

      const row = await rowOf(1);
      await waitFor(() =>
        expect(within(row).getByText('sha256')).toBeVisible(),
      );
      expect(within(row).getByText('gzip')).toBeVisible();
    });
  },
);
