import {
  type Locator,
  type Page,
  expect,
  request,
  test,
} from '@playwright/test';
import { getContentguardsCoreRbacListUrl } from '@pulp-ui/sdk/core/contentguards-rbac';
import { getContentDebPackagesSetLabelUrl } from '@pulp-ui/sdk/deb/content-packages';
import { getPublicationsDebAptListUrl } from '@pulp-ui/sdk/deb/publications-apt';
import { getRepositoriesDebAptListUrl } from '@pulp-ui/sdk/deb/repositories-apt';
import { type PulpObject, TestObjects } from '../support/api';
import {
  latestVersion,
  servedText,
  servingClient,
  showFileList,
} from '../support/deb-screens';
import {
  PLUGINS,
  SERVING_GUARD,
  findByName,
} from '../support/distribution-screens';
import { origin } from '../support/env';
import { deb } from '../support/packages';
import { NO_FINDINGS, watchPage } from '../support/page-hygiene';
import { apiPost } from '../support/sdk-request';
import { title } from '../support/sign-in';

// The package browser of a deb repository against a real server: the grouped
// layout with the newest version by Debian order, the file list, each filter
// in both layouts, the side panel with its fields and download link, and what
// the panel says when the version a distribution serves lacks the package, and
// the page hygiene of the file list and of the open panel. The
// repository holds one package name at three versions and a second name built
// for another architecture, is published structured and is served through a
// distribution that needs credentials.

const REPOSITORIES = getRepositoriesDebAptListUrl();
const VERSIONS = ['1.9', '1.10', '2:0.1'];

let objects: TestObjects;
let repository: PulpObject;
let distribution: PulpObject;
let names: { a: string; b: string };
let units: { a: Record<string, PulpObject>; b: PulpObject };
let url: string;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(300_000);
  objects = await TestObjects.open('debpk');
  const guard = await findByName(
    objects.api,
    getContentguardsCoreRbacListUrl(),
    SERVING_GUARD,
  );
  expect(
    guard,
    `the lab holds the content guard ${SERVING_GUARD}`,
  ).toBeTruthy();

  names = { a: objects.name('aa'), b: objects.name('bb') };
  repository = await objects.create(REPOSITORIES, {
    name: objects.name('repo'),
  });
  units = { a: {}, b: {} as PulpObject };
  for (const version of VERSIONS) {
    units.a[version] = await objects.uploadDeb(
      repository.pulp_href,
      names.a,
      version,
    );
  }
  units.b = await objects.uploadDeb(repository.pulp_href, names.b, '1.0', {
    fields: { Architecture: 'amd64' },
  });
  await apiPost(
    objects.api,
    getContentDebPackagesSetLabelUrl(units.b.pulp_href),
    { key: 'tier', value: 'gold' },
  );

  // published structured and served through a guarded distribution
  await objects.create(getPublicationsDebAptListUrl(), {
    repository_version: await latestVersion(objects, repository.pulp_href),
    structured: true,
    simple: false,
  });
  distribution = await objects.create(PLUGINS.deb.distributions, {
    name: objects.name('dist'),
    base_path: objects.name('dist'),
    repository: repository.pulp_href,
    content_guard: (guard as PulpObject).pulp_href,
  });
  url = String(distribution['base_url']).replace(/\/?$/, '/');
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  await objects?.cleanUp();
});

const base = () =>
  `deb/repositories/${encodeURIComponent(repository['name'] as string)}/content`;

// The table of the Content tab in either layout.
const table = (page: Page): Locator =>
  page.getByRole('grid', { name: 'Packages', exact: true });

// The rows of the table: one per package name when grouped, one per file in the
// file list. Rows of an expanded group are not counted: no group is open here.
const rows = (page: Page): Locator => table(page).locator('tbody tr');

async function open(page: Page, flat: boolean, search = ''): Promise<void> {
  const params = new URLSearchParams(search);
  if (flat) {
    params.set('view', 'flat');
  }
  const query = params.size > 0 ? `?${params.toString()}` : '';
  await page.goto(`${base()}${query}`);
  await expect(title(page, repository['name'] as string)).toBeVisible();
  await expect(table(page)).toBeVisible();
  await expect(table(page)).toHaveAttribute('data-rows-loaded', 'true');
}

