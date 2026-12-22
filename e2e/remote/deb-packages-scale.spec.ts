import { type Locator, type Page, expect, test } from '@playwright/test';
import { getContentDebPackagesListUrl } from '@pulp-ui/sdk/deb/content-packages';
import { getContentDebReleaseComponentsListUrl } from '@pulp-ui/sdk/deb/content-release-components';
import { getRepositoriesDebAptListUrl } from '@pulp-ui/sdk/deb/repositories-apt';
import { apiContext } from '../support/api';
import { baseUrl } from '../support/env';
import { apiGet } from '../support/sdk-request';
import { title } from '../support/sign-in';

// How fast the package list of a deb repository responds on repositories of
// 1,000 and 10,000 packages (the lab's seeded data, which this spec only
// reads). Time runs from the click on the Content tab, or from the move that
// asks for the file list, with the application already loaded and the list's
// data not in its cache, to the table attribute that says the rows
// (`data-rows-loaded`) or every column that has a read of its own
// (`data-columns-loaded`) is there. Every figure is the median of five runs,
// and no single run may take more than twice its budget. The figures are
// printed, attached to the report and asserted; they are kept in the report
// folder and never committed.

const RUNS = 5;
const LIMIT_FACTOR = 2;

const SMALL = 'zz-synth-debscale-1k';
const LARGE = 'zz-synth-debscale-10k';

// Budgets in milliseconds.
const BUDGET = {
  grouped1k: 3_000,
  grouped10k: 15_000,
  fileRows: 2_000,
  fileColumns: 3_000,
} as const;

// The rows of the default page of a content list.
const PAGE_ROWS = 20;

// The most API requests one load of the file list may make for the list itself:
// the page of packages, one read of the version's release components and one
// packages read for each of them (for the release and component of the rows),
// with one read of slack.
const LIST_REQUESTS = 3;

// The reads the screen makes besides the list's own, each once for the page
// load whatever the number of packages: the architectures of the version, which
// the architecture filter offers as choices, and the check for a task that is
// running on the repository, which every repository screen makes. They are
// counted apart so that a read that grows with the rows cannot hide in them.
const SCREEN_REQUESTS = 2;

const isListRead = (read: string): boolean =>
  /\/content\/deb\/(packages|release_components)\/$/.test(
    read.split('?')[0] ?? '',
  );

// The address of one package, not of a list. The file list must read packages
// in pages and never one by one.
const SINGLE_PACKAGE =
  /\/content\/deb\/packages\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/$/i;

interface Figure {
  name: string;
  runs: number[];
  budget: number;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] as number;
};

const figures: Figure[] = [];

// Prints the figure and keeps it for the report, then asserts the median and
// the slowest run against the budget without ending the test, so every figure
// of a test is taken.
function judge(name: string, runs: number[], budget: number): void {
  figures.push({ name, runs, budget });
  const slowest = Math.max(...runs);
  console.log(
    `SCALE ${name}: median ${Math.round(median(runs))} ms, maximum ${Math.round(slowest)} ms, budget ${budget} ms, runs [${runs
      .map((run) => Math.round(run))
      .join(', ')}]`,
  );
  expect
    .soft(median(runs), `${name}: median of ${RUNS} runs`)
    .toBeLessThanOrEqual(budget);
  expect
    .soft(slowest, `${name}: slowest of ${RUNS} runs`)
    .toBeLessThanOrEqual(budget * LIMIT_FACTOR);
}

test.afterAll(async () => {
  await test.info().attach('scale-figures.json', {
    body: JSON.stringify(figures, null, 2),
    contentType: 'application/json',
  });
});

const elapsed = (since: number) => performance.now() - since;

// The package table of the Content tab, once the rows of the address are
// shown (`rows`) and once every derived column has settled (`columns`).
function packageTable(
  page: Page,
  settled: { rows?: boolean; columns?: boolean } = {},
): Locator {
  const attributes = [
    settled.rows ? '[data-rows-loaded="true"]' : '',
    settled.columns ? '[data-columns-loaded="true"]' : '',
  ].join('');
  return page.locator(`table[aria-label="Packages"]${attributes}`);
}

