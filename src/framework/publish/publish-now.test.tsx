import { screen, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppContextProvider } from 'src/app-context';
import debDescriptor from 'src/descriptors/deb/descriptor';
import { PermissionsKnown, servePermissions } from 'src/test-utils/permissions';
import { servePublishLab } from 'src/test-utils/publish-lab';
import {
  distributionListHandler,
  pluginPublication,
  pluginRepository,
  publicationListHandler,
  signingService,
  signingServiceListHandler,
  verbatimPublicationListHandler,
} from 'src/test-utils/pulp';
import { renderWithProviders } from 'src/test-utils/render';
import { server } from 'src/test-utils/server';
import { PublishNow } from './publish-now';

const API = '/pulp/api/v3';

let permissions: { stop: () => void };

afterEach(() => {
  permissions.stop();
});

const repositorySigner = signingService({ name: 'zz-synth-repository' });
const lastSigner = signingService({ name: 'zz-synth-last' });

beforeEach(() => {
  permissions = servePermissions({ id: 7, isStaff: true });
  server.use(
    distributionListHandler('deb', []).handler,
    signingServiceListHandler([repositorySigner, lastSigner]).handler,
  );
});

const apt = (repository: string, created: string, settings = {}) =>
  pluginPublication('deb', {
    repository,
    pulp_created: created,
    simple: false,
    structured: true,
    signing_service: repositorySigner.pulp_href,
    layout: 'nested_alphabetically',
    publish_legacy_release_files: false,
    publish_upstream_release_fields: true,
    ...settings,
  });

const verbatimAt = (repository: string, created: string) => ({
  ...pluginPublication('deb', { repository, pulp_created: created }),
  pulp_href: `${API}/publications/deb/verbatim/${created.slice(0, 4)}/`,
});

// A deb repository with a signing service of its own, served with the
// publications `rows` makes for it, the verbatim ones included.
function serveLab(
  rows: (repository: string) => {
    apt?: ReturnType<typeof apt>[];
    verbatim?: ReturnType<typeof verbatimAt>[];
  } = () => ({}),
) {
  const lab = servePublishLab({
    repository: pluginRepository('deb', {
      name: 'apt-tools',
      signing_service: repositorySigner.pulp_href,
    }),
    segment: 'deb/apt',
    also: ['deb/verbatim'],
  });
  const made = rows(lab.repository.pulp_href);
  const aptList = publicationListHandler('deb', made.apt ?? []);
  const verbatimList = verbatimPublicationListHandler(made.verbatim ?? []);
  server.use(aptList.handler, verbatimList.handler);

  return { lab, aptList, verbatimList };
}

function renderNow(
  lab: ReturnType<typeof servePublishLab>,
  onDone = () => undefined,
) {
  return renderWithProviders(
    <AppContextProvider>
      <PermissionsKnown>
        <PublishNow
          plugin='deb'
          descriptor={debDescriptor}
          repository={lab.repository}
          onDone={onDone}
        />
      </PermissionsKnown>
    </AppContextProvider>,
  );
}

const publishNowButton = () =>
  screen.findByRole('button', { name: 'Publish now' });

