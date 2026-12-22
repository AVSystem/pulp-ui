import type { MessageDescriptor } from '@lingui/core';
import type { ComponentType, ReactNode } from 'react';
import type { AlertType } from 'src/components';
import type { ContentEntity } from 'src/entities/plugin/content';
import type {
  DistributionBase,
  DistributionChanges,
  DistributionCreate,
  DistributionEntity,
} from 'src/entities/plugin/distribution';
import type { RemoteBase, RepositoryBase } from 'src/entities/plugin/model';
import type {
  PublicationBase,
  PublicationEntity,
  PublishBody,
} from 'src/entities/plugin/publication';
import type {
  RemoteChanges,
  RemoteCreate,
  RemoteEntity,
} from 'src/entities/plugin/remote';
import type {
  ContentChange,
  RepositoryChanges,
  RepositoryCreate,
  RepositoryEntity,
} from 'src/entities/plugin/repository';
import type { Options } from 'src/entities/plugin/request';
import type {
  ContentColumn,
  ContentFilter,
  UseFilterChoices,
  UseRowExtras,
  VersionSection,
} from './detail/content-tab';
import type { FrameworkPlugin } from './manifest';
import type { RepositoryTab } from './route-patterns';
import type { ResolvedEntryPoint } from './snippets/entry-points';

// What a plugin declares about its repositories and remotes, in the plugin's
// own chunk. The generic screens read everything they show and everything they
// send from here. Every member a plugin may lack is optional, so a plugin that
// has no publication endpoint, no sync or no distribution snippet states only
// what it has, and a plugin adds tabs and content types of its own without the
// generic code naming it.
//
// Labels are lingui message descriptors (`msg`), translated where they are
// drawn and never where they are declared: a module-level translation would
// stay in the language of the first load.

// The entities are typed by what a screen reads from them. A create and an edit
// send the fields of the descriptor's form, a sync the remote and the options
// of the descriptor and a content change a revert or units to remove, so those bodies
// are typed.
type AnyRepositoryEntity<Row> = RepositoryEntity<
  Row,
  RepositoryCreate,
  RepositoryChanges,
  SyncBody,
  ContentChange
>;
type AnyRemoteEntity<Row> = RemoteEntity<Row, RemoteCreate, RemoteChanges>;
type AnyDistributionEntity<Row extends DistributionBase> = DistributionEntity<
  Row,
  DistributionCreate,
  DistributionChanges
>;

// What a sync sends: the remote to sync from and the options the plugin's
// descriptor declares, under the names the plugin's own request uses.
export type SyncBody = { remote?: string } & Record<string, unknown>;

// The kind of a field is the kind of value it holds: `integer` is a whole
// number that may be left blank, `decimal` a number with an optional fraction
// that may be left blank, `labels` the pairs of a key and an optional value,
// `remote` the address of a remote or none, `signing-service` the address of a
// signing service or none, `secret` a value the server keeps
// and never returns (a password), `certificate` a PEM text that is typed,
// pasted or taken from a file, `lines` a list of texts typed one to a line
// and `choices` a set of the values of `options`, each with a box of its own.
export type FieldKind =
  | 'text'
  | 'textarea'
  | 'lines'
  | 'choices'
  | 'integer'
  | 'decimal'
  | 'certificate'
  | 'boolean'
  | 'select'
  | 'url'
  | 'secret'
  | 'labels'
  | 'remote'
  | 'signing-service';

// What a plugin's own input of a field is given. `value` and `onChange` use the
// representation of the field's kind in a form (see form-values).
export interface FieldWidgetProps {
  id: string;
  value: unknown;
  onChange: (value: unknown) => void;
  isDisabled: boolean;
  error?: string;
}

