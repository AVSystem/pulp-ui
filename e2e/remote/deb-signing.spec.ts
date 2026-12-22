import {
  type APIRequestContext,
  type Page,
  expect,
  request,
  test,
} from '@playwright/test';
import { getSigningServicesListUrl } from '@pulp-ui/sdk/core/signing-services';
import { getUsersListUrl } from '@pulp-ui/sdk/core/users';
import { getUsersRolesCreateUrl } from '@pulp-ui/sdk/core/users-roles';
import { getDistributionsDebAptListUrl } from '@pulp-ui/sdk/deb/distributions-apt';
import { getPublicationsDebAptListUrl } from '@pulp-ui/sdk/deb/publications-apt';
import { getRepositoriesDebAptListUrl } from '@pulp-ui/sdk/deb/repositories-apt';
import { randomBytes } from 'node:crypto';
import { type PulpObject, TestObjects } from '../support/api';
import { chooseSigningService } from '../support/deb-screens';
import { apiPost } from '../support/sdk-request';
import { submitLoginForm, title } from '../support/sign-in';

// Signing of apt publications against a real server, with the two lab signing
// services: the repository form lists the service with its fingerprint and the
// server's refusal of a service of the wrong type shows under the field; a
// publish records the signer (the repository's, or the one chosen in the
// dialog) with the publication; a repository without a service publishes
// unsigned after the dialog's notice and its public distribution serves no
// InRelease but a Release, with the trusted forms in its snippet; and a user
// who may not read signing services sees the service as set, read-only, and
// keeps it when another field is saved.

const SIGNING = 'zz-synth-apt-release';
const WRONG_TYPE = 'zz-synth-detached';

let objects: TestObjects;
let admin: APIRequestContext;
let signing: PulpObject;
let wrongType: PulpObject;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  admin = (objects = await TestObjects.open('debsign')).api;
  const named = async (name: string): Promise<PulpObject> => {
    const found = (
      await objects.list(getSigningServicesListUrl().split('?')[0] as string, {
        name,
      })
    )[0];
    expect(found, `the lab holds the signing service ${name}`).toBeTruthy();
    return found as PulpObject;
  };
  signing = await named(SIGNING);
  wrongType = await named(WRONG_TYPE);
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  await objects?.cleanUp();
});

const REPOSITORIES = getRepositoriesDebAptListUrl();

const repositoryPage = (page: Page, name: string): Promise<unknown> =>
  page.goto(`deb/repositories/${encodeURIComponent(name)}`);

// The publications of a repository, newest first.
async function publicationsOf(href: string): Promise<PulpObject[]> {
  const found = await objects.list(getPublicationsDebAptListUrl(), {
    repository: href,
    ordering: '-pulp_created',
    fields: 'pulp_href,signing_service,pulp_created',
  });
  return found;
}

// Opens the publish dialog of the repository's page.
async function openPublish(page: Page, name: string) {
  await repositoryPage(page, name);
  await expect(title(page, name)).toBeVisible();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.locator('[data-cy=PublishDialog]');
  await expect(dialog).toContainText(/Publish (repository|version)/);
  return dialog;
}

async function publishFrom(
  page: Page,
  name: string,
  choose: (dialog: ReturnType<Page['locator']>) => Promise<void>,
): Promise<void> {
  const dialog = await openPublish(page, name);
  await choose(dialog);
  await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(`Publish of ${name} finished.`)).toBeVisible({
    timeout: 180_000,
  });
}

