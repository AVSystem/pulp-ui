import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';

// What a screen must not do while it loads and settles, judged the way the
// screen crawler (e2e/crawl) judges it: no uncaught error, no console error, no
// failed request to the application's own origin, no API request sent twice
// with the same method and address, and no accessibility rule violation of the
// WCAG 2.0 and 2.1 level A and AA rules. A request the page cancels itself is
// not a failure; an answer of the server that the check is told to expect is
// not one either.

export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const API = '/pulp/api/';
const SETTLE_MS = 15_000;

export interface PageFindings {
  pageErrors: string[];
  consoleErrors: string[];
  failedRequests: string[];
  repeatedRequests: string[];
  axeViolations: { id: string; impact: string; targets: string[] }[];
}

export const NO_FINDINGS: PageFindings = {
  pageErrors: [],
  consoleErrors: [],
  failedRequests: [],
  repeatedRequests: [],
  axeViolations: [],
};

// The requests that were sent more than once, as "METHOD address xN".
export function repeatedRequests(counts: Map<string, number>): string[] {
  return [...counts]
    .filter(([, count]) => count > 1)
    .map(([key, count]) => `${key} x${count}`);
}

// Whether the browser cancelled the request on its own, for example when the
// page navigates away; that is not a fault of the server.
export function isCancelled(failure: string | undefined): boolean {
  return failure === 'net::ERR_ABORTED';
}

// Listens to a page from the moment it is created; call it before the first
// navigation. `findings` waits for the screen to settle and then scans it.
export function watchPage(page: Page, origin: string) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  const seen = new Map<string, number>();

  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname.includes(API)) {
      const key = `${request.method()} ${url.pathname}${url.search}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  });
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin === origin && response.status() >= 400) {
      failedRequests.push(
        `${response.request().method()} ${url.pathname}${url.search} answered ${response.status()}`,
      );
    }
  });
  page.on('requestfailed', (request) => {
    const url = new URL(request.url());
    const failure = request.failure()?.errorText;
    if (url.origin === origin && !isCancelled(failure)) {
      failedRequests.push(
        `${request.method()} ${url.pathname}${url.search} failed: ${failure ?? 'failed'}`,
      );
    }
  });

  return {
    async findings(): Promise<PageFindings> {
      await page.waitForLoadState('networkidle', { timeout: SETTLE_MS });
      await expect(page.getByRole('progressbar')).toHaveCount(0, {
        timeout: SETTLE_MS,
      });
      const { violations } = await new AxeBuilder({ page })
        .withTags(AXE_TAGS)
        .analyze();
      return {
        pageErrors,
        consoleErrors,
        failedRequests,
        repeatedRequests: repeatedRequests(seen),
        axeViolations: violations.map((violation) => ({
          id: violation.id,
          impact: violation.impact ?? 'unknown',
          targets: violation.nodes
            .slice(0, 5)
            .map((node) => node.target.join(' ')),
        })),
      };
    },
  };
}
