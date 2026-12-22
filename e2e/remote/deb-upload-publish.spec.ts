import { type Page, expect, request, test } from '@playwright/test';
import { getContentguardsCoreRbacListUrl } from '@pulp-ui/sdk/core/contentguards-rbac';
import { getContentDebPackagesListUrl } from '@pulp-ui/sdk/deb/content-packages';
import { poolPath } from '../../src/descriptors/deb/pool-path';
import { basicAuthorization } from '../../src/utilities/basic-authorization';
import { account } from '../support/accounts';
import { type PulpObject, TestObjects } from '../support/api';
import { chooseSigningService } from '../support/deb-screens';
import {
  SERVING_GUARD,
  chooseGuard,
  createButton,
  distributionsNamed,
  fillNames,
  findByName,
} from '../support/distribution-screens';
import { deb } from '../support/packages';
import { title } from '../support/sign-in';

// A deb package goes from a generated file to an apt client's paths entirely
// through the screens, against a real server: create a deb repository with a
// signing service, upload a package on the Content tab with the distribution
// and component the dialog proposes, publish from the upload dialog, serve the
// publication through a guarded distribution, and read what apt reads: the
// signed InRelease, the Packages index and the package file under the pool
// path the side panel computes. The credentials are built from the accounts
// file when a request is made and are never written anywhere.

const LAB_SIGNING_SERVICE = 'zz-synth-apt-release';

let objects: TestObjects;
let guard: PulpObject;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  objects = await TestObjects.open('deb');
  const found = await findByName(
    objects.api,
    getContentguardsCoreRbacListUrl(),
    SERVING_GUARD,
  );
  expect(
    found,
    `the lab holds the content guard ${SERVING_GUARD}`,
  ).toBeTruthy();
  guard = found as PulpObject;
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  await objects?.cleanUp();
});

