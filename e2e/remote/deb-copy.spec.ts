import { type Browser, type Page, expect, test } from '@playwright/test';
import { getContentguardsCoreRbacListUrl } from '@pulp-ui/sdk/core/contentguards-rbac';
import { getSigningServicesListUrl } from '@pulp-ui/sdk/core/signing-services';
import { getUsersListUrl } from '@pulp-ui/sdk/core/users';
import { getUsersRolesCreateUrl } from '@pulp-ui/sdk/core/users-roles';
import { getRepositoriesDebAptListUrl } from '@pulp-ui/sdk/deb/repositories-apt';
import { randomBytes } from 'node:crypto';
import { type PulpObject, TestObjects } from '../support/api';
import {
  chooseRepository,
  indexEntry,
  indexField,
  latestVersion,
  openContentTab,
  releaseComponentsOf,
  servedText,
  servingClient,
  showFileList,
  tickPackage,
} from '../support/deb-screens';
import {
  PLUGINS,
  SERVING_GUARD,
  findByName,
} from '../support/distribution-screens';
import { deb } from '../support/packages';
import { apiPost } from '../support/sdk-request';
import { submitLoginForm } from '../support/sign-in';

// Packages copied from one deb repository into another, against a real server:
// the dependency hint and the "Add packages from another repository" dialog
// through to a published, served package; "Copy to..." from the Content tab of
// the source; an account that is staff without being a superuser; and the same
// account after a refused server copy. In every path the copied packages keep
// the release and component they had, which the server records in units of
// their own and which the spec reads back from the API. The sources are made
// through the API with each package uploaded into the release stable and the
// component main, so the structure exists as the server records it.

const REPOSITORIES = getRepositoriesDebAptListUrl();
const LAB_SIGNING_SERVICE = 'zz-synth-apt-release';

let objects: TestObjects;
let guard: PulpObject;
let signing: PulpObject;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  objects = await TestObjects.open('debcopy');
  const guardFound = await findByName(
    objects.api,
    getContentguardsCoreRbacListUrl(),
    SERVING_GUARD,
  );
  expect(
    guardFound,
    `the lab holds the content guard ${SERVING_GUARD}`,
  ).toBeTruthy();
  guard = guardFound as PulpObject;
  const signingFound = await findByName(
    objects.api,
    getSigningServicesListUrl(),
    LAB_SIGNING_SERVICE,
  );
  expect(
    signingFound,
    `the lab holds the signing service ${LAB_SIGNING_SERVICE}`,
  ).toBeTruthy();
  signing = signingFound as PulpObject;
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  await objects?.cleanUp();
});

// A deb repository of the run holding one generated package per name, each
// uploaded into stable/main as a version of its own.
async function sourceOf(
  suffix: string,
  packages: { name: string; fields?: Record<string, string> }[],
): Promise<{ repository: PulpObject; units: Record<string, PulpObject> }> {
  const repository = await objects.create(REPOSITORIES, {
    name: objects.name(suffix),
  });
  const units: Record<string, PulpObject> = {};
  for (const { name, fields } of packages) {
    units[name] = await objects.uploadDeb(
      repository.pulp_href,
      objects.name(name),
      '1.0',
      { fields: fields ?? {} },
    );
  }
  return { repository, units };
}

