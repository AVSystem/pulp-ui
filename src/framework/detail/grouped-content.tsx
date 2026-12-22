import { i18n } from '@lingui/core';
import { t } from '@lingui/core/macro';
import { Content } from '@patternfly/react-core';
import {
  ExpandableRowContent,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
} from '@patternfly/react-table';
import { useMemo, useState } from 'react';
import { ListErrorState, Spinner, Table } from 'src/components';
import type {
  ContentEntity,
  ContentListParams,
} from 'src/entities/plugin/content';
import { useEntityList } from 'src/entities/plugin/queries';
import { useSessionQuery } from 'src/query/use-session-query';
import { requestErrorDescription } from 'src/utilities/request-error';
import type { ContentGroupBy } from '../descriptor';
import { UnitName } from './content-detail-drawer';
import type {
  ContentColumn,
  UseRowExtras,
  VersionSection,
} from './content-tab';

// A list shown grouped reads every unit of the filtered list, which a large
// repository has by the tens of thousands: the read is pages of this many
// units, at most this many pages, and a list with more units than the product
// of the two is not grouped at all.
export const GROUP_PAGE_SIZE = 1000;
export const GROUP_MAX_PAGES = 10;
export const GROUP_BOUND = GROUP_PAGE_SIZE * GROUP_MAX_PAGES;

// What the units of a filtered list are kept for in the browser, and the
// time an answer is taken as current.
const GROUPED_STALE_MS = 30_000;

// The units of a list read for grouping. A list over the bound has the count
// and no units.
export interface GroupedRows<Row> {
  count: number;
  rows: Row[];
  tooMany: boolean;
}

// One group of units: what `key` says and the units read for it.
export interface ContentGroup<Row> {
  key: string;
  rows: readonly Row[];
}

// What a list is asked for apart from the page it shows: the parameters that
// decide which units the list holds.
export function withoutPaging(params: ContentListParams): ContentListParams {
  return Object.fromEntries(
    Object.entries(params).filter(
      ([name]) => !['page', 'page_size', 'sort', 'fields'].includes(name),
    ),
  ) as ContentListParams;
}

// Reads the units of the list `scope` describes, page by page: the first page
// says how many there are, and above the bound nothing more is read. A page
// that cannot be read fails the whole read, so a part of the units is never
// taken for all of them. A list that grew past the bound while it was read is
// treated like one that was above it.
export async function readGroupedRows<Row extends { pulp_href: string }>(
  entity: ContentEntity<Row>,
  scope: ContentListParams,
  fields: readonly string[],
  signal?: AbortSignal,
): Promise<GroupedRows<Row>> {
  const read = (page: number) =>
    entity.list(
      {
        ...scope,
        page,
        page_size: GROUP_PAGE_SIZE,
        fields: [...fields],
      } as ContentListParams,
      { signal },
    );

  const first = await read(1);
  if (first.count > GROUP_BOUND) {
    return { count: first.count, rows: [], tooMany: true };
  }

  const rows = [...first.results];
  let last = first;
  for (let page = 2; last.next && page <= GROUP_MAX_PAGES; page += 1) {
    last = await read(page);
    rows.push(...last.results);
  }

  return last.next
    ? { count: first.count, rows: [], tooMany: true }
    : { count: first.count, rows, tooMany: false };
}

// The units of a grouped list, read with the fields the grouping needs and
// kept for a short while. The parameters of the page are not part of the
// read, so paging the groups reads nothing.
export function useGroupedRows<Row extends { pulp_href: string }>(
  entity: ContentEntity<Row>,
  groupBy: ContentGroupBy<Row> | undefined,
  scope: ContentListParams,
  enabled: boolean,
) {
  return useSessionQuery({
    queryKey: ['pulp', entity.app, entity.object, 'grouped', scope] as const,
    queryFn: ({ signal }) =>
      readGroupedRows(
        entity,
        scope,
        ['pulp_href', ...(groupBy?.fields ?? [])],
        signal,
      ),
    enabled: enabled && groupBy !== undefined,
    staleTime: GROUPED_STALE_MS,
  });
}