const base = (name: string) => `deb/repositories/${encodeURIComponent(name)}`;

// A fresh load of the application on the Details tab of the repository, so no
// package list has been read and the repository itself is already known.
async function fresh(page: Page, name: string): Promise<void> {
  await page.goto(base(name));
  await expect(title(page, name)).toBeVisible();
  await page.waitForLoadState('networkidle');
}

// Moves inside the application to an address, as following a link does: the
// page is not loaded again, so what the application has read stays in its
// cache. The address is below the UI root of the run, which the page must be
// under; a page anywhere else is a mistake of the test and fails here, not as
// a missing table later.
async function moveTo(page: Page, address: string): Promise<void> {
  const root = new URL(baseUrl()).pathname;
  const here = new URL(page.url()).pathname;
  if (!here.startsWith(root)) {
    throw new Error(`the page is at ${here}, not under the UI root ${root}`);
  }

  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  }, `${root}${address}`);
}

const contentLink = (page: Page) =>
  page
    .locator('#main-content')
    .getByRole('link', { name: 'Content', exact: true });

// Times how long the package table takes to show its rows and then to settle
// every column that reads for itself, from the moment `trigger` is called. Both
// waits are started before the trigger and both are always handled: a trigger
// that fails must not leave a wait behind that rejects unhandled later, when
// its timeout runs out, and is reported as a second, misleading failure.
async function timeLoad(
  page: Page,
  trigger: () => Promise<unknown>,
): Promise<{ rows: number; columns: number }> {
  const start = performance.now();
  const timeUntil = (settled: { rows?: boolean; columns?: boolean }) =>
    packageTable(page, settled)
      .waitFor({ timeout: 120_000 })
      .then(() => elapsed(start));
  const waits = Promise.allSettled([
    timeUntil({ rows: true }),
    timeUntil({ rows: true, columns: true }),
  ]);

  await trigger();
  const [rows, columns] = await waits;
  if (rows.status === 'rejected') {
    throw rows.reason;
  }
  if (columns.status === 'rejected') {
    throw columns.reason;
  }
  return { rows: rows.value, columns: columns.value };
}

const requestsOf = (page: Page) => {
  const seen: string[] = [];
  const listener = (request: { url: () => string }) => {
    const { pathname, search } = new URL(request.url());
    if (pathname.startsWith('/pulp/api/')) {
      seen.push(`${pathname}${search}`);
    }
  };
  page.on('request', listener);
  return {
    seen,
    stop: () => page.off('request', listener),
  };
};

const settle = (page: Page) => page.waitForTimeout(500);

interface Version {
  href: string;
  components: number;
  packages: number;
}

// The newest version of a repository, how many release components it holds
// and how many packages, from the server, taken before the clock runs.
async function newestVersion(name: string): Promise<Version> {
  const api = await apiContext();
  try {
    const repositories = await apiGet<{
      results: { latest_version_href: string }[];
    }>(api, getRepositoriesDebAptListUrl(), {
      name,
      fields: 'latest_version_href',
    });
    const href = repositories.results[0]?.latest_version_href;
    expect(href, `the lab holds ${name}`).toBeTruthy();
    const components = await apiGet<{ count: number }>(
      api,
      getContentDebReleaseComponentsListUrl(),
      { repository_version: href as string, limit: '1', fields: 'pulp_href' },
    );
    const packages = await apiGet<{ count: number }>(
      api,
      getContentDebPackagesListUrl(),
      { repository_version: href as string, limit: '1', fields: 'pulp_href' },
    );
    return {
      href: href as string,
      components: components.count,
      packages: packages.count,
    };
  } finally {
    await api.dispose();
  }
}

