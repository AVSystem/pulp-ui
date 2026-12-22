import { msg } from '@lingui/core/macro';
import { screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type {
  ContentEntity,
  ContentListParams,
} from 'src/entities/plugin/content';
import { renderWithProviders } from 'src/test-utils/render';
import type { ContentGroupBy } from '../descriptor';
import { ContentList, type ContentListConfig } from './content-tab';

// A content list whose type declares a grouping: the rows of the filtered list
// are read in bounded pages, grouped in the browser, shown one row per group
// and expanded to the group's own rows.

interface Thing {
  pulp_href: string;
  name: string;
  version: string;
  note?: string;
}

const hrefOf = (n: number) => `/pulp/api/v3/content/x/y/${n}/`;

const thing = (n: number, name: string, version = `${n}`): Thing => ({
  pulp_href: hrefOf(n),
  name,
  version,
  note: `note ${n}`,
});

// An entity over a set of rows that answers the way a paged server does and
// records every request it was given. `fail` makes a read throw.
function pagedEntity(
  rows: Thing[],
  {
    fail,
    count,
  }: {
    fail?: (params: ContentListParams) => boolean;
    count?: (params: ContentListParams) => number;
  } = {},
) {
  const asked: ContentListParams[] = [];
  const entity: ContentEntity<Thing> = {
    app: 'x',
    object: 'y',
    list: async (params) => {
      asked.push(params);
      if (fail?.(params)) {
        throw new Error('The server refused the read.');
      }
      const size = params.page_size ?? 20;
      const page = params.page ?? 1;
      const name = (params as Record<string, unknown>).name;
      const selected =
        typeof name === 'string'
          ? rows.filter((row) => row.name === name)
          : rows;
      const slice = selected.slice((page - 1) * size, page * size);
      const more = page * size < selected.length;

      return {
        count: count ? count(params) : selected.length,
        next: more ? 'next' : null,
        previous: page > 1 ? 'previous' : null,
        results: slice,
      };
    },
    urlOf: () => '/stub',
  };

  return { entity, asked };
}

const groupBy: ContentGroupBy<Thing> = {
  fields: ['name', 'version'],
  key: ({ name }) => name,
  columns: [
    { id: 'name', label: msg`Name` },
    { id: 'newest', label: msg`Newest` },
    { id: 'files', label: msg`Files` },
  ],
  summary: (rows) => ({
    name: rows[0]?.name,
    newest: [...rows].sort((a, b) => b.version.localeCompare(a.version))[0]
      ?.version,
    files: String(rows.length),
  }),
  filterOf: (key) => ({ name: key }),
};

function config(
  entity: ContentEntity<Thing>,
  extra: Partial<ContentListConfig<Thing>> = {},
): ContentListConfig<Thing> {
  return {
    entity,
    fields: ['pulp_href', 'name', 'version', 'note'],
    columns: [
      { id: 'name', label: msg`Name`, render: ({ name }) => name },
      { id: 'version', label: msg`Version`, render: ({ version }) => version },
      { id: 'note', label: msg`Note`, render: ({ note }) => note },
    ],
    filters: [{ param: 'name', label: msg`Name` }],
    title: msg`Things`,
    errorTitle: msg`Things could not be displayed.`,
    emptyTitle: msg`No things`,
    emptyDescription: msg`There are none.`,
    defaultPageSize: 20,
    defaultSort: 'name',
    groupBy,
    ...extra,
  };
}

function renderList(
  listConfig: ContentListConfig<Thing>,
  { search = '' }: { search?: string } = {},
) {
  const Host = () => {
    const [address, setAddress] = useState(search);

    return (
      <>
        <p data-testid='address'>{address}</p>
        <ContentList
          config={listConfig}
          version='/v/1/'
          address={{ search: address, onChange: setAddress }}
        />
      </>
    );
  };

  return renderWithProviders(<Host />, { signedIn: true });
}

const MANY: Thing[] = [
  thing(1, 'zeta', '1'),
  thing(2, 'alpha', '1'),
  thing(3, 'alpha', '3'),
  thing(4, 'alpha', '2'),
  thing(5, 'mid', '9'),
];

function bulk(count: number): Thing[] {
  return Array.from({ length: count }, (_unused, n) =>
    thing(n + 1, `p${String(n % 50).padStart(3, '0')}`),
  );
}

describe(
  'Integration: a content list grouped by its type',
  { tags: ['integration'] },
  () => {
    it('shows one row per group sorted by the key, with what the group summarizes', async () => {
      const { entity } = pagedEntity(MANY);
      renderList(config(entity));

      const grid = await screen.findByRole('grid', { name: 'Things' });
      const rows = within(grid).getAllByRole('row');

      // the header, then one row per name
      expect(rows).toHaveLength(4);
      expect(within(rows[1] as HTMLElement).getByText('alpha')).toBeVisible();
      expect(within(rows[1] as HTMLElement).getByText('3')).toBeVisible();
      expect(within(rows[2] as HTMLElement).getByText('mid')).toBeVisible();
      expect(within(rows[3] as HTMLElement).getByText('zeta')).toBeVisible();
      expect(
        within(grid).getByRole('columnheader', { name: 'Newest' }),
      ).toBeVisible();
      expect(grid).toHaveAttribute('data-rows-loaded', 'true');
    });

    it('reads pages of 1,000 rows with only the fields the grouping reads', async () => {
      const { entity, asked } = pagedEntity(MANY);
      renderList(config(entity));
      await screen.findByRole('grid', { name: 'Things' });

      expect(asked).toHaveLength(1);
      expect(asked[0]?.page_size).toBe(1000);
      expect(asked[0]?.page).toBe(1);
      expect(asked[0]?.fields).toEqual(['pulp_href', 'name', 'version']);
      expect(asked[0]?.repository_version).toBe('/v/1/');
    });

    it('reads the next page only while there is one', async () => {
      const { entity, asked } = pagedEntity(bulk(2500));
      renderList(config(entity));
      await screen.findByRole('grid', { name: 'Things' });

      expect(asked.map(({ page }) => page)).toEqual([1, 2, 3]);
      expect(asked.every(({ page_size }) => page_size === 1000)).toBe(true);
    });

    it('reads at most ten pages, the 10,000 rows of the bound', async () => {
      const { entity, asked } = pagedEntity(bulk(10_000));
      renderList(config(entity));
      await screen.findByRole('grid', { name: 'Things' });

      expect(asked).toHaveLength(10);
      expect(Math.max(...asked.map(({ page }) => page ?? 0))).toBe(10);
    });

    it('pages the groups in the browser without another read', async () => {
      const { entity, asked } = pagedEntity(bulk(60));
      renderList(config(entity, { defaultPageSize: 20 }));

      const grid = await screen.findByRole('grid', { name: 'Things' });
      // 50 names: 20 on the first page
      expect(within(grid).getAllByRole('row')).toHaveLength(21);
      expect(within(grid).getByText('p000')).toBeVisible();
      expect(within(grid).queryByText('p020')).toBeNull();
      expect(asked).toHaveLength(1);
    });

    it('expands a group to its own rows with the columns of the file list', async () => {
      const { entity, asked } = pagedEntity(MANY);
      const { user } = renderList(config(entity));

      const grid = await screen.findByRole('grid', { name: 'Things' });
      const alpha = within(grid)
        .getAllByRole('row')
        .find((each) => within(each).queryByText('alpha')) as HTMLElement;
      await user.click(within(alpha).getByRole('button'));

      expect(await screen.findByText('note 3')).toBeVisible();
      expect(screen.getByText('note 2')).toBeVisible();
      expect(screen.getByText('note 2')).toBeVisible();
      expect(screen.queryByText('note 1')).toBeNull();
      expect(screen.queryByText('note 5')).toBeNull();

      // the rows come from a read cut to the group and carrying every field
      const read = asked.find(
        (params) => (params as Record<string, unknown>).name === 'alpha',
      );
      expect(read?.fields).toEqual(['pulp_href', 'name', 'version', 'note']);
      expect(read?.repository_version).toBe('/v/1/');
    });

    it('expands a group of one file to that one row', async () => {
      const { entity } = pagedEntity(MANY);
      const { user } = renderList(config(entity));

      const grid = await screen.findByRole('grid', { name: 'Things' });
      const zeta = within(grid)
        .getAllByRole('row')
        .find((each) => within(each).queryByText('zeta')) as HTMLElement;
      await user.click(within(zeta).getByRole('button'));

      expect(await screen.findByText('note 1')).toBeVisible();
      expect(screen.queryByText('note 2')).toBeNull();
    });

    it('shows the empty state of the list when nothing is there, after one read', async () => {
      const { entity, asked } = pagedEntity([]);
      renderList(config(entity));

      expect(await screen.findByText('No things')).toBeVisible();
      expect(screen.queryByRole('grid')).toBeNull();
      expect(asked).toHaveLength(1);
    });

    it('shows the error with Retry when a later page cannot be read, never a part of the groups', async () => {
      let broken = true;
      const { entity } = pagedEntity(bulk(2500), {
        fail: ({ page }) => broken && page === 2,
      });
      const { user } = renderList(config(entity));

      expect(
        await screen.findByText('Things could not be displayed.'),
      ).toBeVisible();
      expect(screen.queryByRole('grid')).toBeNull();

      broken = false;
      await user.click(screen.getByRole('button', { name: 'Retry' }));

      expect(await screen.findByRole('grid', { name: 'Things' })).toBeVisible();
    });

    it('shows the file list when the address asks for it, and reads no group', async () => {
      const { entity, asked } = pagedEntity(MANY);
      renderList(config(entity), { search: '?view=flat' });

      const grid = await screen.findByRole('grid', { name: 'Things' });
      expect(within(grid).getByText('note 1')).toBeVisible();
      await waitFor(() => expect(asked.length).toBeGreaterThan(0));
      expect(asked.every(({ page_size }) => page_size === 20)).toBe(true);
    });
  },
);