// The groups of some units, ordered by their key.
export function groupRows<Row extends { pulp_href: string }>(
  groupBy: ContentGroupBy<Row>,
  rows: readonly Row[],
): ContentGroup<Row>[] {
  const byKey = new Map<string, Row[]>();

  for (const row of rows) {
    const key = groupBy.key(row);
    const group = byKey.get(key);
    if (group) {
      group.push(row);
    } else {
      byKey.set(key, [row]);
    }
  }

  return Array.from(byKey, ([key, members]) => ({ key, rows: members })).sort(
    (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
}

const NO_ROWS: readonly unknown[] = [];

interface Shared<Row extends { pulp_href: string }> {
  groupBy: ContentGroupBy<Row>;
  // The columns of a unit's row, as the plain list shows them.
  columns: readonly ContentColumn<Row>[];
  // The fields the plain list reads for a unit.
  fields: readonly string[];
  entity: ContentEntity<Row>;
  // The list's own parameters apart from the page: version and filters.
  scope: ContentListParams;
  defaultSort: string;
  useRowExtras: UseRowExtras<Row>;
  // The version and the part of it the list is cut to, none for a list that is
  // not cut to a version.
  version: string | null | undefined;
  section: VersionSection | undefined;
  // Whether the name of a unit, the first column, opens the unit's panel.
  hasDetail: boolean;
}

// The units of one expanded group, read with every field of the plain list and
// shown with its columns. One read, cut to the group with the list's filters.
function GroupFiles<Row extends { pulp_href: string }>({
  group,
  groupBy,
  columns,
  fields,
  entity,
  scope,
  defaultSort,
  useRowExtras,
  version,
  section,
  hasDetail,
}: Shared<Row> & { group: ContentGroup<Row> }) {
  const query = useEntityList(entity, {
    ...scope,
    ...groupBy.filterOf(group.key),
    page: 1,
    page_size: GROUP_PAGE_SIZE,
    sort: defaultSort,
    fields: [...fields],
  } as ContentListParams);
  const read = query.data?.results;
  const rows = useMemo(
    () =>
      read
        ? groupBy.compare
          ? [...read].sort(groupBy.compare)
          : read
        : (NO_ROWS as readonly Row[]),
    [read, groupBy],
  );
  const extras = useRowExtras(rows, version, section);

  if (!query.data) {
    return query.isError && !query.isFetching ? (
      <ListErrorState
        title={t`Files could not be displayed.`}
        message={requestErrorDescription(query.error)}
        onRetry={() => query.refetch()}
      />
    ) : (
      <Spinner size='lg' aria-label={t`Loading files`} />
    );
  }

  const { count } = query.data;
  const name = group.key;
  const loaded = !query.isPlaceholderData;
  const format = new Intl.NumberFormat(i18n.locale);
  const shown = format.format(rows.length);
  const total = format.format(count);

  return (
    <>
      <Table
        aria-label={t`Files of ${name}`}
        variant='compact'
        data-rows-loaded={loaded}
        data-columns-loaded={loaded && extras.state !== 'loading'}
      >
        <Thead>
          <Tr>
            {columns.map(({ id, label }) => (
              <Th key={id}>{i18n._(label)}</Th>
            ))}
          </Tr>
        </Thead>
        <Tbody>
          {rows.map((row) => (
            <Tr key={row.pulp_href}>
              {columns.map(({ id, render }, position) => {
                const cell = render(row, {
                  state: extras.state,
                  reason: extras.reason,
                  value: extras.byHref.get(row.pulp_href),
                });

                return (
                  <Td key={id}>
                    {hasDetail && position === 0 ? (
                      <UnitName href={row.pulp_href}>{cell}</UnitName>
                    ) : (
                      cell
                    )}
                  </Td>
                );
              })}
            </Tr>
          ))}
        </Tbody>
      </Table>
      {count > rows.length ? (
        <Content component='small'>
          {t`Showing the first ${shown} of ${total} files. Filter the list or use the file list to see the others.`}
        </Content>
      ) : null}
    </>
  );
}

// One group's row, and below it, while it is expanded, the group's units.
function GroupRow<Row extends { pulp_href: string }>({
  group,
  position,
  ...shared
}: Shared<Row> & { group: ContentGroup<Row>; position: number }) {
  const [isExpanded, setIsExpanded] = useState(false);
  const cells = shared.groupBy.summary(group.rows);

  return (
    <Tbody isExpanded={isExpanded}>
      <Tr>
        <Td
          expand={{
            rowIndex: position,
            isExpanded,
            onToggle: () => setIsExpanded(!isExpanded),
          }}
        />
        {shared.groupBy.columns.map(({ id }) => (
          <Td key={id}>{cells[id]}</Td>
        ))}
      </Tr>
      {isExpanded ? (
        <Tr isExpanded>
          <Td colSpan={shared.groupBy.columns.length + 1}>
            <ExpandableRowContent>
              <GroupFiles group={group} {...shared} />
            </ExpandableRowContent>
          </Td>
        </Tr>
      ) : null}
    </Tbody>
  );
}

interface Props<Row extends { pulp_href: string }> extends Shared<Row> {
  // The groups of the page that is shown.
  groups: readonly ContentGroup<Row>[];
  // The name of the table for assistive technology.
  label: string;
}

// The groups of a list as a table: one row per group with what the type
// summarizes of it, each expanding to the group's units with the columns of
// the plain list.
export function GroupedContent<Row extends { pulp_href: string }>({
  groups,
  label,
  ...shared
}: Props<Row>) {
  return (
    <Table aria-label={label} data-rows-loaded data-columns-loaded>
      <Thead>
        <Tr>
          <Th screenReaderText={t`Show files`} />
          {shared.groupBy.columns.map(({ id, label: title }) => (
            <Th key={id}>{i18n._(title)}</Th>
          ))}
        </Tr>
      </Thead>
      {groups.map((group, position) => (
        <GroupRow
          key={group.key}
          group={group}
          position={position}
          {...shared}
        />
      ))}
    </Table>
  );
}