// The Content tab of the source, the file list, one ticked package and the
// "Copy to..." dialog with the target chosen.
async function copyTo(
  page: Page,
  source: PulpObject,
  target: PulpObject,
  packageName: string,
): Promise<void> {
  await openContentTab(page, source['name'] as string);
  await showFileList(page);
  await tickPackage(page, packageName);
  await page.getByRole('button', { name: 'Copy to...' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Copy to another repository');
  await chooseRepository(dialog, target['name'] as string);
  await dialog.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(dialog.locator('[data-cy=copy-result]')).toBeVisible();
}

test('a package copied with its dependency from another repository is published and served by the customer distribution', async ({
  page,
}) => {
  test.setTimeout(420_000);
  const app = objects.name('app');
  const lib = objects.name('lib');
  const other = objects.name('other');
  const { repository: source, units } = await sourceOf('src', [
    { name: 'app', fields: { Depends: lib } },
    { name: 'lib' },
    { name: 'other' },
  ]);

  // the customer repository signs with the lab service and is served through
  // a distribution that needs credentials
  const customer = await objects.create(REPOSITORIES, {
    name: objects.name('cust'),
    signing_service: signing.pulp_href,
  });
  const served = await objects.create(PLUGINS.deb.distributions, {
    name: objects.name('cust'),
    base_path: objects.name('cust'),
    repository: customer.pulp_href,
    content_guard: guard.pulp_href,
  });
  const url = `${String(served['base_url']).replace(/\/?$/, '/')}`;

  await openContentTab(page, customer['name'] as string);
  await page
    .getByRole('button', { name: 'Add packages from another repository' })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Add packages from another repository');
  await expect(dialog.locator('[data-cy=copy-note]')).toContainText(
    'Dependencies are not copied',
  );
  await chooseRepository(dialog, source['name'] as string);
  // the latest version of the source is the default: it holds all three
  await expect(dialog.getByLabel('Version')).toHaveValue('3');
  await showFileList(dialog);
  await tickPackage(dialog, app);

  // the hint names the dependency the package declares
  const hint = dialog.getByText('Dependencies of the selected packages');
  await expect(hint).toBeVisible();
  const dependency = dialog.getByRole('checkbox', {
    name: new RegExp(`^Copy it too: ${lib} `),
  });
  await expect(dependency).toBeVisible();
  await expect(
    dialog.getByRole('checkbox', {
      name: new RegExp(`^Copy it too: ${other} `),
    }),
  ).toHaveCount(0);
  await dependency.click();
  await expect(dialog.getByText(`Also copied: ${lib}`)).toBeVisible();

  await dialog.getByRole('button', { name: 'Add 2 items' }).click();

  // the result lists both under Added, and nothing was replaced
  const result = dialog.locator('[data-cy=copy-result]');
  await expect(result).toBeVisible();
  const added = result.locator('table[aria-label="Added"]');
  await expect(added).toBeVisible({ timeout: 120_000 });
  await expect(added).toContainText(app);
  await expect(added).toContainText(lib);
  await expect(added).not.toContainText(other);
  await expect(result).toContainText('Nothing was replaced.');
  await expect(result.locator('[data-cy=copy-refused]')).toHaveCount(0);

  // the version the copy made holds both with the release structure
  const version = await latestVersion(objects, customer.pulp_href);
  for (const name of ['app', 'lib']) {
    expect(
      await releaseComponentsOf(
        objects,
        version,
        (units[name] as PulpObject).pulp_href,
      ),
      `release components of ${name} in the customer repository`,
    ).toEqual(['stable/main']);
  }

  // publish from the result, with the repository's own settings
  await result.getByRole('button', { name: 'Publish now' }).click();
  const publish = page.locator('[data-cy=PublishDialog]');
  await expect(publish).toContainText(
    `Publish repository "${customer['name'] as string}"`,
  );
  await publish.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(publish).toHaveCount(0);
  await expect(
    page.getByText(`Publish of ${customer['name'] as string} finished.`),
  ).toBeVisible({ timeout: 180_000 });

  // what apt reads: both packages in the index and the file of the first
  const client = await servingClient();
  try {
    const index = await servedText(
      client,
      `${url}dists/stable/main/binary-all/Packages`,
    );
    const appEntry = indexEntry(index, app);
    const libEntry = indexEntry(index, lib);
    expect(appEntry, 'the copied package is listed').toBeTruthy();
    expect(libEntry, 'its dependency is listed').toBeTruthy();
    expect(indexEntry(index, other), 'a package not copied').toBeNull();
    expect(indexField(appEntry as string, 'Depends')).toBe(lib);

    const filename = indexField(appEntry as string, 'Filename');
    expect(filename).toMatch(/^pool\/main\//);
    const file = await client.get(`${url}${filename}`);
    expect(file.status(), 'the package file').toBe(200);
    expect((await file.body()).toString('base64')).toBe(
      deb(app, '1.0', { Depends: lib }).buffer.toString('base64'),
    );
    test.info().annotations.push({
      type: 'packages-index',
      description: `2 entries: ${indexField(appEntry as string, 'Package')} ${indexField(appEntry as string, 'Version')}, ${indexField(libEntry as string, 'Package')} ${indexField(libEntry as string, 'Version')}; Filename ${filename}`,
    });
  } finally {
    await client.dispose();
  }
});

test('Copy to... from the Content tab of the source puts the package in stable/main of the chosen target', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { repository: source, units } = await sourceOf('ct-src', [
    { name: 'ct-one' },
    { name: 'ct-two' },
  ]);
  const target = await objects.create(REPOSITORIES, {
    name: objects.name('ct-dst'),
  });

  await copyTo(page, source, target, objects.name('ct-one'));
  const result = page.getByRole('dialog').locator('[data-cy=copy-result]');
  const added = result.locator('table[aria-label="Added"]');
  await expect(added).toBeVisible({ timeout: 120_000 });
  await expect(added).toContainText(objects.name('ct-one'));
  await expect(added).not.toContainText(objects.name('ct-two'));
  // an administrator's copy is the server's own copy: nothing was refused
  await expect(result.locator('[data-cy=copy-refused]')).toHaveCount(0);

  const version = await latestVersion(objects, target.pulp_href);
  expect(
    await releaseComponentsOf(
      objects,
      version,
      (units['ct-one'] as PulpObject).pulp_href,
    ),
    'release components of the copied package in the target',
  ).toEqual(['stable/main']);
  expect(
    await releaseComponentsOf(
      objects,
      version,
      (units['ct-two'] as PulpObject).pulp_href,
    ),
    'a package that was not copied',
  ).toEqual([]);
});

// The interface takes the staff flag of a user's record for the superuser flag,
// which the server does not expose to a signed-in user, so an account that is
// staff without being a superuser asks the server's copy first. The deployment
// allows that copy to an account that may change the target and read the
// source, so a runtime account with a global role takes the server's copy.

interface Staff {
  page: Page;
  requests: string[];
  close: () => Promise<void>;
}

// A signed-in session of a new staff account that holds the deb repository
// owner role on every repository and is not a superuser. The account is
// deleted by the clean-up of the run, and the session is its own: the project's
// saved session is the administrator's.
async function staffSession(browser: Browser, suffix: string): Promise<Staff> {
  const username = objects.name(suffix);
  const password = randomBytes(12).toString('hex');
  const user = await objects.create(getUsersListUrl(), {
    username,
    password,
    is_staff: true,
  });
  await apiPost(objects.api, getUsersRolesCreateUrl(user.pulp_href), {
    role: 'deb.aptrepository_owner',
    content_object: null,
  });
  const context = await browser.newContext({
    baseURL: process.env['PULP_UI_E2E_BASE_URL'],
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  const requests: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.includes('/api/v3/')) {
      requests.push(`${request.method()} ${pathname}`);
    }
  });
  await page.goto('login');
  await submitLoginForm(page, username, password);
  await expect(page.locator('[data-cy=user-dropdown]')).toBeVisible({
    timeout: 60_000,
  });
  return { page, requests, close: () => context.close() };
}

const copies = (requests: string[]) =>
  requests.filter((line) => /^POST .*\/deb\/copy\/$/.test(line));

test('an account that is staff but not a superuser copies with the server copy when it may change the target and read the source, and the package keeps stable/main', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { repository: source, units } = await sourceOf('st-src', [
    { name: 'st-pkg' },
  ]);
  const target = await objects.create(REPOSITORIES, {
    name: objects.name('st-dst'),
  });
  const staff = await staffSession(browser, 'staff-user');
  try {
    await copyTo(staff.page, source, target, objects.name('st-pkg'));
    const result = staff.page
      .getByRole('dialog')
      .locator('[data-cy=copy-result]');
    await expect(result.locator('table[aria-label="Added"]')).toContainText(
      objects.name('st-pkg'),
      { timeout: 120_000 },
    );
    await expect(result.locator('[data-cy=copy-refused]')).toHaveCount(0);
  } finally {
    await staff.close();
  }
  expect(copies(staff.requests), 'server copies tried').toHaveLength(1);

  const version = await latestVersion(objects, target.pulp_href);
  expect(
    await releaseComponentsOf(
      objects,
      version,
      (units['st-pkg'] as PulpObject).pulp_href,
    ),
    'release components of the package copied by the staff account',
  ).toEqual(['stable/main']);
});