// Applies one filter of the toolbar: picks it by title, then types the value,
// or chooses it when the filter offers the choices of the version (a filter
// whose choices the version does not have takes text).
async function filterBy(
  page: Page,
  filter: string,
  value: string,
  choices = false,
): Promise<void> {
  const bar = page.locator('[data-cy=compound_filter]');
  await bar.getByRole('button').first().click();
  await page.getByRole('menuitem', { name: filter, exact: true }).click();
  const box = bar.getByRole('textbox');
  if (choices && !(await box.isVisible())) {
    await bar.getByRole('button').nth(1).click();
    await page.getByRole('option', { name: value }).click();
  } else {
    await box.fill(value);
    await box.press('Enter');
  }
}

test('the grouped layout shows the newest version by Debian order and how many versions there are', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await open(page, false);
  await expect(rows(page)).toHaveCount(2);
  const first = rows(page).filter({ hasText: names.a });
  const cells = await first.getByRole('gridcell').allInnerTexts();
  // the epoch outranks 1.10, which outranks 1.9
  expect(cells).toContain('2:0.1');
  expect(cells, 'versions of the name').toContain('3');
  expect(cells, 'files of the name').toContain('3');
  const second = rows(page).filter({ hasText: names.b });
  expect(await second.getByRole('gridcell').allInnerTexts()).toContain('amd64');

  // expanding a group lists its files newest first
  await first.getByRole('button', { name: /Details|Show/ }).click();
  const files = page.getByRole('grid', { name: `Files of ${names.a}` });
  await expect(files).toBeVisible();
  const order = (await files.locator('tbody tr').allInnerTexts()).map(
    (line) => VERSIONS.find((version) => line.includes(version)) ?? '',
  );
  expect(order).toEqual(['2:0.1', '1.10', '1.9']);
});

test('the file list is the layout with the view parameter and holds every file', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await open(page, false);
  await showFileList(page);
  await expect(page).toHaveURL(/view=flat/);
  await expect(rows(page)).toHaveCount(4);
});

// Each filter narrows the grouped layout and the file list to the same
// packages: the groups left are the names of the files left.
const FILTERS: {
  title: string;
  value: () => Promise<string>;
  choose?: boolean;
  files: () => number;
  groups: () => string[];
}[] = [
  {
    title: 'Package name',
    value: async () => names.b,
    files: () => 1,
    groups: () => [names.b],
  },
  {
    title: 'Version',
    value: async () => '1.10',
    files: () => 1,
    groups: () => [names.a],
  },
  {
    title: 'Architecture',
    value: async () => 'amd64',
    choose: true,
    files: () => 1,
    groups: () => [names.b],
  },
  {
    title: 'Release / component',
    value: async () => 'stable / main',
    choose: true,
    files: () => 4,
    groups: () => [names.a, names.b],
  },
  {
    title: 'SHA256',
    value: async () => String((await objects.get(units.b.pulp_href))['sha256']),
    files: () => 1,
    groups: () => [names.b],
  },
  {
    title: 'Labels',
    value: async () => 'tier=gold',
    files: () => 1,
    groups: () => [names.b],
  },
];

for (const layout of ['grouped', 'file list']) {
  for (const filter of FILTERS) {
    test(`the ${filter.title} filter narrows the ${layout} layout`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await open(page, layout === 'file list');
      await filterBy(page, filter.title, await filter.value(), filter.choose);
      if (layout === 'file list') {
        await expect(rows(page)).toHaveCount(filter.files());
      } else {
        await expect(rows(page)).toHaveCount(filter.groups().length);
        for (const name of filter.groups()) {
          await expect(rows(page).filter({ hasText: name })).toHaveCount(1);
        }
      }
    });
  }
}