// One input of a create or edit form.
export interface FieldDef {
  // The name of the field in the request body.
  name: string;
  label: MessageDescriptor;
  kind: FieldKind;
  required?: boolean;
  help?: MessageDescriptor;
  // The text beside the box of a `boolean` field, which says what ticking it
  // does; the label above names the setting.
  boxLabel?: MessageDescriptor;
  // The choices of a select, and the values a set of choices offers.
  options?: { value: string; label: MessageDescriptor }[];
  // A sentence under the input that tells what to enter or what happens when
  // it is left empty. A message about the value the server refused replaces it.
  hint?: MessageDescriptor;
  // What an empty number input shows: the value the server uses when the field
  // is left empty.
  placeholder?: string;
  // The number an empty `integer` input stands for, for a number the server
  // never takes null for (0 keeps everything). An empty input is sent as this
  // value, and the form shows the value as an empty input, so keeping
  // everything reads as blank whichever way it was saved.
  blankValue?: number;
  // The least a number may be. A smaller value is shown as a problem and the
  // form is not sent. A field with no minimum leaves every number to the
  // server.
  min?: number;
  // True for a field the server keeps and never returns (a password, a key)
  // whatever its kind: the form shows that a value is set instead of the value,
  // and sends it only when the user types a new one or clears it.
  secret?: boolean;
  // True for a field that is drawn inside the form's advanced options, after
  // every other field.
  advanced?: boolean;
  // A plugin's own input for a value its kind does not suit. It replaces the
  // input the kind would draw and holds the value in the kind's form.
  widget?: (props: FieldWidgetProps) => ReactNode;
}

// One labelled row of a Details tab. The tab draws the rows every repository
// has (name, description, where it is served, labels, remote); a plugin
// declares only the rows it adds, and they are drawn after the description.
export interface DetailRow<Row> {
  // Unique among the rows of one screen.
  id: string;
  label: MessageDescriptor;
  // Called while the screen renders, so it may translate with the message
  // macro.
  render: (row: Row) => ReactNode;
  // Whether the row is drawn for this object. A row with no condition is always
  // drawn; a row that applies only to some objects (a setting that is empty for
  // most of them) names the ones it applies to, and is left out for the rest.
  isShown?: (row: Row) => boolean;
}

// One column of a list.
export interface ColumnDef<Row> {
  id: string;
  label: MessageDescriptor;
  render: (row: Row) => ReactNode;
  // The field the server orders by. A column the server cannot order by (a
  // value derived from other reads) declares none and never sorts.
  sortField?: string;
  // How the sort control reads: text sorts from A to Z, numbers and dates from
  // low to high. Text when omitted.
  sortKind?: 'alpha' | 'numeric';
  // The fields of the row the column reads. The list asks the server for these
  // and the few every list needs, and for nothing else, so a column that reads
  // a field names it here.
  fields?: string[];
}

// One filter of a list.
export interface FilterDef {
  id: string;
  label: MessageDescriptor;
  // The query parameter the filter sets.
  param: string;
  // `text` is a search box (several text filters share one box with a choice
  // between them), `labels` the key and value filter of labels, `remote` the
  // choice of one of the plugin's remotes or of none, `select` a choice among
  // `options`.
  kind: 'text' | 'select' | 'labels' | 'remote';
  options?: { value: string; label: MessageDescriptor }[];
}

// One tab of a repository's detail beside the ones every plugin has.
export interface TabDef<Row> {
  // The sub-path of the tab's address. Unique among the tabs of a plugin; a
  // plugin that needs another sub-path adds it to the route patterns first.
  id: RepositoryTab;
  label: MessageDescriptor;
  // The version number of a tab that opens one version (an address like
  // .../versions/3), null on the tab's own address. `descriptor` is the
  // descriptor of the plugin the tab belongs to, for a tab that reads what
  // the plugin declares (its distribution entity, its snippet), and `plugin`
  // names it for the addresses the tab links to. `addAlert` puts an alert on
  // the screen above the tab, where it stays while the user moves between the
  // repository's tabs.
  render: (props: {
    repository: Row;
    version: number | null;
    plugin: FrameworkPlugin;
    descriptor: PluginDescriptor;
    addAlert: (alert: AlertType) => void;
  }) => ReactNode;
}

