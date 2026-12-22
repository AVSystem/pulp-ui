import { type Locator, type Page, expect } from '@playwright/test';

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
