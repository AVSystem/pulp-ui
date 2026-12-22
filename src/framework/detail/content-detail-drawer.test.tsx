import { msg } from '@lingui/core/macro';
import { screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { ContentEntity } from 'src/entities/plugin/content';
import { renderWithProviders } from 'src/test-utils/render';
import type { ContentDetailProps, ContentGroupBy } from '../descriptor';
import { ContentList, type ContentListConfig } from './content-tab';

// A content list whose type declares a detail view: the name of a unit opens a
// side panel, the open unit is the `unit` parameter of the list's address, and
// a type without a detail view keeps rows that cannot be opened.

interface Thing {
  pulp_href: string;
  name: string;
  version: string;
}

const hrefOf = (n: number) => `/pulp/api/v3/content/x/y/${n}/`;

const thing = (n: number, name: string, version = `${n}`): Thing => ({
  pulp_href: hrefOf(n),
  name,
  version,
});

const ROWS = [thing(1, 'alpha'), thing(2, 'beta'), thing(3, 'gamma')];

function entityOf(rows: Thing[]): ContentEntity<Thing> {
  return {
    app: 'x',
    object: 'y',
    list: async (params) => {
      const name = (params as Record<string, unknown>).name;
      const selected =
        typeof name === 'string'
          ? rows.filter((row) => row.name === name)
          : rows;
      const size = params.page_size ?? 20;
      const page = params.page ?? 1;

      return {
        count: selected.length,
        next: null,
        previous: null,
        results: selected.slice((page - 1) * size, page * size),
      };
    },
    urlOf: () => '/stub',
  };
}

const Detail = ({ href, version, section, close }: ContentDetailProps) => (
  <div>
    <p>{`Unit ${href}`}</p>
    <p>{`In ${version ?? 'nothing'} (${section ?? 'no section'})`}</p>
    <button type='button' onClick={close}>
      Close panel
    </button>
  </div>
);

const groupBy: ContentGroupBy<Thing> = {
  fields: ['name', 'version'],
  key: ({ name }) => name,
  columns: [
    { id: 'name', label: msg`Name` },
    { id: 'files', label: msg`Files` },
  ],
  summary: (rows) => ({ name: rows[0]?.name, files: String(rows.length) }),
  filterOf: (key) => ({ name: key }),
};

function config(
  extra: Partial<ContentListConfig<Thing>> = {},
): ContentListConfig<Thing> {
  return {
    entity: entityOf(ROWS),
    fields: ['pulp_href', 'name', 'version'],
    columns: [
      { id: 'name', label: msg`Name`, render: ({ name }) => name },
      { id: 'version', label: msg`Version`, render: ({ version }) => version },
    ],
    filters: [{ param: 'name', label: msg`Name` }],
    title: msg`Things`,
    errorTitle: msg`Things could not be displayed.`,
    emptyTitle: msg`No things`,
    emptyDescription: msg`There are none.`,
    defaultPageSize: 20,
    defaultSort: 'name',
    ...extra,
  };
}

function renderList(
  listConfig: ContentListConfig<Thing>,
  search: string,
  version: string | undefined = '/v/1/',
) {
  const Host = () => {
    const [address, setAddress] = useState(search);

    return (
      <>
        <p data-testid='address'>{address}</p>
        <ContentList
          config={listConfig}
          version={version}
          address={{ search: address, onChange: setAddress }}
        />
      </>
    );
  };

  return renderWithProviders(<Host />, { signedIn: true });
}

const address = () => screen.getByTestId('address').textContent ?? '';
const unitOf = () => new URLSearchParams(address()).get('unit');

describe(
  'Integration: the side panel of a content list',
  { tags: ['integration'] },
  () => {
    it('opens the panel of a unit from its name and holds the unit in the address, next to the layout', async () => {
      const { user } = renderList(config({ detail: Detail }), '?view=flat');

      const grid = await screen.findByRole('grid', { name: 'Things' });
      await user.click(within(grid).getByRole('button', { name: 'beta' }));

      expect(await screen.findByText(`Unit ${hrefOf(2)}`)).toBeVisible();
      expect(unitOf()).toBe(hrefOf(2));
      expect(address()).toContain('view=flat');
      // the panel knows the version the list is cut to and the part of it
      expect(screen.getByText('In /v/1/ (present)')).toBeVisible();
      expect(
        within(grid).getByRole('button', { name: 'beta' }),
      ).toHaveAttribute('aria-expanded', 'true');
      expect(
        within(grid).getByRole('button', { name: 'alpha' }),
      ).toHaveAttribute('aria-expanded', 'false');
    });

    it('reopens the panel of the unit the address names', async () => {
      renderList(
        config({ detail: Detail }),
        `?view=flat&unit=${encodeURIComponent(hrefOf(3))}`,
      );

      expect(await screen.findByText(`Unit ${hrefOf(3)}`)).toBeVisible();
    });

    it('removes the parameter on Close and returns the focus to the row of the unit', async () => {
      const { user } = renderList(config({ detail: Detail }), '?view=flat');

      const grid = await screen.findByRole('grid', { name: 'Things' });
      await user.click(within(grid).getByRole('button', { name: 'gamma' }));
      await user.click(
        await screen.findByRole('button', { name: 'Close panel' }),
      );

      await waitFor(() => expect(unitOf()).toBeNull());
      expect(address()).toBe('?view=flat');
      await waitFor(() =>
        expect(
          within(grid).getByRole('button', { name: 'gamma' }),
        ).toHaveFocus(),
      );
      expect(screen.queryByText(`Unit ${hrefOf(3)}`)).toBeNull();
    });

    it('returns the focus to the row also when the panel was opened by the address', async () => {
      const { user } = renderList(
        config({ detail: Detail }),
        `?view=flat&unit=${encodeURIComponent(hrefOf(1))}`,
      );

      await user.click(
        await screen.findByRole('button', { name: 'Close panel' }),
      );

      const grid = screen.getByRole('grid', { name: 'Things' });
      await waitFor(() =>
        expect(
          within(grid).getByRole('button', { name: 'alpha' }),
        ).toHaveFocus(),
      );
    });

    it('keeps the open unit when a filter is set', async () => {
      const { user } = renderList(
        config({ detail: Detail }),
        `?view=flat&unit=${encodeURIComponent(hrefOf(2))}`,
      );

      await screen.findByText(`Unit ${hrefOf(2)}`);
      await user.type(screen.getByRole('textbox', { name: 'name' }), 'beta');
      await user.keyboard('{Enter}');

      await waitFor(() => expect(address()).toContain('name=beta'));
      expect(unitOf()).toBe(hrefOf(2));
      expect(screen.getByText(`Unit ${hrefOf(2)}`)).toBeVisible();
    });

    it('opens a unit from the expanded files of a group, and not from the group row', async () => {
      const grouped = config({
        detail: Detail,
        groupBy,
        entity: entityOf([thing(1, 'alpha', '1'), thing(2, 'alpha', '2')]),
      });
      const { user } = renderList(grouped, '');

      const groups = await screen.findByRole('grid', { name: 'Things' });
      // the group row is text
      expect(
        within(groups).queryAllByRole('button', { name: 'alpha' }),
      ).toHaveLength(0);
      const expand = within(groups)
        .getAllByRole('row')
        .find((each) => within(each).queryByText('alpha')) as HTMLElement;
      await user.click(within(expand).getByRole('button'));
      const files = await screen.findByRole('grid', { name: 'Files of alpha' });
      await user.click(
        within(files).getAllByRole('button', {
          name: 'alpha',
        })[1] as HTMLElement,
      );

      expect(await screen.findByText(`Unit ${hrefOf(2)}`)).toBeVisible();
      expect(unitOf()).toBe(hrefOf(2));
    });

    it('leaves the rows of a type without a detail view as text, and ignores a unit in the address', async () => {
      renderList(config(), `?view=flat&unit=${encodeURIComponent(hrefOf(2))}`);

      const grid = await screen.findByRole('grid', { name: 'Things' });
      await within(grid).findByText('beta');

      expect(within(grid).queryAllByRole('button')).toHaveLength(0);
      expect(screen.queryByText(`Unit ${hrefOf(2)}`)).toBeNull();
    });

    it('tells the panel of a list that is not cut to a version that it has none', async () => {
      const Plain = ({ version }: ContentDetailProps) => (
        <p>{`Version ${version ?? 'none'}`}</p>
      );
      const Host = () => {
        const [search, setSearch] = useState(
          `?view=flat&unit=${encodeURIComponent(hrefOf(1))}`,
        );

        return (
          <ContentList
            config={config({ detail: Plain })}
            version={undefined}
            unscoped
            address={{ search, onChange: setSearch }}
          />
        );
      };
      renderWithProviders(<Host />, { signedIn: true });

      expect(await screen.findByText('Version none')).toBeVisible();
    });
  },
);