// One option of the sync dialog, besides the remote the sync reads from. The
// value is sent under `name` in the body of the sync request.
export interface SyncOptionDef<Row> {
  name: string;
  label: MessageDescriptor;
  // `boolean` is a switch, `select` a choice among `options`, `text` a line of
  // text and `signing-service` the choice of a signing service (its address) or
  // of none, which is then offered as "Unsigned".
  kind: 'boolean' | 'select' | 'text' | 'signing-service';
  help?: MessageDescriptor;
  // The text beside the switch of a `boolean` option, which says what turning
  // it on does; the label above names the option.
  boxLabel?: MessageDescriptor;
  options?: { value: string; label: MessageDescriptor }[];
  // What the option holds before the user touches it, which may depend on the
  // repository. Called while the dialog renders.
  initial: (repository: Row) => unknown;
  // A reason the server would refuse the option for this repository: the
  // option is then held at the given value, cannot be changed, and the dialog
  // says why. Null when the option is free. Called while the dialog renders,
  // so the reason may be translated with the message macro.
  fixed?: (repository: Row) => { value: unknown; reason: string } | null;
  // What a dialog that starts a publish opens the option with, when that is
  // not `initial`: `initial` is what the server uses when the option is left
  // out and stays the base the option is compared with, while `start` is the
  // value the user is shown first (a repository's own default that the server
  // would fall back to). Called while the dialog renders.
  start?: (repository: Row) => unknown;
  // True for an option that a publish sends whatever its value, also when it
  // was left as it started. An option whose omission would let the server
  // choose differently from what the dialog shows is sent always, so the
  // result is recorded with the publication. A value of none is the exception:
  // the server refuses a null, so none is left out, and an option offers none
  // only where leaving it out gives the same result.
  alwaysSend?: boolean;
  // Whether a `signing-service` option offers none as a choice for this
  // repository. An option that offers none where the server would sign anyway
  // would promise a result it cannot deliver. Every repository allows none
  // when the function is absent.
  allowNone?: (repository: Row) => boolean;
  // A line under the option about what its current value means, for the value
  // and repository given, or null for no line. Called while the dialog
  // renders, so it may be translated with the message macro. A
  // `signing-service` option whose value is none, where none is a choice,
  // draws the line as a warning.
  note?: (value: unknown, repository: Row) => string | null;
}

// How a repository is synced. A plugin without a sync endpoint declares none.
export interface SyncDef<Row> {
  // The name of the task that does the work, to tell a running sync from any
  // other task that holds the repository.
  taskName: string;
  // The options the sync dialog offers beyond the remote, in order.
  options?: SyncOptionDef<Row>[];
  // The fields of a repository the options read to decide their initial value
  // or whether they are held (an option that depends on a field of the
  // repository names it here). A list asks the server for them, because it
  // reads only the fields it shows.
  fields?: string[];
}

// What a snippet builder reads of the distribution it writes client
// configuration for.
export interface SnippetInput {
  // The distribution's name.
  name: string;
  basePath: string;
  // The address the server reports for clients of the distribution, or the
  // deployment's read address when the server reports none.
  url: string;
  // Whether downloads need credentials. A distribution whose protection was
  // not answered counts as guarded; "public" is only ever what the server said.
  guarded: boolean;
  // The deployment's entry point for the distribution, when it names one.
  entry: ResolvedEntryPoint | null;
  // The origin the interface is served from.
  origin: string;
  // The repository the distribution serves, when the screen knows it.
  repositoryName: string | null;
  // What the kind's `snippetFacts` read of the publication served, passed on
  // untouched: the framework does not look inside. Absent while the read is
  // pending, when it failed, and for a kind without one.
  facts?: unknown;
  // The read of the facts failed, so the snippet is written without them.
  factsFailed?: boolean;
}

// The publication a distribution serves, as far as the screen knows it, given
// to a read of snippet facts.
export interface ServedPublication {
  publication: string;
  // The repository version the publication was made from, when known.
  repositoryVersion: string | null;
  // The repository the distribution serves from, when known.
  repository: string | null;
}

// Client configuration for a distribution, written for the plugin's own client:
// a command line, a configuration file. A builder never writes a secret (a
// guarded distribution gets the placeholders `<user>` and `<token>`) and quotes
// every value for the format it writes; one that is given a value it cannot
// write safely throws an `UnsafeValueError`.
export interface SnippetDef {
  id: string;
  label: MessageDescriptor;
  // How the text is drawn.
  language: 'shell' | 'ini' | 'xml' | 'text';
  // Whether the snippet applies to this distribution; every snippet does when
  // the function is absent.
  when?: (input: SnippetInput) => boolean;
  build: (input: SnippetInput) => string;
}

// One column of the row that stands for a group of units.
export interface ContentGroupColumn {
  id: string;
  label: MessageDescriptor;
}

