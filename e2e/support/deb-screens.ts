import {
  type APIRequestContext,
  type Locator,
  type Page,
  expect,
  request,
} from '@playwright/test';
import { getContentDebPackagesListUrl } from '@pulp-ui/sdk/deb/content-packages';
import { getContentDebReleaseComponentsListUrl } from '@pulp-ui/sdk/deb/content-release-components';
import { basicAuthorization } from '../../src/utilities/basic-authorization';
import { account } from './accounts';
import type { TestObjects } from './api';
import { title } from './sign-in';

// What the screens of a deb repository share between specs.

// Chooses a signing service by name in the select that carries the label
// "Signing service" inside the scope (the page, or a dialog), whatever
// fingerprint the option shows after the name.
export async function chooseSigningService(
  scope: Page | Locator,
  name: string,
): Promise<void> {
  const select = scope.getByLabel('Signing service', { exact: true });
  await expect(select).toBeVisible();
  const value = await select
    .locator('option', { hasText: new RegExp(`^${name}( |$)`) })
    .first()
    .getAttribute('value');
  expect(value, `the service ${name} is offered`).toBeTruthy();
  await select.selectOption(value as string);
}

// The Content tab of a deb repository, with its title shown.
export async function openContentTab(
  page: Page,
  repositoryName: string,
): Promise<void> {
  await page.goto(
    `deb/repositories/${encodeURIComponent(repositoryName)}/content`,
  );
  await expect(title(page, repositoryName)).toBeVisible();
}

// Switches a content list (the tab's, or the one in a dialog) to the file
// list, the layout that has check boxes.
export async function showFileList(scope: Page | Locator): Promise<void> {
  await scope.locator('#content-layout-flat').click();
  await expect(scope.locator('#content-layout-flat')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
}

// Ticks the row of a package in the file list of the scope. The check box is
// named after the package, its version and its architecture, so the name
// given must be one no other package's name starts with.
export async function tickPackage(
  scope: Page | Locator,
  packageName: string,
): Promise<void> {
  const box = scope.getByRole('checkbox', {
    name: new RegExp(`^Select ${packageName} `),
  });
  await expect(box).toBeVisible();
  await box.check();
}

// Chooses a repository by name in the "Select a repository" field of a dialog.
export async function chooseRepository(
  dialog: Locator,
  name: string,
): Promise<void> {
  const box = dialog.getByRole('combobox', { name: 'Select a repository' });
  await box.click();
  await box.fill(name);
  await dialog.getByRole('option', { name }).first().click();
}

// A request context that sends the administrator's credentials, built from the
// accounts file when it is made and kept nowhere. It is the client an apt
// client would be: it reads the files of a guarded distribution.
export function servingClient(): Promise<APIRequestContext> {
  const { username, password } = account('admin');
  return request.newContext({
    extraHTTPHeaders: {
      Authorization: basicAuthorization(username, password),
    },
  });
}

// The text of a file a distribution serves, read until the server answers
// 200 (a new publication may take a moment to be served).
export async function servedText(
  client: APIRequestContext,
  address: string,
): Promise<string> {
  await expect
    .poll(async () => (await client.get(address)).status(), {
      message: `${address} with credentials`,
      timeout: 90_000,
    })
    .toBe(200);
  return (await (await client.get(address)).body()).toString('utf8');
}

// The paragraph of a Packages index that describes one package.
export function indexEntry(index: string, packageName: string): string | null {
  return (
    index
      .split(/\n\n+/)
      .find((paragraph) => paragraph.includes(`Package: ${packageName}\n`)) ??
    null
  );
}

// One field of a Packages index paragraph.
export function indexField(entry: string, key: string): string {
  return new RegExp(`^${key}: (.*)$`, 'm').exec(entry)?.[1] ?? '';
}

// The release components, as "release/component", that put a package in a
// repository version. The server records where a package is published only
// through these units, so this is what a structured publication of the
// version publishes the package under.
export async function releaseComponentsOf(
  objects: TestObjects,
  version: string,
  packageHref: string,
): Promise<string[]> {
  const all = await objects.list(getContentDebReleaseComponentsListUrl(), {
    repository_version: version,
    fields: 'pulp_href,distribution,component',
  });
  const holding: string[] = [];
  for (const each of all) {
    const found = await objects.list(getContentDebPackagesListUrl(), {
      release_component: `${each.pulp_href},${version}`,
      pulp_href__in: packageHref,
      fields: 'pulp_href',
    });
    if (found.length > 0) {
      holding.push(
        `${String(each['distribution'])}/${String(each['component'])}`,
      );
    }
  }
  return holding.sort();
}

// The newest version of a repository, as the server reports it.
export async function latestVersion(
  objects: TestObjects,
  repositoryHref: string,
): Promise<string> {
  const repository = await objects.get(repositoryHref);
  return repository['latest_version_href'] as string;
}