describe(
  'Integration: publishing after a change with the last settings',
  { tags: ['integration'] },
  () => {
    it('says the new version is not served until it is published, and offers Publish now and Skip', async () => {
      const { lab } = serveLab();
      renderNow(lab);

      expect(await publishNowButton()).toBeVisible();
      expect(screen.getByRole('button', { name: 'Skip' })).toBeVisible();
      expect(
        screen.getByText(
          /new version that no distribution serves until it is published/,
        ),
      ).toBeVisible();
    });

    it('opens the publish dialog with the settings of the newest apt publication and sends every one of them', async () => {
      const probe = serveLab((repository) => ({
        apt: [
          apt(repository, '2001-01-01T00:00:00Z', {
            simple: false,
            layout: 'nested_by_both',
          }),
          apt(repository, '2004-01-01T00:00:00Z', {
            simple: true,
            structured: true,
            layout: 'nested_by_digest',
            signing_service: lastSigner.pulp_href,
          }),
        ],
      }));
      const onDone = vi.fn();
      const { user } = renderNow(probe.lab, onDone);

      await user.click(await publishNowButton());

      expect(
        await screen.findByText('Uses the settings of the last publication'),
      ).toBeVisible();
      expect(screen.getByLabelText('Publication type')).toHaveValue('apt');
      expect(screen.getByLabelText('Layout')).toHaveValue('nested_by_digest');
      await waitFor(() =>
        expect(screen.getByLabelText('Signing service')).toHaveValue(
          lastSigner.pulp_href,
        ),
      );
      expect(
        screen.getByRole('switch', { name: /one release component/ }),
      ).toBeChecked();
      await user.click(screen.getByRole('button', { name: /^Publish$/ }));

      await waitFor(() => expect(probe.lab.publishes).toHaveLength(1));
      expect(probe.lab.publishes[0]).toStrictEqual({
        repository: probe.lab.repository.pulp_href,
        simple: true,
        structured: true,
        layout: 'nested_by_digest',
        publish_legacy_release_files: false,
        publish_upstream_release_fields: true,
        signing_service: lastSigner.pulp_href,
      });
      expect(probe.lab.publishedTo).toEqual([`${API}/publications/deb/apt/`]);
      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    });

    it('reads the newest publication of each type for the repository, when Publish now is pressed', async () => {
      const { lab, aptList, verbatimList } = serveLab();
      const { user } = renderNow(lab);

      expect(aptList.queries).toHaveLength(0);
      await user.click(await publishNowButton());
      await screen.findByText(/no earlier publication/);

      const apt = Object.fromEntries(
        aptList.queries.find((query) => query.get('limit') === '1') ?? [],
      );
      expect(apt).toMatchObject({
        repository: lab.repository.pulp_href,
        ordering: '-pulp_created',
      });
      expect(verbatimList.queries).toHaveLength(1);
    });

    it('opens with Verbatim chosen when the newest publication is verbatim, and publishes verbatim', async () => {
      const probe = serveLab((repository) => ({
        apt: [apt(repository, '2001-01-01T00:00:00Z')],
        verbatim: [verbatimAt(repository, '2006-01-01T00:00:00Z')],
      }));
      const { user } = renderNow(probe.lab);

      await user.click(await publishNowButton());

      await waitFor(() =>
        expect(screen.getByLabelText('Publication type')).toHaveValue(
          'verbatim',
        ),
      );
      expect(screen.queryByLabelText('Signing service')).toBeNull();
      await user.click(screen.getByRole('button', { name: /^Publish$/ }));

      await waitFor(() => expect(probe.lab.publishes).toHaveLength(1));
      expect(probe.lab.publishes[0]).toStrictEqual({
        repository: probe.lab.repository.pulp_href,
      });
      expect(probe.lab.publishedTo).toEqual([
        `${API}/publications/deb/verbatim/`,
      ]);
    });

    it("opens with the server defaults and the repository's signing service when there is no publication", async () => {
      const { lab } = serveLab();
      const { user } = renderNow(lab);

      await user.click(await publishNowButton());

      expect(await screen.findByLabelText('Layout')).toHaveValue(
        'nested_alphabetically',
      );
      await waitFor(() =>
        expect(screen.getByLabelText('Signing service')).toHaveValue(
          repositorySigner.pulp_href,
        ),
      );
      expect(screen.getByLabelText('Publication type')).toHaveValue('apt');
      await user.click(screen.getByRole('button', { name: /^Publish$/ }));

      await waitFor(() => expect(lab.publishes).toHaveLength(1));
      expect(lab.publishes[0]).toStrictEqual({
        repository: lab.repository.pulp_href,
        signing_service: repositorySigner.pulp_href,
        publish_upstream_release_fields: true,
      });
    });

    it('closes without a request when Skip is pressed', async () => {
      const { lab, aptList, verbatimList } = serveLab();
      const onDone = vi.fn();
      const { user } = renderNow(lab, onDone);

      await user.click(await screen.findByRole('button', { name: 'Skip' }));

      expect(onDone).toHaveBeenCalledTimes(1);
      expect(lab.publishes).toEqual([]);
      expect(aptList.queries).toEqual([]);
      expect(verbatimList.queries).toEqual([]);
    });

    it('offers nothing to a user who may not add publications', async () => {
      permissions.stop();
      permissions = servePermissions({ id: 7, isStaff: false });
      const { lab } = serveLab();
      renderNow(lab);

      await waitFor(() =>
        expect(
          screen.queryByRole('button', { name: 'Publish now' }),
        ).toBeNull(),
      );
      expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    });

    it('says the last settings could not be read, and offers to try again, when a read fails', async () => {
      const { lab } = serveLab();
      server.use(
        http.get(`*${API}/publications/deb/verbatim/`, () =>
          HttpResponse.json({ detail: 'no' }, { status: 500 }),
        ),
      );
      const { user } = renderNow(lab);

      await user.click(await publishNowButton());

      expect(
        await screen.findByText(
          /settings of the last publication could not be read/,
        ),
      ).toBeVisible();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByRole('button', { name: 'Skip' })).toBeVisible();
    });
  },
);