// How a list of one kind of content can be shown with its units grouped, one
// row per group, each expanding to its own units. The server cannot group, so
// the list reads every unit of the filtered list in bounded pages, cut to
// `fields`, and groups them in the browser.
export interface ContentGroupBy<Row extends { pulp_href: string }> {
  // The fields of a unit the grouping reads, besides its address; the only
  // ones the bulk read asks for.
  fields: readonly string[];
  // The group a unit belongs to. Groups are ordered by this text.
  key: (row: Row) => string;
  // The columns of a group's row, left to right.
  columns: readonly ContentGroupColumn[];
  // The cells of a group's row, by the id of the column, from the units read
  // for the group.
  summary: (rows: readonly Row[]) => Readonly<Record<string, ReactNode>>;
  // What cuts a list to the units of one group, as the server takes it.
  filterOf: (key: string) => Readonly<Record<string, string>>;
  // The order of the units inside an expanded group; the order of the server
  // when absent.
  compare?: (first: Row, second: Row) => number;
}

// What a view of one unit of content is given when a list opens it beside the
// table. The unit is named by its address; `version` and `section` say which
// repository version, and which part of it, the list the unit was chosen from
// is cut to (both none for a list of every unit the user may see). The host
// that is known to the list comes with it. `close` closes the view and hands
// the focus back to the unit's row.
export interface ContentDetailProps {
  href: string;
  version: string | null | undefined;
  section: VersionSection | undefined;
  repository?: RepositoryBase;
  plugin?: FrameworkPlugin;
  descriptor?: PluginDescriptor;
  close: () => void;
}

// A kind of content a repository of the plugin holds, with what it takes to
// list it: where it is read from, what is shown and what can be filtered. A
// repository version's page lists each kind of content the version has through
// this.
export interface ContentTypeDef<
  Row extends { pulp_href: string } = { pulp_href: string },
> {
  id: string;
  label: MessageDescriptor;
  // The name the server gives the type: the key of the type in the content
  // summary of a repository version and the value of the `pulp_type` filter.
  pulpType: string;
  entity: ContentEntity<Row>;
  // The fields of a row a list reads, which are the only ones asked for.
  fields: readonly string[];
  // The columns of a list, at least one.
  columns: readonly ContentColumn<Row>[];
  filters?: readonly ContentFilter[];
  // The field a list is ordered by when the address names none.
  defaultSort: string;
  // What names a unit to the user, in a check box and in a confirmation: the
  // path of a file, the name and version of a package. The address of the unit
  // when the type names nothing.
  nameOf?: (row: Row) => string;
  // The type's own reads about the rows of a page, which its columns show
  // (see ContentList): where each unit sits in the version, for one. Called as
  // a hook on every render of a list of the type.
  useRowExtras?: UseRowExtras<Row>;
  // The type's own reads of the choices its select filters offer (see
  // ContentFilter), called as a hook on every render of a list of the type.
  useFilterChoices?: UseFilterChoices;
  // How the type's units are shown grouped, when they can be. A list of the
  // type then opens grouped and offers the plain list of units beside it.
  groupBy?: ContentGroupBy<Row>;
  // The view of one unit that opens beside the list when the name of a unit is
  // chosen, held in the address of the list so that it survives a reload. A
  // type without it has rows that cannot be opened. The view draws its own
  // heading and its Close button.
  detail?: ComponentType<ContentDetailProps>;
  // What the Content tab says when it cannot list the type and when the latest
  // version holds none, in place of a plain wording.
  errorTitle?: MessageDescriptor;
  emptyTitle?: MessageDescriptor;
  emptyDescription?: MessageDescriptor;
}

// Declares a content type of one row shape as the descriptor holds it, with
// the row type erased: a descriptor lists content types of different shapes,
// and each list only ever receives the rows of its own entity.
export function contentType<Row extends { pulp_href: string }>(
  type: ContentTypeDef<Row>,
): ContentTypeDef {
  return type as unknown as ContentTypeDef;
}