test('when the server refuses the copy of a staff account the copy goes through the repository change, says so, and the package keeps stable/main', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { repository: source, units } = await sourceOf('rf-src', [
    { name: 'rf-pkg' },
  ]);
  const target = await objects.create(REPOSITORIES, {
    name: objects.name('rf-dst'),
  });
  const staff = await staffSession(browser, 'refused-user');
  try {
    // the server's copy is refused in the browser; everything after it, the
    // reads of the release structure and the change of the target, is real
    await staff.page.route(/\/deb\/copy\/$/, (route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({
          detail: 'You do not have permission to perform this action.',
        }),
      }),
    );
    await copyTo(staff.page, source, target, objects.name('rf-pkg'));
    const result = staff.page
      .getByRole('dialog')
      .locator('[data-cy=copy-result]');
    await expect(result.locator('table[aria-label="Added"]')).toContainText(
      objects.name('rf-pkg'),
      { timeout: 120_000 },
    );
    await expect(result.locator('[data-cy=copy-refused]')).toContainText(
      "The copy went through the repository's own change.",
    );
  } finally {
    await staff.close();
  }
  expect(copies(staff.requests), 'server copies tried').toHaveLength(1);
  expect(
    staff.requests.filter(
      (line) =>
        line.startsWith('POST ') &&
        line.includes('/repositories/deb/apt/') &&
        line.endsWith('/modify/'),
    ),
    'requests to the repository change',
  ).toHaveLength(1);

  const version = await latestVersion(objects, target.pulp_href);
  expect(
    await releaseComponentsOf(
      objects,
      version,
      (units['rf-pkg'] as PulpObject).pulp_href,
    ),
    'release components of the package copied after the refusal',
  ).toEqual(['stable/main']);
});