// A grouped load: the click on the Content tab to the groups on screen.
async function groupedRuns(page: Page, name: string): Promise<number[]> {
  const rows: number[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    await fresh(page, name);
    const link = contentLink(page);
    const timed = await timeLoad(page, () => link.click());
    rows.push(timed.rows);
    await settle(page);

    // the layout is the grouped one, not the file list that stands in for it
    // above the bound
    await expect(page.locator('#content-layout-grouped')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByText(/Too many packages to group/)).toHaveCount(0);
    expect(
      await packageTable(page).locator('tbody').count(),
      'groups shown',
    ).toBeGreaterThan(0);
  }
  return rows;
}

test.describe('@scale the deb package list at 1000 and 10000 packages', () => {
  test.setTimeout(900_000);

  test('@scale P1 the grouped layout of 1000 packages shows its groups', async ({
    page,
  }) => {
    const version = await newestVersion(SMALL);
    expect(version.packages, 'packages in the newest version').toBe(1_000);
    judge(
      'P1 grouped layout, 1000 packages: groups shown',
      await groupedRuns(page, SMALL),
      BUDGET.grouped1k,
    );
  });

  test('@scale P2 the grouped layout of 10000 packages shows its groups', async ({
    page,
  }) => {
    const version = await newestVersion(LARGE);
    expect(version.packages, 'packages in the newest version').toBe(10_000);
    judge(
      'P2 grouped layout, 10000 packages: groups shown',
      await groupedRuns(page, LARGE),
      BUDGET.grouped10k,
    );
  });

  test('@scale P3 and P4 the default page of the file list shows its rows, settles its columns and reads within the request budget', async ({
    page,
  }) => {
    for (const name of [SMALL, LARGE]) {
      const version = await newestVersion(name);
      const rows: number[] = [];
      const columns: number[] = [];
      const counts: { total: number; list: number }[] = [];
      let listing: string[] = [];

      for (let run = 0; run < RUNS; run += 1) {
        await fresh(page, name);
        const requests = requestsOf(page);

        const timed = await timeLoad(page, () =>
          moveTo(page, `${base(name)}/content?view=flat`),
        );
        rows.push(timed.rows);
        columns.push(timed.columns);
        await settle(page);
        requests.stop();

        expect(
          await packageTable(page).locator('tbody tr').count(),
          'rows of the page',
        ).toBe(PAGE_ROWS);
        expect(
          requests.seen.filter((read) =>
            SINGLE_PACKAGE.test(read.split('?')[0] ?? ''),
          ),
          `${name}: requests to one package's address`,
        ).toEqual([]);
        counts.push({
          total: requests.seen.length,
          list: requests.seen.filter(isListRead).length,
        });
        listing = requests.seen;
      }

      judge(`P3 file list rows shown (${name})`, rows, BUDGET.fileRows);
      judge(
        `P3 file list columns settled (${name})`,
        columns,
        BUDGET.fileColumns,
      );
      const listBudget = LIST_REQUESTS + version.components;
      const totalBudget = listBudget + SCREEN_REQUESTS;
      const totals = counts.map((each) => each.total);
      const lists = counts.map((each) => each.list);
      console.log(
        `SCALE P4 requests of one file list page load (${name}, ${version.components} release components, ${version.packages} packages): ${totals.join(', ')} in all, ${lists.join(', ')} of them the list's own; budget ${listBudget} for the list's own and ${totalBudget} in all`,
      );
      console.log(
        `SCALE P4 requests of the last run (${name}):\n${listing
          .map((read) => `  ${read.split('?')[0]}`)
          .join('\n')}`,
      );
      expect
        .soft(
          Math.max(...lists),
          `P4 the list's own requests of a file list page load (${name})`,
        )
        .toBeLessThanOrEqual(listBudget);
      expect
        .soft(
          Math.max(...totals),
          `P4 all requests of a file list page load (${name})`,
        )
        .toBeLessThanOrEqual(totalBudget);
    }
  });
});