// The address shown beside "Client URL" on a distribution's page, as text.
async function shownUrl(page: Page): Promise<string> {
  const details = page.locator('[data-cy=DistributionDetail-details]');
  const code = details.locator('.pf-v6-c-clipboard-copy__text').first();
  await expect(code).toBeVisible();
  const text = (await code.textContent())?.trim() ?? '';
  expect(text, 'the client URL on the page').toMatch(/^https?:\/\//);
  return text.endsWith('/') ? text : `${text}/`;
}

test('a deb package uploaded through the screens is published signed and served as apt reads it', async ({
  page,
}) => {
  test.setTimeout(420_000);
  const name = objects.name('deb');
  const packageName = objects.name('pkg');
  const generated = deb(packageName, '1.0');

  // create the repository with the lab signing service
  await page.goto('deb/repository/new');
  await expect(title(page, 'Add new repository')).toBeVisible();
  await page.locator('#name').fill(name);
  await chooseSigningService(page, LAB_SIGNING_SERVICE);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(
    new RegExp(`/deb/repositories/${encodeURIComponent(name)}/?$`),
  );
  await expect(title(page, name)).toBeVisible();

  // open Upload on the Content tab: distribution and component are proposed
  await page
    .locator('#main-content')
    .getByRole('link', { name: 'Content', exact: true })
    .click();
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  const upload = page.getByRole('dialog');
  await expect(upload).toContainText('Upload files');
  await expect(
    upload.getByRole('textbox', { name: 'Distribution' }),
  ).toHaveValue('stable');
  await expect(upload.getByRole('textbox', { name: 'Component' })).toHaveValue(
    'main',
  );

  // upload the generated package; the server names it, so no path is asked
  await upload.locator('input[type=file]').setInputFiles({
    name: generated.fileName,
    mimeType: 'application/vnd.debian.binary-package',
    buffer: generated.buffer,
  });
  await upload.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(upload.getByText('1 file added')).toBeVisible({
    timeout: 120_000,
  });

  // the units of the package are removed with the run
  const packages = await objects.list(getContentDebPackagesListUrl(), {
    package: packageName,
    fields: 'pulp_href',
  });
  expect(packages, 'the uploaded package').toHaveLength(1);
  objects.trackContent(packages.map(({ pulp_href }) => pulp_href));

  // publish from the dialog: the signing service is the repository's
  await upload.getByRole('button', { name: 'Publish now' }).click();
  const publish = page.locator('[data-cy=PublishDialog]');
  await expect(publish).toContainText(`Publish repository "${name}"`);
  await expect(
    publish.getByLabel('Signing service', { exact: true }),
  ).toContainText(LAB_SIGNING_SERVICE);
  await publish.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(publish).toHaveCount(0);
  await expect(page.getByText(`Publish of ${name} finished.`)).toBeVisible({
    timeout: 180_000,
  });

  // serve it through a guarded distribution
  await page
    .locator('#main-content')
    .getByRole('link', { name: 'Distributions', exact: true })
    .click();
  await page.getByRole('button', { name: 'Create distribution' }).click();
  await expect(title(page, 'Create distribution')).toBeVisible();
  await fillNames(page, name);
  await page.getByRole('radio', { name: /The repository/ }).check();
  await chooseGuard(page, SERVING_GUARD);
  await expect(createButton(page)).toBeEnabled();
  await createButton(page).click();
  await expect(page).toHaveURL(
    new RegExp(`/deb/distributions/${encodeURIComponent(name)}/?$`),
    { timeout: 60_000 },
  );
  await expect(title(page, name)).toBeVisible();
  const made = (await distributionsNamed(objects.api, 'deb', name))[0];
  expect(made?.['content_guard'], 'the guard the user chose').toBe(
    guard.pulp_href,
  );
  const url = await shownUrl(page);

  // read what apt reads, with credentials
  const { username, password } = account('admin');
  const client = await request.newContext({
    extraHTTPHeaders: {
      Authorization: basicAuthorization(username, password),
    },
  });
  try {
    await expect
      .poll(
        async () => (await client.get(`${url}dists/stable/InRelease`)).status(),
        {
          message: 'InRelease with credentials',
          timeout: 90_000,
        },
      )
      .toBe(200);

    const inRelease = (
      await (await client.get(`${url}dists/stable/InRelease`)).body()
    ).toString('utf8');
    expect(inRelease).toContain('-----BEGIN PGP SIGNED MESSAGE-----');
    expect(inRelease).toContain('-----BEGIN PGP SIGNATURE-----');
    expect(inRelease).toMatch(/^(Suite|Codename): stable$/m);
    expect(inRelease).toMatch(/^Components:.*\bmain\b/m);

    const index = await client.get(
      `${url}dists/stable/main/binary-all/Packages`,
    );
    expect(index.status(), 'the Packages index').toBe(200);
    const text = (await index.body()).toString('utf8');
    const entry = text
      .split(/\n\n+/)
      .find((paragraph) => paragraph.includes(`Package: ${packageName}\n`));
    expect(entry, 'the package is listed in the index').toBeTruthy();
    const field = (key: string): string =>
      new RegExp(`^${key}: (.*)$`, 'm').exec(entry as string)?.[1] ?? '';
    expect(field('Version')).toBe('1.0');
    const filename = field('Filename');
    expect(filename).toMatch(/^pool\/main\//);

    // the pool path the side panel computes is the one the index names
    const computed = poolPath(
      { package: packageName, relative_path: generated.fileName },
      'main',
      null,
    );
    expect(computed, 'the computed pool path').toBe(filename);

    const file = await client.get(`${url}${filename}`);
    expect(file.status(), 'the package file').toBe(200);
    expect(
      (await file.body()).toString('base64'),
      'the bytes served are the bytes uploaded',
    ).toBe(generated.buffer.toString('base64'));

    test.info().annotations.push({
      type: 'packages-entry',
      description: `Package ${packageName}, Version ${field('Version')}, Filename ${filename}`,
    });

    // without credentials the guard refuses
    const anonymous = await request.newContext();
    try {
      const refused = await anonymous.get(`${url}dists/stable/InRelease`);
      expect([401, 403]).toContain(refused.status());
    } finally {
      await anonymous.dispose();
    }
  } finally {
    await client.dispose();
  }
});