test('the repository form lists the lab service with its fingerprint, shows the server error for a service of the wrong type under the field and saves the right one', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const repository = await objects.create(REPOSITORIES, {
    name: objects.name('signed'),
  });
  const name = repository['name'] as string;

  await page.goto(`deb/repositories/${encodeURIComponent(name)}/edit`);
  const select = page.getByLabel('Signing service', { exact: true });
  await expect(select).toBeVisible();
  await expect(
    select.locator('option', {
      hasText: new RegExp(`^${SIGNING} \\([0-9A-Fa-f]{8,}\\)$`),
    }),
  ).toHaveCount(1);

  await chooseSigningService(page, WRONG_TYPE);
  await page.getByRole('button', { name: 'Save' }).click();
  const refusal = page
    .locator('.pf-v6-c-helper-text__item.pf-m-error')
    .filter({ hasText: /\S/ });
  await expect(refusal.first()).toBeVisible({ timeout: 60_000 });
  test.info().annotations.push({
    type: 'refusal',
    description: ((await refusal.first().textContent()) ?? '').trim(),
  });
  expect(
    (await objects.get(repository.pulp_href))['signing_service'],
    'the refused service is not saved',
  ).not.toBe(wrongType.pulp_href);

  await chooseSigningService(page, SIGNING);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(
    new RegExp(`/deb/repositories/${encodeURIComponent(name)}/?$`),
    { timeout: 60_000 },
  );
  expect((await objects.get(repository.pulp_href))['signing_service']).toBe(
    signing.pulp_href,
  );
});

test('a publish with the repository default records the repository service with the publication', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const repository = (
    await objects.list(REPOSITORIES, {
      name: objects.name('signed'),
    })
  )[0] as PulpObject;
  await objects.uploadDeb(repository.pulp_href, objects.name('p1'));

  await publishFrom(page, repository['name'] as string, async (dialog) => {
    await expect(
      dialog.getByLabel('Signing service', { exact: true }),
    ).toContainText(SIGNING);
  });

  const [latest] = await publicationsOf(repository.pulp_href);
  expect(latest?.['signing_service'], 'recorded with the publication').toBe(
    signing.pulp_href,
  );

  await page.goto(
    `deb/repositories/${encodeURIComponent(repository['name'] as string)}/publications`,
  );
  await expect(page.getByRole('grid', { name: 'Publications' })).toContainText(
    SIGNING,
  );
});