test('the side panel opens from a row with the control fields, sha256, labels, release components and paths, and survives a reload', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await open(page, true);
  const row = rows(page).filter({ hasText: names.b });
  await row.getByRole('button', { name: names.b, exact: true }).click();
  await expect(page).toHaveURL(/unit=/);

  const panel = page.locator('.pf-v6-c-drawer__panel');
  await expect(
    panel.getByRole('heading', { name: `${names.b} 1.0 (amd64)` }),
  ).toBeVisible();
  const term = (label: string) =>
    panel.locator('dt', { hasText: new RegExp(`^${label}$`) });
  const value = (label: string) =>
    term(label).locator('xpath=following-sibling::dd[1]');

  await expect(value('Package')).toHaveText(names.b);
  await expect(value('Version')).toHaveText('1.0');
  await expect(value('Architecture')).toHaveText('amd64');
  await expect(value('Section')).toHaveText('misc');
  await expect(value('Maintainer')).toContainText('generated@example.invalid');
  const sha256 = String((await objects.get(units.b.pulp_href))['sha256']);
  await expect(value('SHA256')).toHaveText(sha256);
  await expect(value('Labels')).toContainText('tier');
  await expect(value('Labels')).toContainText('gold');
  await expect(value('Release / component')).toHaveText('stable/main');
  await expect(value('Upstream path')).toContainText(names.b);
  await expect(value('Published path')).toContainText(
    `pool/main/${names.b.slice(0, 1)}/${names.b}/`,
  );

  // a reload keeps the panel open on the same package
  await page.reload();
  await expect(
    page
      .locator('.pf-v6-c-drawer__panel')
      .getByRole('heading', { name: `${names.b} 1.0 (amd64)` }),
  ).toBeVisible();
});

test('the download link of a guarded distribution shows the address and the curl line, and the address returns the package bytes', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await open(page, true);
  const row = rows(page).filter({ hasText: names.b });
  await row.getByRole('button', { name: names.b, exact: true }).click();
  const panel = page.locator('.pf-v6-c-drawer__panel');
  const line = panel.locator('[data-cy=DownloadLine]');
  await expect(line).toBeVisible();
  await expect(line).toContainText(url);
  const address = (await line.locator('span').first().textContent())?.trim();
  expect(address, 'the address shown').toMatch(/^https?:\/\//);
  await expect(line.locator('code')).toContainText(
    "curl -fsSLO -u '<user>:<token>' ",
  );
  await expect(line.locator('code')).toContainText(address as string);

  // no credential is ever written into the panel; the address works with one
  const client = await servingClient();
  try {
    const expected = deb(names.b, '1.0', { Architecture: 'amd64' });
    await servedText(client, address as string);
    const file = await client.get(address as string);
    expect(file.status()).toBe(200);
    expect((await file.body()).toString('base64')).toBe(
      expected.buffer.toString('base64'),
    );
    const anonymous = await request.newContext();
    try {
      expect([401, 403]).toContain(
        (await anonymous.get(address as string)).status(),
      );
    } finally {
      await anonymous.dispose();
    }
  } finally {
    await client.dispose();
  }
});

test('after a new version adds a package the panel says that the served version lacks it and offers no link', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const added = objects.name('cc');
  await objects.uploadDeb(repository.pulp_href, added);

  await open(page, true);
  const row = rows(page).filter({ hasText: added });
  await row.getByRole('button', { name: added, exact: true }).click();
  const panel = page.locator('.pf-v6-c-drawer__panel');
  const line = panel.locator('[data-cy=DownloadLine]');
  await expect(line).toContainText(
    'The distribution serves a version without this package',
  );
  await expect(line.getByRole('link')).toHaveCount(0);
  await expect(line.locator('code')).toHaveCount(0);

  // the package that was published keeps its link
  await panel.getByRole('button', { name: 'Close' }).click();
  await rows(page)
    .filter({ hasText: names.b })
    .getByRole('button', { name: names.b, exact: true })
    .click();
  await expect(
    page.locator('.pf-v6-c-drawer__panel [data-cy=DownloadLine] code'),
  ).toBeVisible();
});

// The two states the crawler never visits, because it opens each route once
// without query parameters: the file list and the open side panel. Each loads
// as a fresh page and is judged as the crawler judges a screen.
test('the file list loads without an error, a failed or repeated request or an accessibility violation', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const watch = watchPage(page, origin());
  await open(page, true);
  await expect(rows(page).filter({ hasText: names.b })).toHaveCount(1);
  expect(await watch.findings()).toEqual(NO_FINDINGS);
});

test('the open side panel loads without an error, a failed or repeated request or an accessibility violation', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const watch = watchPage(page, origin());
  await open(
    page,
    true,
    new URLSearchParams({ unit: units.b.pulp_href }).toString(),
  );
  const panel = page.locator('.pf-v6-c-drawer__panel');
  await expect(
    panel.getByRole('heading', { name: `${names.b} 1.0 (amd64)` }),
  ).toBeVisible();
  await expect(panel.locator('[data-cy=DownloadLine] code')).toBeVisible();
  expect(await watch.findings()).toEqual(NO_FINDINGS);
});
