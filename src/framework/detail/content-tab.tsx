import { i18n } from '@lingui/core';
import type { MessageDescriptor } from '@lingui/core';
import { msg, t } from '@lingui/core/macro';
import {
  Button,
  Content,
  ToggleGroup,
  ToggleGroupItem,
  Toolbar,
  ToolbarContent,
  ToolbarGroup,
  ToolbarItem,
} from '@patternfly/react-core';
import { Tbody, Td, Tr } from '@patternfly/react-table';
import type { ComponentType, ReactNode } from 'react';
import { Suspense, lazy, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import {
  Alert,
  type AlertType,
  AppliedFilters,
  CompoundFilter,
  EmptyStateFilter,
  EmptyStateNoData,
  ListErrorState,
  LoadingSpinner,
  PulpPagination,
  SortTable,
  Table,
} from 'src/components';
import type {
  ContentEntity,
  ContentListParams,
} from 'src/entities/plugin/content';
import type { RepositoryBase } from 'src/entities/plugin/model';
import { useEntityList } from 'src/entities/plugin/queries';
import {
  isSessionEnd,
  requestErrorDescription,
} from 'src/utilities/request-error';
import { selectedText } from '../bulk/bulk-menu';
import { SelectCell } from '../bulk/select-cells';
import { usePageSelection } from '../bulk/selection';
import { ContentLabels } from '../content/content-labels';
import { RemoveContentDialog } from '../content/remove-content-dialog';
import {
  type ContentDetailProps,
  type ContentGroupBy,
  type ContentTypeDef,
  type CopyUnit,
  type PluginDescriptor,
  type TabDef,
  repositoryOf,
} from '../descriptor';
import type { ColumnState } from '../list/derived-columns';
import {
  type ListParams,
  PAGE_SIZES,
  paramsOfAddress,
  searchOf,
} from '../list/list-params';
import type { FrameworkPlugin } from '../manifest';
import {
  ContentDetailDrawer,
  UnitName,
  unitOfAddress,
  withUnit,
} from './content-detail-drawer';
import {
  GroupedContent,
  groupRows,
  useGroupedRows,
  withoutPaging,
} from './grouped-content';
import {
  useRepositoryPermission,
  useRepositoryPermissionEverywhere,
} from './use-repository-permission';

// The upload dialog is loaded when it is first opened.
const UploadDialog = lazy(() =>
  import('../content/upload-dialog').then((module) => ({
    default: module.UploadDialog,
  })),
);

// The dialog browses another repository's content through the list below, so it
// is loaded when it is first opened and the two modules never need each other
// at load time.
const CopyToDialog = lazy(() =>
  import('../content/copy-dialog').then((module) => ({
    default: module.CopyToDialog,
  })),
);
const AddContentDialog = lazy(() =>
  import('../content/add-content-dialog').then((module) => ({
    default: module.AddContentDialog,
  })),
);

// What a list reads for its rows besides the rows themselves: a plugin's own
// reads about the page that is shown (where each unit sits in the version, for
// one). `byHref` holds the entry of each unit of the page by its address, and
// `state` says how far the reads have got, so a column can say that it is
// loading, could not be loaded or cannot be offered instead of reading as
// "nothing there". `reason` says why a state is unsupported.
export interface RowExtras {
  state: ColumnState;
  byHref: ReadonlyMap<string, unknown>;
  reason?: string;
}

// The part of a list's extras that one row's cells see.
export interface RowExtra {
  state: ColumnState;
  reason?: string;
  // The row's own entry; undefined while nothing was read for it.
  value: unknown;
}

// The reads of a list's extras: for the rows of the page and the repository
// version they are cut to, and the part of the version the list shows. Both
// are none for a list that is not cut to a version. A hook, called on every
// render of the list.
export type UseRowExtras<Row> = (
  rows: readonly Row[],
  version: string | null | undefined,
  section: VersionSection | undefined,
) => RowExtras;

// One column of a content list. A column the server orders by names the field;
// every other column never sorts. The cell of a column that reads from the
// list's extras gets them as the second argument.
export interface ContentColumn<Row> {
  id: string;
  label: MessageDescriptor;
  sortField?: string;
  render: (row: Row, extra: RowExtra) => ReactNode;
}

// One choice of a filter that offers a few values.
export interface FilterChoice {
  id: string;
  title: string;
}

// The choices of the filters of a list that offer some, by query parameter. A
// filter that has no entry, or whose entry is undefined while the choices are
// being read or is empty, takes text.
export type FilterChoices = Readonly<
  Record<string, readonly FilterChoice[] | undefined>
>;

// The reads of the choices a list's filters offer, for the repository version
// the list is cut to (none for a list that is not). A hook, called on every
// render of the list.
export type UseFilterChoices = (
  version: string | null | undefined,
) => FilterChoices;

// One filter of a content list, by the query parameter the server takes. What
// the address holds for it is what the user chose or typed; `toRequest` turns
// that into what the request sends for the version the list is cut to, for a
// filter that names a unit of the version and that the server takes together
// with the version.
export interface ContentFilter {
  param: string;
  label: MessageDescriptor;
  // `select` offers the choices the list's `useFilterChoices` gives for the
  // parameter and takes text while it gives none; the default is text.
  kind?: 'text' | 'select';
  toRequest?: (value: string, version: string) => string;
  // A filter about the version itself: a list that is not cut to a version has
  // no such filter and ignores it in the address.
  needsVersion?: boolean;
}

// What a plugin declares about the list of one kind of content its repositories
// hold: where it is read from, what is shown and filtered, and what is said
// when there is nothing to show. The words are message descriptors, translated
// where they are drawn.
export interface ContentListConfig<Row extends { pulp_href: string }> {
  entity: ContentEntity<Row>;
  // The fields of a row the list reads, which are the only ones asked for.
  fields: readonly string[];
  columns: readonly ContentColumn<Row>[];
  filters: readonly ContentFilter[];
  // The name of the table, for assistive technology.
  title: MessageDescriptor;
  errorTitle: MessageDescriptor;
  emptyTitle: MessageDescriptor;
  emptyDescription: MessageDescriptor;
  defaultPageSize: number;
  // The field the list is ordered by when the address names none.
  defaultSort: string;
  // Filters every request of the list carries whatever the address says: the
  // list of one content type through an endpoint that holds several.
  fixed?: Readonly<Record<string, string>>;
  // What names a unit to the user, in a check box and in a confirmation: the
  // path of a file, the name and version of a package. The address of the unit
  // when a type names nothing.
  nameOf?: (row: Row) => string;
  // The plugin's own reads about the rows of a page, which its columns show.
  useRowExtras?: UseRowExtras<Row>;
  // The plugin's own reads of the choices its select filters offer.
  useFilterChoices?: UseFilterChoices;
  // How the units can be shown grouped. A list that has it opens grouped.
  groupBy?: ContentGroupBy<Row>;
  // The view of one unit that opens in a side panel when the name of a unit,
  // the first column, is chosen. A list without it has rows that cannot be
  // opened.
  detail?: ComponentType<ContentDetailProps>;
}

// What a list that declares no extras has: every column settled at once.
const NO_EXTRAS: RowExtras = { state: 'ready', byHref: new Map() };
const useNoRowExtras = () => NO_EXTRAS;
const NO_CHOICES: FilterChoices = {};
const useNoFilterChoices = () => NO_CHOICES;
const NO_ROWS: readonly unknown[] = [];

// What a list does with the rows its user ticks: the toolbar items of the
// actions that take the ticked rows, in the order of the page. `clear` empties
// the selection, for an action that has been accepted.
export interface ContentSelecting<Row> {
  actions: (picked: readonly Row[], clear: () => void) => ReactNode;
  // What is drawn between the toolbar and the table about the rows ticked.
  notice?: (picked: readonly Row[]) => ReactNode;
}

// Which part of a repository version a list shows: the content the version
// holds, what it added to the version before it or what it removed.
export type VersionSection = 'present' | 'added' | 'removed';

const FILTER_OF_SECTION = {
  present: 'repository_version',
  added: 'repository_version_added',
  removed: 'repository_version_removed',
} as const;

// The query parameter that says which layout a list that can be grouped shows:
// the plain list of units when it is `flat`, the groups when it is absent.
const VIEW_PARAMETER = 'view';
const FLAT = 'flat';

// The address of a list with its layout and its open unit: the page, order and
// filters as the list writes them, then the layout, then the unit.
function withView(
  search: string,
  flat: boolean,
  unit: string | null = null,
): string {
  const withLayout = flat
    ? search
      ? `${search}&${VIEW_PARAMETER}=${FLAT}`
      : `?${VIEW_PARAMETER}=${FLAT}`
    : search;

  return unit === null ? withLayout : withUnit(withLayout, unit);
}

// Where a list keeps its page, order and filters when the address is not its
// to use: a page of several lists keeps each one's own.
export interface ListAddress {
  search: string;
  onChange: (search: string) => void;
}

interface Props<Row extends { pulp_href: string }> {
  config: ContentListConfig<Row>;
  // The address of the repository version whose content is listed, or none for
  // a repository that has no version yet. Without one nothing is read: the
  // server would list the content of every repository.
  version: string | null | undefined;
  // Lists every unit of the type the user may see, whatever repository holds
  // it, and ignores the version. No filter is added that would claim more or
  // less than the server returns for the user.
  unscoped?: boolean;
  // What of the version is listed; the content it holds unless said.
  section?: VersionSection;
  // The name of the table for assistive technology, in place of the config's.
  label?: string;
  // Where the page, order and filters live; the address of the screen unless
  // said.
  address?: ListAddress;
  // Gives the rows check boxes, for the page only, and the actions the user may
  // take on the ticked rows. Rows have none unless said.
  selecting?: ContentSelecting<Row>;
  // Shows the labels of each unit, with the editor for a user who may change
  // them, and filters the list by labels. The list reads the labels with the
  // rows.
  labelled?: boolean;
  // What the list is shown in, which the view of a unit is told: the
  // repository, the plugin and its descriptor, as far as the screen has them.
  detailHost?: Pick<ContentDetailProps, 'repository' | 'plugin' | 'descriptor'>;
}

// The content of one repository version as a page of a table. The page, its
// size, the order and the filters are what the address says, so a page can be
// shared and the back button works. Every read is one request for the page.
export function ContentList<Row extends { pulp_href: string }>({
  config,
  version,
  unscoped = false,
  section = 'present',
  label,
  address,
  selecting,
  labelled = false,
  detailHost,
}: Props<Row>) {
  const { entity, defaultPageSize, defaultSort, fixed } = config;
  // A labelled list adds the labels to what the config declares: the field the
  // server reads them from, a column that shows them and a filter by selector.
  const fields = useMemo(
    () => (labelled ? [...config.fields, 'pulp_labels'] : config.fields),
    [labelled, config.fields],
  );
  const columns = useMemo<readonly ContentColumn<Row>[]>(
    () =>
      labelled
        ? [
            ...config.columns,
            {
              id: 'labels',
              label: msg`Labels`,
              render: (row) => (
                <ContentLabels
                  row={row}
                  name={config.nameOf?.(row) ?? row.pulp_href}
                  entity={entity as ContentEntity<unknown>}
                />
              ),
            },
          ]
        : config.columns,
    [labelled, config.columns, config.nameOf, entity],
  );
  const filters = useMemo<readonly ContentFilter[]>(() => {
    const own = labelled
      ? [...config.filters, { param: 'pulp_label_select', label: msg`Labels` }]
      : config.filters;

    // A filter about the version has nothing to say to a list that has none.
    return unscoped ? own.filter(({ needsVersion }) => !needsVersion) : own;
  }, [labelled, unscoped, config.filters]);
  const location = useLocation();
  const navigate = useNavigate();
  const search = address ? address.search : location.search;
  const [inputText, setInputText] = useState('');

  const options = useMemo(
    () => ({
      sortable: columns.flatMap(({ sortField }) =>
        sortField ? [sortField] : [],
      ),
      filters: filters.map(({ param }) => param),
      defaultPageSize,
      defaultSort,
    }),
    [columns, filters, defaultPageSize, defaultSort],
  );
  const params = useMemo(
    () => paramsOfAddress(search, options),
    [search, options],
  );
  const filterIsSet = options.filters.some(
    (param) => params[param] !== undefined,
  );
  const groupBy = config.groupBy;
  const flat = new URLSearchParams(search).get(VIEW_PARAMETER) === FLAT;
  const detail = config.detail;
  // The open unit only means something to a list whose type has a view of it.
  const unit = detail ? unitOfAddress(search) : null;
  const writeAddress = (to: string) => {
    if (address) {
      address.onChange(to);
    } else {
      navigate({ search: to });
    }
  };
  const updateParams = (next: object) =>
    writeAddress(withView(searchOf(next as ListParams, options), flat, unit));

  // What a filter sends for the version, where it sends something other than
  // the text of the address.
  const sentFilters =
    !unscoped && version
      ? Object.fromEntries(
          filters.flatMap(({ param, toRequest }) =>
            toRequest && params[param] !== undefined
              ? [[param, toRequest(String(params[param]), version)]]
              : [],
          ),
        )
      : {};
  const request = {
    ...params,
    ...sentFilters,
    ...fixed,
    ...(unscoped ? {} : { [FILTER_OF_SECTION[section]]: version ?? '' }),
    fields: [...fields],
  } as ContentListParams;
  const readable = unscoped || !!version;
  // A list that can be grouped opens grouped; above the bound of the grouped
  // read it shows the plain list of units instead.
  const grouped = useGroupedRows(
    entity,
    groupBy,
    withoutPaging(request),
    readable && groupBy !== undefined && !flat,
  );
  const tooMany = grouped.data?.tooMany === true;
  const showGrouped = groupBy !== undefined && !flat && !tooMany;
  const groups = useMemo(
    () =>
      showGrouped && grouped.data
        ? groupRows(groupBy, grouped.data.rows)
        : undefined,
    [showGrouped, grouped.data, groupBy],
  );
  const query = useEntityList(entity, request, {
    enabled: readable && !showGrouped,
  });

  // The rows ticked for an action: those of this page of this list, and none
  // once the address, the version or the part changes.
  const rows = query.data?.results;
  const shownHrefs = useMemo(
    () => (rows ?? []).map(({ pulp_href }) => pulp_href),
    [rows],
  );
  const selection = usePageSelection(
    `${version}|${section}|${search}`,
    shownHrefs,
  );
  const { selected } = selection;
  const picked = useMemo(
    () => (rows ?? []).filter(({ pulp_href }) => selected.has(pulp_href)),
    [rows, selected],
  );
  const nameOf = (row: Row) => config.nameOf?.(row) ?? row.pulp_href;
  // The plugin's reads about the rows of this page. A list that is not cut to a
  // version tells them so by passing none.
  const useRowExtras = config.useRowExtras ?? useNoRowExtras;
  const extras = useRowExtras(
    rows ?? (NO_ROWS as readonly Row[]),
    unscoped ? undefined : version,
    unscoped ? undefined : section,
  );
  const rowsLoaded = !query.isPlaceholderData;
  const useFilterChoices = config.useFilterChoices ?? useNoFilterChoices;
  const choices = useFilterChoices(unscoped ? undefined : version);

  if (!unscoped && !version) {
    return (
      <EmptyStateNoData
        title={i18n._(config.emptyTitle)}
        description={i18n._(config.emptyDescription)}
      />
    );
  }

  const count = showGrouped ? groups?.length : query.data?.count;
  if (count === undefined) {
    const failed = showGrouped ? grouped : query;
    // A session that ended keeps the spinner: the sign-in dialog explains it
    // and the read runs again afterwards.
    return failed.isError &&
      !isSessionEnd(failed.error) &&
      !failed.isFetching ? (
      <ListErrorState
        title={i18n._(config.errorTitle)}
        message={requestErrorDescription(failed.error)}
        onRetry={() => failed.refetch()}
      />
    ) : (
      <LoadingSpinner />
    );
  }
  const fileRows = query.data?.results ?? [];
  // The groups are paged in the browser; a page past the last shows the last.
  const lastPage = Math.max(1, Math.ceil(count / params.page_size));
  const groupPage = Math.min(params.page, lastPage);
  const shownGroups = groups?.slice(
    (groupPage - 1) * params.page_size,
    groupPage * params.page_size,
  );

  const filterConfig = filters.map(({ param, label, kind }) => {
    const offered = kind === 'select' ? choices[param] : undefined;

    return {
      id: param,
      title: i18n._(label),
      ...(offered && offered.length > 0
        ? {
            inputType: 'select' as const,
            options: offered.map(({ id, title }) => ({ id, title })),
          }
        : {}),
    };
  });
  // The words of a chosen value in the applied filters: the choice's title
  // where the filter offers choices.
  const niceValues = Object.fromEntries(
    filters.flatMap(({ param, kind }) =>
      kind === 'select' && choices[param]
        ? [
            [
              param,
              Object.fromEntries(
                (choices[param] ?? []).map(({ id, title }) => [id, title]),
              ),
            ],
          ]
        : [],
    ),
  );
  const headers = columns.map(({ id, label, sortField }) => ({
    id: sortField ?? id,
    title: i18n._(label),
    type: sortField ? 'alpha' : 'none',
  }));
  const listed = new Intl.NumberFormat(i18n.locale).format(
    grouped.data?.count ?? 0,
  );
  const tooManyNote = t`Too many packages to group here (${listed}); filter the list or use the file list`;
  // The switch between the groups and the plain list keeps the filters and
  // starts at the first page, which means something else in the other layout.
  const chooseLayout = (toFlat: boolean) =>
    writeAddress(
      withView(
        searchOf({ ...params, page: 1 } as ListParams, options),
        toFlat,
        unit,
      ),
    );
  // Opens a unit's panel, or closes it with none, on the page the list is on.
  const chooseUnit = (href: string | null) =>
    writeAddress(withView(searchOf(params as ListParams, options), flat, href));
  const clearFilters = () => {
    setInputText('');
    updateParams({
      page: 1,
      page_size: params.page_size,
      sort: params.sort,
    });
  };

  if (count === 0 && !filterIsSet) {
    return (
      <EmptyStateNoData
        title={i18n._(config.emptyTitle)}
        description={i18n._(config.emptyDescription)}
      />
    );
  }

  const body = (
    <>
      <div className='pulp-toolbar' data-cy='ContentTab'>
        <Toolbar>
          <ToolbarContent>
            <ToolbarGroup>
              <ToolbarItem>
                <CompoundFilter
                  inputText={inputText}
                  onChange={setInputText}
                  updateParams={(next) => {
                    setInputText('');
                    updateParams(next);
                  }}
                  params={params}
                  filterConfig={filterConfig}
                />
              </ToolbarItem>
            </ToolbarGroup>
            {groupBy && !tooMany ? (
              <ToolbarGroup>
                <ToolbarItem>
                  <ToggleGroup aria-label={t`Layout`}>
                    <ToggleGroupItem
                      text={t`Grouped`}
                      buttonId='content-layout-grouped'
                      isSelected={showGrouped}
                      onChange={() => chooseLayout(false)}
                    />
                    <ToggleGroupItem
                      text={t`File list`}
                      buttonId='content-layout-flat'
                      isSelected={!showGrouped}
                      onChange={() => chooseLayout(true)}
                    />
                  </ToggleGroup>
                </ToolbarItem>
              </ToolbarGroup>
            ) : null}
            {selecting && !showGrouped ? (
              <ToolbarGroup>
                <ToolbarItem>
                  <Content component='small' aria-live='polite'>
                    {picked.length > 0
                      ? selectedText(picked.length)
                      : t`No rows selected`}
                  </Content>
                </ToolbarItem>
                <ToolbarItem>
                  {selecting.actions(picked, selection.clear)}
                </ToolbarItem>
              </ToolbarGroup>
            ) : null}
          </ToolbarContent>
        </Toolbar>
        <PulpPagination
          params={params}
          updateParams={updateParams}
          count={count}
          perPageOptions={PAGE_SIZES}
          isTop
        />
      </div>
      {selecting?.notice && !showGrouped ? selecting.notice(picked) : null}
      {tooMany ? <Alert variant='info' isInline title={tooManyNote} /> : null}
      <div>
        <AppliedFilters
          updateParams={(next) => {
            setInputText('');
            updateParams(next);
          }}
          params={params}
          ignoredParams={['page', 'page_size', 'sort']}
          niceNames={Object.fromEntries(
            filterConfig.map(({ id, title }) => [id, title]),
          )}
          niceValues={niceValues}
        />
      </div>
      {count === 0 ? (
        <EmptyStateFilter clearAllFilters={clearFilters} />
      ) : showGrouped && groupBy && shownGroups ? (
        <GroupedContent
          groupBy={groupBy}
          groups={shownGroups ?? []}
          label={label ?? i18n._(config.title)}
          columns={columns}
          fields={fields}
          entity={entity}
          scope={withoutPaging(request)}
          defaultSort={defaultSort}
          useRowExtras={useRowExtras}
          version={unscoped ? undefined : version}
          section={unscoped ? undefined : section}
          hasDetail={detail !== undefined}
        />
      ) : (
        <Table
          aria-label={label ?? i18n._(config.title)}
          data-rows-loaded={rowsLoaded}
          data-columns-loaded={rowsLoaded && extras.state !== 'loading'}
        >
          <SortTable
            options={{ headers }}
            params={params}
            updateParams={updateParams}
            selectAll={
              selecting
                ? {
                    isSelected: selection.allSelected
                      ? true
                      : selection.count > 0
                        ? null
                        : false,
                    onSelect: selection.toggleAll,
                    label: t`Select all on this page`,
                  }
                : undefined
            }
          />
          <Tbody>
            {fileRows.map((row, position) => (
              <Tr
                key={row.pulp_href}
                isRowSelected={selected.has(row.pulp_href)}
              >
                {selecting ? (
                  <SelectCell
                    id={`content-select-${position}`}
                    label={t`Select ${nameOf(row)}`}
                    checked={selected.has(row.pulp_href)}
                    onChange={(checked) =>
                      selection.toggle(row.pulp_href, checked)
                    }
                  />
                ) : null}
                {columns.map(({ id, render }, position) => {
                  const cell = render(row, {
                    state: extras.state,
                    reason: extras.reason,
                    value: extras.byHref.get(row.pulp_href),
                  });

                  return (
                    <Td key={id}>
                      {detail && position === 0 ? (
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
      )}
      {count > 0 ? (
        <PulpPagination
          params={params}
          updateParams={updateParams}
          count={count}
          perPageOptions={PAGE_SIZES}
        />
      ) : null}
    </>
  );

  return detail ? (
    <ContentDetailDrawer
      detail={detail}
      unit={unit}
      onUnitChange={chooseUnit}
      view={{
        ...detailHost,
        version: unscoped ? undefined : version,
        section: unscoped ? undefined : section,
      }}
    >
      {body}
    </ContentDetailDrawer>
  ) : (
    body
  );
}

// What a ContentList of a plugin's content type is configured with. The texts
// are the type's own, with a plain wording for a type that gives none.
export function tabConfig(
  type: ContentTypeDef,
): ContentListConfig<{ pulp_href: string }> {
  return {
    entity: type.entity,
    fields: type.fields,
    columns: type.columns,
    filters: type.filters ?? [],
    title: type.label,
    errorTitle: type.errorTitle ?? msg`Content could not be displayed.`,
    emptyTitle: type.emptyTitle ?? msg`No content in the latest version`,
    emptyDescription:
      type.emptyDescription ?? msg`There is no content of this kind to show.`,
    defaultPageSize: 20,
    defaultSort: type.defaultSort,
    nameOf: type.nameOf,
    useRowExtras: type.useRowExtras,
    useFilterChoices: type.useFilterChoices,
    groupBy: type.groupBy,
    detail: type.detail,
  };
}

// The query parameter that names the content type on a screen whose plugin
// declares several.
const TYPE_PARAMETER = 'type';

// The content type a screen shows and the address its list keeps its page,
// order and filters in. The type is named in the address beside them, so it is
// never lost when the list pages or sorts; the first type is the default and
// leaves the address clean.
export function useContentType(types: readonly ContentTypeDef[]) {
  const location = useLocation();
  const navigate = useNavigate();

  const address = new URLSearchParams(location.search);
  const named = address.get(TYPE_PARAMETER);
  const type = types.find(({ id }) => id === named) ?? types[0];
  address.delete(TYPE_PARAMETER);

  const listAddress: ListAddress = {
    search: address.size > 0 ? `?${address.toString()}` : '',
    onChange: (search) => {
      const next = new URLSearchParams(search);
      if (type !== types[0]) {
        next.set(TYPE_PARAMETER, type.id);
      }
      navigate({ search: next.size > 0 ? `?${next.toString()}` : '' });
    },
  };

  return { type, listAddress };
}

// The choice between the content types a plugin declares. Choosing one starts
// its list afresh: nothing of the other's page and filters is carried over.
export const ContentTypeChoice = ({
  types,
  type,
}: {
  types: readonly ContentTypeDef[];
  type: ContentTypeDef;
}) => {
  const navigate = useNavigate();

  return (
    <ToggleGroup aria-label={t`Content type`}>
      {types.map(({ id, label }) => (
        <ToggleGroupItem
          key={id}
          text={i18n._(label)}
          buttonId={`content-type-${id}`}
          isSelected={id === type.id}
          onChange={() =>
            navigate({
              search:
                id === types[0].id
                  ? ''
                  : `?${TYPE_PARAMETER}=${encodeURIComponent(id)}`,
            })
          }
        />
      ))}
    </ToggleGroup>
  );
};

interface TabProps {
  plugin: FrameworkPlugin;
  descriptor: PluginDescriptor;
  repository: RepositoryBase;
  addAlert: (alert: AlertType) => void;
}

// The content of a repository's latest version, one kind of content at a time
// (a choice between them when the plugin declares several). A user who may
// modify the repository ticks rows of the current page and removes them in one
// request after a confirmation; the list shows the new version when the task
// that makes it has ended. A repository without a version holds nothing, and
// nothing is asked of the server.
export const ContentTab = ({
  plugin,
  descriptor,
  repository,
  addAlert,
}: TabProps) => {
  const types = descriptor.contentTypes ?? [];
  if (types.length === 0) {
    throw new Error(
      'The descriptor declares no content type, which the Content tab needs',
    );
  }
  const { entity } = repositoryOf(descriptor);
  const mayModify = useRepositoryPermission(plugin, repository, 'modify');
  const [adding, setAdding] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [copying, setCopying] = useState<{
    rows: CopyUnit[];
    clear: () => void;
  } | null>(null);
  const [removing, setRemoving] = useState<{
    rows: { href: string; name: string }[];
    clear: () => void;
  } | null>(null);

  const { type, listAddress } = useContentType(types);

  const config = tabConfig(type);
  const canRemove = mayModify && entity.modify !== undefined;
  const upload = descriptor.repository?.upload;
  const copy = descriptor.repository?.copy;
  const canUpload = canRemove && upload !== undefined;
  const holdsModify = useRepositoryPermissionEverywhere(plugin, 'modify');
  // A plugin that copies content lets the user copy what is ticked into
  // another repository of the plugin. Where the content is only read the user
  // may still hold the permission to change another repository; the server
  // decides each request.
  const canCopy = copy !== undefined && (mayModify || holdsModify);

  return (
    <>
      {types.length > 1 || canRemove ? (
        <Toolbar>
          <ToolbarContent>
            {types.length > 1 ? (
              <ToolbarItem>
                <ContentTypeChoice types={types} type={type} />
              </ToolbarItem>
            ) : null}
            {canRemove ? (
              <ToolbarItem align={{ default: 'alignEnd' }}>
                <Button variant='primary' onClick={() => setAdding(true)}>
                  {copy ? i18n._(copy.actionLabel) : t`Add content`}
                </Button>
              </ToolbarItem>
            ) : null}
            {canUpload ? (
              <ToolbarItem>
                <Button variant='secondary' onClick={() => setUploading(true)}>
                  {t`Upload`}
                </Button>
              </ToolbarItem>
            ) : null}
          </ToolbarContent>
        </Toolbar>
      ) : null}
      <ContentList
        key={type.id}
        config={config}
        version={repository.latest_version_href}
        address={listAddress}
        labelled={type.entity.setLabel !== undefined}
        detailHost={{ repository, plugin, descriptor }}
        selecting={
          canRemove || canCopy
            ? {
                actions: (picked, clear) => (
                  <>
                    {canCopy ? (
                      <Button
                        variant='secondary'
                        isDisabled={picked.length === 0}
                        onClick={() =>
                          setCopying({
                            rows: picked.map((row) => ({
                              href: row.pulp_href,
                              row: row as Record<string, unknown>,
                            })),
                            clear,
                          })
                        }
                      >
                        {t`Copy to...`}
                      </Button>
                    ) : null}
                    {canRemove ? (
                      <Button
                        variant='secondary'
                        isDanger
                        isDisabled={picked.length === 0}
                        onClick={() =>
                          setRemoving({
                            rows: picked.map((row) => ({
                              href: row.pulp_href,
                              name: config.nameOf?.(row) ?? row.pulp_href,
                            })),
                            clear,
                          })
                        }
                      >
                        {t`Remove from repository`}
                      </Button>
                    ) : null}
                  </>
                ),
              }
            : undefined
        }
      />
      {adding ? (
        <Suspense fallback={null}>
          <AddContentDialog
            plugin={plugin}
            descriptor={descriptor}
            repository={repository}
            entity={entity}
            types={types}
            copy={copy}
            addAlert={addAlert}
            onClose={() => setAdding(false)}
          />
        </Suspense>
      ) : null}
      {copying && copy ? (
        <Suspense fallback={null}>
          <CopyToDialog
            plugin={plugin}
            descriptor={descriptor}
            source={repository}
            entity={entity}
            type={type}
            copy={copy}
            picked={copying.rows}
            addAlert={addAlert}
            onStarted={copying.clear}
            onClose={() => setCopying(null)}
          />
        </Suspense>
      ) : null}
      {uploading && upload ? (
        <Suspense fallback={null}>
          <UploadDialog
            plugin={plugin}
            descriptor={descriptor}
            repository={repository}
            entity={entity}
            types={types}
            upload={upload}
            onClose={() => setUploading(false)}
          />
        </Suspense>
      ) : null}
      {removing ? (
        <RemoveContentDialog
          repository={repository}
          entity={entity}
          items={removing.rows}
          addAlert={addAlert}
          onRemoved={removing.clear}
          onClose={() => setRemoving(null)}
        />
      ) : null}
    </>
  );
};

// The Content tab as a plugin declares it among its tabs.
export const contentTab = <Row extends RepositoryBase>(): TabDef<Row> => ({
  id: 'content',
  label: msg`Content`,
  render: ({ repository, plugin, descriptor, addAlert }) => (
    <ContentTab
      plugin={plugin}
      descriptor={descriptor}
      repository={repository}
      addAlert={addAlert}
    />
  ),
});
