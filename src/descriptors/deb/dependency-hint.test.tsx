import { screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listOf, projectedBy, readOf } from 'src/test-utils/pulp';
import { renderWithProviders } from 'src/test-utils/render';
import { server } from 'src/test-utils/server';
import { DependencyHint } from './dependency-hint';

// The dependency hint of the copy dialog: the names the selected packages
// depend on that the source version holds and the selection leaves out.

const PACKAGES = '/pulp/api/v3/content/deb/packages/';
const VERSION =
  '/pulp/api/v3/repositories/deb/apt/00000000-0000-4000-8000-0000000000aa/versions/1/';
const hrefOf = (n: number) =>
  `${PACKAGES}00000000-0000-4000-8000-${String(n).padStart(12, '0')}/`;

interface Row {
  pulp_href: string;
  package: string;
  version: string;
  architecture: string;
  depends?: string;
  pre_depends?: string;
}

const row = (n: number, name: string, overrides: Partial<Row> = {}): Row => ({
  pulp_href: hrefOf(n),
  package: name,
  version: '1.0',
  architecture: 'all',
  ...overrides,
});

const unit = (each: Row) => ({
  href: each.pulp_href,
  row: {
    pulp_href: each.pulp_href,
    package: each.package,
    version: each.version,
    architecture: each.architecture,
  } as Record<string, unknown>,
});

// The server: every package can be read by its address, and the packages of
// the source version are listed by name. The names every list request carried
// are recorded.
function serveLab(all: Row[], inVersion: Row[]) {
  const list = listOf(PACKAGES, inVersion, {
    pageSize: 1000,
    matching: (each, query) => {
      const names = query.getAll('package__in').flatMap((v) => v.split(','));
      return (
        query.get('repository_version') === VERSION &&
        names.includes(each.package)
      );
    },
    projected: projectedBy,
  });
  server.use(list.handler, readOf(PACKAGES, all).handler);

  return {
    // The names every list request carried, request by request.
    asked: () =>
      list.queries.map((query) =>
        query.getAll('package__in').flatMap((value) => value.split(',')),
      ),
  };
}

afterEach(() => {
  server.events.removeAllListeners();
});

describe(
  'Integration: the dependency hint of the copy dialog',
  { tags: ['integration'] },
  () => {
    it('lists a dependency the version holds and the selection leaves out, and adds it to the copy when ticked', async () => {
      const wanted = row(1, 'p1', { depends: 'zz-dep (>= 1.0), gone-dep' });
      const dep = row(2, 'zz-dep');
      serveLab([wanted, dep], [wanted, dep]);
      const onAdd = vi.fn();
      const { user } = renderWithProviders(
        <DependencyHint
          sourceVersion={VERSION}
          selected={[unit(wanted)]}
          onAdd={onAdd}
        />,
        { signedIn: true },
      );

      expect(await screen.findByText('zz-dep 1.0 (all)')).toBeVisible();
      expect(
        await screen.findByText(/1 name is not in this version/),
      ).toBeVisible();
      await user.click(
        screen.getByRole('checkbox', { name: 'Copy it too: zz-dep 1.0 (all)' }),
      );

      expect(onAdd).toHaveBeenCalledTimes(1);
      expect(onAdd.mock.calls[0]?.[0]).toMatchObject({
        href: dep.pulp_href,
        row: { package: 'zz-dep', version: '1.0', architecture: 'all' },
      });
    });

    it('does not list a name that is already selected', async () => {
      const first = row(1, 'p1', { pre_depends: 'p2' });
      const second = row(2, 'p2');
      serveLab([first, second], [first, second]);
      renderWithProviders(
        <DependencyHint
          sourceVersion={VERSION}
          selected={[unit(first), unit(second)]}
          onAdd={vi.fn()}
        />,
        { signedIn: true },
      );

      await waitFor(() =>
        expect(screen.queryByText(/not available/)).toBeNull(),
      );
      expect(screen.queryByRole('checkbox')).toBeNull();
    });

    it('checks at most 200 names and says how many it left out', async () => {
      const names = Array.from(
        { length: 250 },
        (_each, n) => `dep-${String(n).padStart(3, '0')}`,
      );
      const wanted = row(1, 'p1', { depends: names.join(', ') });
      const lab = serveLab([wanted], []);
      renderWithProviders(
        <DependencyHint
          sourceVersion={VERSION}
          selected={[unit(wanted)]}
          onAdd={vi.fn()}
        />,
        { signedIn: true },
      );

      expect(
        await screen.findByText(/50 names were not checked/),
      ).toBeVisible();
      const checked = lab.asked().flat();
      expect(checked).toHaveLength(200);
      expect(new Set(checked).size).toBe(200);
    });

    it('says the hint is not available when a read fails, and offers nothing to tick', async () => {
      const wanted = row(1, 'p1', { depends: 'zz-dep' });
      server.use(
        http.get(`*${hrefOf(1)}`, () =>
          HttpResponse.json({ detail: 'boom' }, { status: 500 }),
        ),
      );
      renderWithProviders(
        <DependencyHint
          sourceVersion={VERSION}
          selected={[unit(wanted)]}
          onAdd={vi.fn()}
        />,
        { signedIn: true },
      );

      const note = await screen.findByText(
        /The dependency hint is not available/,
      );
      expect(note).toBeVisible();
      expect(
        within(note.parentElement as HTMLElement).queryByRole('checkbox'),
      ).toBeNull();
    });
  },
);