// How a plugin's repositories take uploaded files. The Content tab offers an
// Upload action to a user who may modify the repository when the plugin
// declares one.
export interface UploadDef {
  // The id of the content type whose entity creates the units from files.
  contentType: string;
  // What the dialog asks for as the path of a file inside the repository:
  // `required-default-name` a path the user may change, which starts as the
  // file's name and may not be empty; `fixed-name` the file's name, shown and
  // not changeable; `none` nothing, because the server finds the path in the
  // file.
  relativePath: 'required-default-name' | 'fixed-name' | 'none';
  // The inputs the dialog adds above the file list: one text value each, sent
  // with every file. They start at the deployment's value for the plugin
  // (`UPLOAD_DEFAULTS` in the deployment configuration), else at the
  // field's fallback, and may not be left empty.
  fields?: UploadFieldDef[];
  // True when the plugin's fields take effect only if each file is created
  // together with its repository: every file then makes a repository version
  // of its own, for an administrator too, instead of all the files being
  // added in one version.
  oneVersionPerFile?: boolean;
}

// One text input of an upload dialog.
export interface UploadFieldDef {
  // The name of the field in the content create.
  name: string;
  label: MessageDescriptor;
  // A sentence under the input that says what the value means.
  help?: MessageDescriptor;
  // The value the input starts at when the deployment names none.
  fallback: string;
}

// One unit of content picked to be copied, with the row the list showed for it.
export interface CopyUnit {
  href: string;
  row: Record<string, unknown>;
}

// What a copy into a repository takes.
export interface CopyParams {
  // The repository version the content is taken from.
  sourceVersion: string;
  // The repository that gets the content.
  repository: string;
  content: readonly CopyUnit[];
  // True when the user may ask the server to do the copy itself; the plugin
  // falls back to changing the repository's content when the server refuses.
  serverCopy: boolean;
  signal?: AbortSignal;
}

// How a copy was started: the task, the way it went and whether the server
// refused the copy it was first asked for.
export interface CopyStarted {
  task: string;
  path: 'copy' | 'modify';
  refused: boolean;
}

// What a plugin's hint about a copy is given: the version the content is taken
// from, the units that are going to be copied, and the way to add one more.
export interface CopyHintProps {
  sourceVersion: string;
  selected: readonly CopyUnit[];
  onAdd: (unit: CopyUnit) => void;
}

// A plugin's way to copy content into one of its repositories from another.
export interface CopyDef {
  copy: (params: CopyParams) => Promise<CopyStarted>;
  // The name of the action, on the Content tab's button and the dialog.
  actionLabel: MessageDescriptor;
  // A sentence shown before the copy is started.
  note: MessageDescriptor;
  // What the task is called while it is followed, by the repository's name.
  taskLabel: (repositoryName: string) => MessageDescriptor;
  // Advice drawn before the copy is started, from the units that are going to
  // be copied. It never blocks the copy.
  hint?: ComponentType<CopyHintProps>;
}

export interface RepositoryKind<Row> {
  entity: AnyRepositoryEntity<Row>;
  // The rows of the Details tab, in order.
  detailRows: DetailRow<Row>[];
  fields?: FieldDef[];
  // What the create form holds for a field before the user touches it, by the
  // field's name and in the form's representation of the value (see
  // form-values). A field with no entry starts blank, as its kind says.
  createDefaults?: Record<string, unknown>;
  columns?: ColumnDef<Row>[];
  filters?: FilterDef[];
  tabs?: TabDef<Row>[];
  sync?: SyncDef<Row>;
  upload?: UploadDef;
  // Set when content is added to a repository by copying it from another one
  // instead of by changing its content directly.
  copy?: CopyDef;
}

export interface RemoteKind<Row> {
  entity: AnyRemoteEntity<Row>;
  // Whether the plugin's remotes have a download policy, which the form offers.
  policy?: boolean;
  detailRows?: DetailRow<Row>[];
  // The fields the plugin's remote form adds to the ones every remote has,
  // drawn after the download policy.
  fields?: FieldDef[];
  columns?: ColumnDef<Row>[];
  filters?: FilterDef[];
}

export interface DistributionKind<Row extends DistributionBase> {
  entity: AnyDistributionEntity<Row>;
  columns?: ColumnDef<Row>[];
  // The plugin gives each distribution its own content guard and refuses an
  // explicit choice, so the forms send no `content_guard` and say that the
  // server manages it instead of asking for a protection.
  guardManagedByServer?: boolean;
  // The client configuration shown on the distribution's page and on the
  // repository's Distributions tab, one entry per snippet, in order.
  snippets?: SnippetDef[];
  // Reads what the publication a distribution serves publishes, for the
  // snippets to write from; the answer reaches the builders as
  // `SnippetInput.facts` and is read once for each publication served.
  snippetFacts?: (
    served: ServedPublication,
    options: { signal?: AbortSignal },
  ) => Promise<unknown>;
}

