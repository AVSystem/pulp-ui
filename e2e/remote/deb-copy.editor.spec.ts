import { type APIRequestContext, expect, test } from '@playwright/test';
import { getUsersListUrl } from '@pulp-ui/sdk/core/users';
import {
  getUsersRolesCreateUrl,
  getUsersRolesDeleteUrl,
} from '@pulp-ui/sdk/core/users-roles';
import { getRepositoriesDebAptListUrl } from '@pulp-ui/sdk/deb/repositories-apt';
import { account } from '../support/accounts';
import { type PulpObject, TestObjects } from '../support/api';
import {
  chooseRepository,
  latestVersion,
  openContentTab,
  releaseComponentsOf,
  showFileList,
  tickPackage,
} from '../support/deb-screens';
import { apiCall, apiPost } from '../support/sdk-request';
import { recordRequests } from '../support/upload-screens';

// Copying packages as the editor, who is neither staff nor a superuser and may
// change deb repositories through a global role the administrator gives for the
// run and this spec takes away again (the interface shows deb actions only for
// permissions held on every repository, not for a role on a single one). The
// copy goes straight through the repository's own change: the server's copy,
// which an account may start only when it can also read the source, is never
// asked for by an account that is not staff. The package keeps the release and
// component it had.

const OWNER = 'deb.aptrepository_owner';
const REPOSITORIES = getRepositoriesDebAptListUrl();

let objects: TestObjects;
let admin: APIRequestContext;
let grant: string | null = null;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  admin = (objects = await TestObjects.open('debcopyed')).api;
  const [editor] = await objects.list(getUsersListUrl(), {
    username: account('editor').username,
    fields: 'pulp_href',
  });
  expect(editor, 'the editor account exists').toBeTruthy();
  const made = await apiPost<PulpObject>(
    admin,
    getUsersRolesCreateUrl((editor as PulpObject).pulp_href),
    { role: OWNER, content_object: null },
  );
  grant = made.pulp_href;
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  // the grant first, so nothing the editor may reach is left if the clean-up
  // of the objects fails
  if (grant) {
    await apiCall(admin, 'DELETE', getUsersRolesDeleteUrl(grant), {
      accept: [404],
    });
    grant = null;
  }
  await objects?.cleanUp();
});

async function repositoryOf(suffix: string): Promise<PulpObject> {
  return objects.create(REPOSITORIES, { name: objects.name(suffix) });
}

test('the editor copies a package through the repository change, without the server copy, and it keeps stable/main', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const source = await repositoryOf('src');
  const target = await repositoryOf('dst');
  const packageName = objects.name('ed-pkg');
  const unit = await objects.uploadDeb(source.pulp_href, packageName);
  await objects.uploadDeb(source.pulp_href, objects.name('ed-other'));

  const requests = recordRequests(page);
  await openContentTab(page, source['name'] as string);
  await showFileList(page);
  await tickPackage(page, packageName);
  await page.getByRole('button', { name: 'Copy to...' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Copy to another repository');
  await chooseRepository(dialog, target['name'] as string);
  await dialog.getByRole('button', { name: 'Copy', exact: true }).click();

  const result = dialog.locator('[data-cy=copy-result]');
  await expect(result.locator('table[aria-label="Added"]')).toContainText(
    packageName,
    { timeout: 120_000 },
  );
  // the account never asked for the server copy, so nothing was refused
  await expect(result.locator('[data-cy=copy-refused]')).toHaveCount(0);

  expect(
    requests.filter((line) => /\/deb\/copy\//.test(line)),
    'requests to the server copy',
  ).toEqual([]);
  expect(
    requests.filter(
      (line) =>
        line.startsWith('POST ') &&
        line.includes('/repositories/deb/apt/') &&
        line.endsWith('/modify/'),
    ),
    'requests to the repository change',
  ).toHaveLength(1);

  const version = await latestVersion(objects, target.pulp_href);
  expect(
    await releaseComponentsOf(objects, version, unit.pulp_href),
    'release components of the package copied by the editor',
  ).toEqual(['stable/main']);
});