test('without a service on the repository a publish records the service chosen in the dialog, and an unsigned publish follows the notice and is served without an InRelease', async ({
  page,
}) => {
  test.setTimeout(480_000);
  const repository = await objects.create(REPOSITORIES, {
    name: objects.name('plain'),
  });
  const name = repository['name'] as string;
  await objects.uploadDeb(repository.pulp_href, objects.name('q1'));

  // the dialog offers Unsigned and the lab service; choose the service
  await publishFrom(page, name, async (dialog) => {
    const select = dialog.getByLabel('Signing service', { exact: true });
    await expect(
      select.locator('option', { hasText: /^Unsigned$/ }),
    ).toHaveCount(1);
    await expect(
      select.locator('option', { hasText: new RegExp(`^${SIGNING}`) }),
    ).toHaveCount(1);
    await chooseSigningService(dialog, SIGNING);
  });
  expect(
    (await publicationsOf(repository.pulp_href))[0]?.['signing_service'],
    'recorded for that publication',
  ).toBe(signing.pulp_href);
  expect(
    (await objects.get(repository.pulp_href))['signing_service'],
    'the repository keeps none',
  ).toBeNull();

  // a new version, then publish unsigned after the notice
  await objects.uploadDeb(repository.pulp_href, objects.name('q2'));
  await publishFrom(page, name, async (dialog) => {
    const select = dialog.getByLabel('Signing service', { exact: true });
    await select.selectOption({ label: 'Unsigned' });
    await expect(dialog).toContainText(
      'This publication will be unsigned. apt refuses an unsigned repository unless the client marks the source as trusted',
    );
  });
  const publications = await publicationsOf(repository.pulp_href);
  expect(publications).toHaveLength(2);
  const unsigned = publications[0] as PulpObject;
  expect(unsigned['signing_service'], 'the unsigned publication').toBeNull();

  // the Publications tab names the service or Not recorded for each
  await page.goto(`deb/repositories/${encodeURIComponent(name)}/publications`);
  const table = page.getByRole('grid', { name: 'Publications' });
  await expect(table).toContainText(SIGNING);
  await expect(table).toContainText('Not recorded');

  // serve the repository, whose newest publication is the unsigned one, through
  // a public distribution
  const base = objects.name('open');
  const distribution = await objects.create(getDistributionsDebAptListUrl(), {
    name: base,
    base_path: base,
    repository: repository.pulp_href,
    content_guard: null,
  });
  await page.goto(`deb/distributions/${encodeURIComponent(base)}`);
  await expect(title(page, base)).toBeVisible();
  const code = page
    .locator('[data-cy=DistributionDetail-details]')
    .locator('.pf-v6-c-clipboard-copy__text')
    .first();
  await expect(code).toBeVisible();
  const text = ((await code.textContent()) ?? '').trim();
  const url = text.endsWith('/') ? text : `${text}/`;
  expect(url).toMatch(/^https?:\/\//);
  expect(distribution['base_path']).toBe(base);

  const client = await request.newContext();
  try {
    await expect
      .poll(
        async () => (await client.get(`${url}dists/stable/Release`)).status(),
        {
          message: 'Release of the unsigned publication',
          timeout: 90_000,
        },
      )
      .toBe(200);
    expect(
      (await client.get(`${url}dists/stable/InRelease`)).status(),
      'InRelease of an unsigned publication',
    ).toBe(404);
  } finally {
    await client.dispose();
  }

  // the snippet carries the trusted forms under the warning
  const panel = page.locator('[data-cy=DistributionSnippets]');
  const snippet = async (tab: string): Promise<string> => {
    await panel.getByRole('tab', { name: tab, exact: true }).click();
    const block = panel.locator('[data-language]').first();
    await expect(block).toBeVisible();
    // the suites and trust option are written once the publication has been
    // read; until then the snippet holds placeholders
    await expect(block).not.toContainText('<suite>', { timeout: 60_000 });
    return (await block.textContent()) ?? '';
  };
  const sources = await snippet('APT sources');
  expect(sources).toContain('Trusted: yes');
  expect(sources).toContain('# Trusted: yes turns that check off');
  expect(sources).not.toContain('Signed-By:');
  expect(await snippet('APT source line')).toContain('[trusted=yes]');
});

test('a user who may not list signing services sees the repository service as set and read-only, and keeps it when another field is saved', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const repository = await objects.create(REPOSITORIES, {
    name: objects.name('held'),
    signing_service: signing.pulp_href,
  });
  const name = repository['name'] as string;
  const username = objects.name('owner');
  const password = randomBytes(12).toString('hex');
  const user = await objects.create(getUsersListUrl(), { username, password });
  await apiPost(admin, getUsersRolesCreateUrl(user.pulp_href), {
    role: 'deb.aptrepository_owner',
    content_object: null,
  });

  // the account really may not list signing services
  const probe = await request.newContext({
    extraHTTPHeaders: {
      Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
    },
  });
  try {
    const answer = await probe.get(getSigningServicesListUrl());
    const body = answer.ok()
      ? ((await answer.json()) as { count?: number })
      : {};
    expect(
      answer.status() === 403 || body.count === 0,
      'the account sees no signing service',
    ).toBe(true);
  } finally {
    await probe.dispose();
  }

  const context = await browser.newContext({
    baseURL: process.env['PULP_UI_E2E_BASE_URL'],
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  try {
    await page.goto('login');
    await submitLoginForm(page, username, password);
    await expect(page.locator('[data-cy=user-dropdown]')).toBeVisible({
      timeout: 60_000,
    });
    await page.goto(`deb/repositories/${encodeURIComponent(name)}/edit`);
    const select = page.getByLabel('Signing service', { exact: true });
    await expect(select).toBeVisible();
    await expect(select).toContainText('Set (name not readable)');
    await expect(select).toBeDisabled();

    await page.locator('#description').fill('changed by a runtime user');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page).toHaveURL(
      new RegExp(`/deb/repositories/${encodeURIComponent(name)}/?$`),
      { timeout: 60_000 },
    );
  } finally {
    await context.close();
  }
  const saved = await objects.get(repository.pulp_href);
  expect(saved['description']).toBe('changed by a runtime user');
  expect(saved['signing_service'], 'the service is kept').toBe(
    signing.pulp_href,
  );
});