// One kind of publication a plugin makes from a repository, offered by the
// publish dialog as a choice of type. A variant without `create` uses the
// kind's entity, and one without `options` the kind's options, with the kind's
// `adjust`. The first variant is the one the dialog opens with.
export interface PublicationVariant<
  Row extends RepositoryBase = RepositoryBase,
> {
  id: string;
  label: MessageDescriptor;
  // What the kind of publication is, shown under the choice while it is chosen.
  help?: MessageDescriptor;
  // Starts a publish of this kind and answers the address of its task, for a
  // kind that is made at another address than the kind's entity.
  create?: (body: PublishBody, options?: Options) => Promise<string>;
  options?: SyncOptionDef<Row>[];
  // Keeps the options of this variant in a combination the server accepts, as
  // `PublicationKind.adjust` does for the kind's options.
  adjust?: (
    values: Record<string, unknown>,
    changed: string,
  ) => Record<string, unknown>;
}

// The settings a publish dialog opens with, for a repository whose publication
// is to be repeated: the kind of publication and the value of each option. The
// dialog treats each value as the user's own choice, so it is sent.
export interface PublishPreset {
  // The variant of the kind; the first one when absent.
  variant?: string;
  values: Record<string, unknown>;
}

// A plugin that serves a repository through a publication. Absent for a plugin
// that has no publication endpoint.
export interface PublicationKind<Row extends RepositoryBase = RepositoryBase> {
  // Reads the publications that publication-bound distributions point at, to
  // find the repository each one serves.
  entity: PublicationEntity<PublicationBase>;
  // Whether a distribution serves the publication of its repository and not
  // the repository's latest version directly.
  servesFromPublication: boolean;
  // The name of the task that makes a publication, to show a publish by what it
  // is doing. Absent for a plugin that cannot publish from the screens.
  taskName?: string;
  // The columns the Publications tab shows after the version and the creation
  // time. They read what the plugin's own publication read answers with; a
  // publication that read does not return (a deb verbatim publication, which
  // has no such options) is drawn from the cross-plugin row alone. Absent for
  // a plugin whose publications have nothing to show.
  columns?: ColumnDef<PublicationBase>[];
  // The entity the columns read their rows from, for a plugin whose `entity`
  // lists through the cross-plugin endpoint and so answers without the options
  // of a publication. Absent: the columns read from `entity`.
  optionEntity?: PublicationEntity<PublicationBase>;
  // The options the publish dialog offers beyond what is published, in order.
  // The initial value of each is what the server would use when the option is
  // left out; only an option that differs from it is sent.
  options?: SyncOptionDef<Row>[];
  // Keeps the options in a combination the server accepts: called with the
  // values after the user changed the option named, it answers the values to
  // hold.
  adjust?: (
    values: Record<string, unknown>,
    changed: string,
  ) => Record<string, unknown>;
  // The kinds of publication the plugin makes, when it makes more than one; the
  // publish dialog then asks which. A plugin with none declared makes one kind.
  variants?: PublicationVariant<Row>[];
  // Reads the settings of the repository's newest publication, to repeat them:
  // the kind it was and its options. Answers null for a repository that has
  // none.
  lastSettings?: (
    repository: string,
    options?: Options,
  ) => Promise<PublishPreset | null>;
}

export interface PluginDescriptor<Row extends RepositoryBase = RepositoryBase> {
  // Absent for a plugin whose repositories have no screens on the framework (it
  // has distributions only).
  repository?: RepositoryKind<Row>;
  remote?: RemoteKind<RemoteBase>;
  distribution?: DistributionKind<DistributionBase>;
  publication?: PublicationKind<Row>;
  contentTypes?: ContentTypeDef[];
}

// What a plugin declares about its repositories. Only a screen of a plugin
// whose manifest lists repositories asks for it, so a plugin without the
// declaration is a mistake of the caller and never reaches a user.
export function repositoryOf<Row extends RepositoryBase>(
  descriptor: PluginDescriptor<Row>,
): RepositoryKind<Row> {
  if (!descriptor.repository) {
    throw new Error('The descriptor declares no repository');
  }

  return descriptor.repository;
}
