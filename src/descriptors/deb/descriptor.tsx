import { msg, t } from '@lingui/core/macro';
import { PulpCodeBlock } from 'src/components';
import { copyDebPackages } from 'src/entities/deb/copy';
import { debDistribution } from 'src/entities/deb/distribution';
import type {
  DebPackage,
  DebRemote,
  DebRepository,
} from 'src/entities/deb/model';
import { debPackage } from 'src/entities/deb/package';
import {
  createVerbatimPublication,
  debAptPublicationOptions,
  debPublication,
  lastPublicationSettings,
} from 'src/entities/deb/publication';
import { debRemote } from 'src/entities/deb/remote';
import { debRepository } from 'src/entities/deb/repository';
import type { RemoteBase } from 'src/entities/plugin/model';
import {
  type ColumnDef,
  type DetailRow,
  type FieldDef,
  type PluginDescriptor,
  contentType,
} from 'src/framework/descriptor';
import { contentTab } from 'src/framework/detail/content-tab';
import { distributionsTab } from 'src/framework/detail/distributions-tab';
import { publicationsTab } from 'src/framework/detail/publications-tab';
import { versionsTab } from 'src/framework/detail/versions-tab';
import {
  POLICY_ROW,
  REMOTE_FILTERS,
  remoteColumns,
} from 'src/framework/remote-columns';
import {
  REPOSITORY_FILTERS,
  repositoryColumns,
} from 'src/framework/repository-columns';
import { SigningServiceName } from 'src/framework/signing/signing-service-name';
import { aptFacts } from './apt-facts';
import { DependencyHint } from './dependency-hint';
import { useDebFilterChoices } from './filter-choices';
import { debPackageGroups } from './package-groups';
import { PackagePanel } from './package-panel';
import {
  ReleaseComponentCell,
  useReleaseComponentExtras,
} from './release-component-column';
import { Sha256Cell } from './sha256-cell';
import { debSnippets } from './snippets';

// What a deb remote holds beyond what every remote has, read from the loose
// shape of a remote the generic screens pass around.
const aptOf = (remote: RemoteBase) => remote as DebRemote;

const DISTRIBUTIONS_COLUMN: ColumnDef<RemoteBase> = {
  id: 'distributions',
  label: msg`Distributions`,
  fields: ['distributions'],
  render: (remote) => aptOf(remote).distributions || '---',
};

// The address of a verbatim publication, as against an apt one.
const VERBATIM = /\/publications\/deb\/verbatim\//;

const enabled = (value: boolean | null | undefined) =>
  value ? t`Enabled` : t`Disabled`;

// Whether a repository has a service for some release of its own.
const hasReleaseServices = (repository: DebRepository) =>
  Object.keys(repository.signing_service_release_overrides ?? {}).length > 0;

// The apt rows of a remote's Details: what it syncs, what else it takes and the
// key that signed the release. The suites are required by the server, the
// components and architectures default to everything the release offers.
const REMOTE_ROWS: DetailRow<RemoteBase>[] = [
  POLICY_ROW,
  {
    id: 'distributions',
    label: msg`Distributions`,
    render: (remote) => aptOf(remote).distributions || t`None`,
  },
  {
    id: 'components',
    label: msg`Components`,
    render: (remote) => aptOf(remote).components || t`All`,
  },
  {
    id: 'architectures',
    label: msg`Architectures`,
    render: (remote) => aptOf(remote).architectures || t`All`,
  },
  {
    id: 'sync-sources',
    label: msg`Sync sources`,
    render: (remote) => enabled(aptOf(remote).sync_sources),
  },
  {
    id: 'sync-udebs',
    label: msg`Sync installer packages`,
    render: (remote) => enabled(aptOf(remote).sync_udebs),
  },
  {
    id: 'sync-installer',
    label: msg`Sync installer files`,
    render: (remote) => enabled(aptOf(remote).sync_installer),
  },
  {
    id: 'gpgkey',
    label: msg`GPG key`,
    render: (remote) =>
      aptOf(remote).gpgkey ? (
        <PulpCodeBlock
          code={aptOf(remote).gpgkey as string}
          filename={`${remote.name}-gpgkey`}
        />
      ) : (
        t`None`
      ),
  },
];

// The apt fields of a remote's form, drawn after the download policy. The
// suites are required: a remote with none to sync is refused rather than
// syncing everything. The key is a text that is typed, pasted or taken from a
// file, as a certificate is.
const REMOTE_FIELDS: FieldDef[] = [
  {
    name: 'distributions',
    label: msg`Distributions`,
    kind: 'text',
    required: true,
    help: msg`Whitespace separated list of distributions (also known as suites) to sync, for example "bookworm bookworm-updates".`,
  },
  {
    name: 'components',
    label: msg`Components`,
    kind: 'text',
    help: msg`Whitespace separated list of components to sync, for example "main contrib". If none are supplied, all that are available will be synchronized.`,
  },
  {
    name: 'architectures',
    label: msg`Architectures`,
    kind: 'text',
    help: msg`Whitespace separated list of architectures to sync, for example "amd64 arm64". If none are supplied, all that are available will be synchronized.`,
  },
  {
    name: 'gpgkey',
    label: msg`GPG key`,
    kind: 'certificate',
    help: msg`An armoured public key. When set, the signature on the upstream Release file is verified on every sync, which is what makes syncing over plain HTTP safe.`,
  },
  {
    name: 'sync_sources',
    label: msg`Sync sources`,
    kind: 'boolean',
    boxLabel: msg`Source packages will be synchronized`,
  },
  {
    name: 'sync_udebs',
    label: msg`Sync installer packages`,
    kind: 'boolean',
    boxLabel: msg`Installer packages will be synchronized`,
  },
  {
    name: 'sync_installer',
    label: msg`Sync installer files`,
    kind: 'boolean',
    boxLabel: msg`Installer files will be synchronized`,
  },
];

// The remote list: the name and the URL, then the suites each remote syncs,
// then what every remote list shows.
const [NAME_COLUMN, URL_COLUMN, ...OTHER_COLUMNS] = remoteColumns('deb', {
  policy: true,
});

// The deb plugin's repositories and remotes as the framework reads them. The
// descriptor and what it imports are one chunk that loads when a deb screen is
// first shown.
const descriptor: PluginDescriptor<DebRepository> = {
  repository: {
    entity: debRepository,
    detailRows: [
      {
        id: 'retain-repo-versions',
        label: msg`Retained version count`,
        render: (repository) => repository.retain_repo_versions ?? t`All`,
      },
      {
        id: 'autopublish',
        label: msg`Autopublish`,
        render: (repository) => enabled(repository.autopublish),
      },
      {
        id: 'publish-upstream-release-fields',
        label: msg`Publish upstream release fields`,
        render: (repository) =>
          enabled(repository.publish_upstream_release_fields),
      },
      {
        id: 'signing-service',
        label: msg`Signing service`,
        render: (repository) => (
          <SigningServiceName href={repository.signing_service} />
        ),
      },
      {
        id: 'signing-service-release-overrides',
        label: msg`Signing service per release`,
        // A release that has a service of its own is signed by it instead of
        // the repository's; most repositories have none, and for them the row
        // would only say that nothing is set.
        isShown: hasReleaseServices,
        render: (repository) => (
          <>
            {Object.entries(
              repository.signing_service_release_overrides ?? {},
            ).map(([release, href]) => (
              <div key={release}>
                {release}: <SigningServiceName href={href} />
              </div>
            ))}
          </>
        ),
      },
    ],
    fields: [
      {
        name: 'autopublish',
        label: msg`Autopublish`,
        kind: 'boolean',
        boxLabel: msg`Publish new versions automatically`,
        help: msg`Create a publication for every new repository version, so distributions pointing at this repository always serve the latest content.`,
      },
      {
        name: 'publish_upstream_release_fields',
        label: msg`Publish upstream release fields`,
        kind: 'boolean',
        boxLabel: msg`Publish the release fields of the upstream repository`,
        help: msg`Take the version, origin, label and description of the Release file from the upstream repository that was synced, instead of values of Pulp's own.`,
      },
      {
        name: 'signing_service',
        label: msg`Signing service`,
        kind: 'signing-service',
        help: msg`The service that signs the Release files of a publication unless the publish dialog picks another. Only a service registered for apt Release files is accepted.`,
      },
    ],
    // A new repository does not publish by itself and publishes the upstream
    // release fields, which is what the server does when it is told nothing.
    createDefaults: {
      autopublish: false,
      publish_upstream_release_fields: true,
    },
    tabs: [
      versionsTab<DebRepository>(),
      contentTab<DebRepository>(),
      publicationsTab<DebRepository>(),
      distributionsTab<DebRepository>(),
    ],
    // Packages come from another repository of the plugin. The note says what
    // the copy leaves out: the server does not solve dependencies.
    copy: {
      actionLabel: msg`Add packages from another repository`,
      note: msg`Dependencies are not copied: select the packages they need yourself.`,
      taskLabel: (name) => msg`Copy of packages to ${name}`,
      hint: DependencyHint,
      copy: ({ content, ...rest }) =>
        copyDebPackages({
          ...rest,
          packages: content.map(({ href, row }) => ({
            href,
            architecture:
              typeof row.architecture === 'string' ? row.architecture : null,
          })),
          modify: (href, body, options) =>
            debRepository.modify
              ? debRepository.modify(href, body, options)
              : Promise.reject(new Error('The repository cannot be changed')),
        }),
    },
    sync: {
      taskName: 'pulp_deb.app.tasks.synchronizing.synchronize',
      options: [
        {
          name: 'mirror',
          label: msg`Mirror`,
          kind: 'boolean',
          boxLabel: msg`Content not present in remote repository will be removed from the local repository`,
          help: msg`If selected, all content that is not present in the remote repository will be removed from the local repository; otherwise, sync will add missing content.`,
          // A mirror sync deletes the local content the remote no longer has,
          // so it is a choice to opt into and never starts on.
          initial: () => false,
        },
        {
          name: 'optimize',
          label: msg`Optimize`,
          kind: 'boolean',
          boxLabel: msg`Only perform the sync if changes are reported by the remote server.`,
          help: msg`Only perform the sync if changes are reported by the remote server. To force a sync to happen, deselect this option.`,
          initial: () => true,
        },
      ],
    },
    // A package needs no path from the user: the server names it from the
    // package. It does need the release and component it belongs to, and the
    // server records them only when the package is created together with its
    // repository, so each package makes a version of its own.
    upload: {
      contentType: 'deb.package',
      relativePath: 'none',
      fields: [
        {
          name: 'distribution',
          label: msg`Distribution`,
          help: msg`The release, also called suite, the package is published in.`,
          fallback: 'stable',
        },
        {
          name: 'component',
          label: msg`Component`,
          help: msg`The section of the release the package belongs to.`,
          fallback: 'main',
        },
      ],
      oneVersionPerFile: true,
    },
    filters: REPOSITORY_FILTERS,
    columns: repositoryColumns<DebRepository>('deb'),
  },
  remote: {
    entity: debRemote,
    policy: true,
    columns: [NAME_COLUMN, URL_COLUMN, DISTRIBUTIONS_COLUMN, ...OTHER_COLUMNS],
    filters: REMOTE_FILTERS,
    detailRows: REMOTE_ROWS,
    fields: REMOTE_FIELDS,
  },
  contentTypes: [
    contentType<DebPackage>({
      id: 'deb.package',
      label: msg`Packages`,
      pulpType: 'deb.package',
      entity: debPackage,
      fields: ['package', 'version', 'architecture', 'sha256', 'pulp_href'],
      columns: [
        {
          id: 'package',
          label: msg`Package`,
          sortField: 'package',
          render: ({ package: name }) => name,
        },
        {
          id: 'version',
          label: msg`Version`,
          render: ({ version }) => version,
        },
        {
          id: 'architecture',
          label: msg`Architecture`,
          sortField: 'architecture',
          render: ({ architecture }) => architecture || '---',
        },
        {
          id: 'release-component',
          label: msg`Release / component`,
          render: (_row, extra) => <ReleaseComponentCell extra={extra} />,
        },
        {
          id: 'sha256',
          label: msg`SHA256`,
          render: ({ sha256 }) => <Sha256Cell value={sha256} />,
        },
      ],
      // The release / component is chosen from the version's own and sent
      // together with the version, as the server takes it; it belongs to a
      // version, so a list of all packages has none.
      filters: [
        { param: 'package__contains', label: msg`Package name` },
        { param: 'version', label: msg`Version` },
        { param: 'architecture', label: msg`Architecture`, kind: 'select' },
        {
          param: 'release_component',
          label: msg`Release / component`,
          kind: 'select',
          needsVersion: true,
          toRequest: (value, version) => `${value},${version}`,
        },
        { param: 'sha256', label: msg`SHA256` },
      ],
      defaultSort: 'package',
      useRowExtras: useReleaseComponentExtras,
      useFilterChoices: useDebFilterChoices,
      groupBy: debPackageGroups,
      detail: PackagePanel,
      nameOf: ({ package: name, version, architecture }) =>
        `${name} ${version} ${architecture || ''}`.trim(),
      errorTitle: msg`Packages could not be displayed.`,
      emptyTitle: msg`No packages in the latest version`,
      emptyDescription: msg`Sync this repository or add packages to it.`,
    }),
  ],
  distribution: {
    entity: debDistribution,
    snippets: debSnippets,
    snippetFacts: aptFacts,
  },
  publication: {
    entity: debPublication,
    optionEntity: debAptPublicationOptions,
    servesFromPublication: true,
    taskName: 'pulp_deb.app.tasks.publishing.publish',
    // A repository has apt and verbatim publications; the type is told by the
    // address, and the modes are those of an apt publication, which only the
    // apt read has.
    columns: [
      {
        id: 'type',
        label: msg`Type`,
        render: ({ pulp_href }) =>
          VERBATIM.test(pulp_href) ? t`Verbatim` : t`Apt`,
      },
      {
        id: 'simple',
        label: msg`Simple`,
        render: ({ simple }) =>
          typeof simple === 'boolean'
            ? simple
              ? t`Yes`
              : t`No`
            : t`Not applicable`,
      },
      {
        id: 'structured',
        label: msg`Structured`,
        render: ({ structured }) =>
          typeof structured === 'boolean'
            ? structured
              ? t`Yes`
              : t`No`
            : t`Not applicable`,
      },
      // What signed the publication: a verbatim publication republishes the
      // upstream release files and signs nothing, and an apt publication made
      // without a named service never recorded the one that signed it.
      {
        id: 'signing',
        label: msg`Signing service`,
        fields: ['signing_service'],
        render: (publication) =>
          VERBATIM.test(publication.pulp_href) ? (
            t`Not applicable`
          ) : (
            <SigningServiceName
              href={publication.signing_service as string | null | undefined}
              none={t`Not recorded`}
            />
          ),
      },
    ],
    // An apt publication is made by this plugin's own entity and takes the
    // options below. A verbatim publication republishes the release files as a
    // sync stored them, so it takes no option: nothing is signed and no mode
    // applies.
    lastSettings: lastPublicationSettings,
    variants: [
      { id: 'apt', label: msg`Apt` },
      {
        id: 'verbatim',
        label: msg`Verbatim`,
        help: msg`A verbatim publication republishes the upstream release files exactly as the repository holds them from a sync. Nothing is signed here and no publishing mode applies.`,
        create: createVerbatimPublication,
        options: [],
      },
    ],
    // The two modes are what the server uses when it is told nothing: it
    // refuses a publication that has neither.
    options: [
      {
        name: 'simple',
        label: msg`Simple publishing`,
        kind: 'boolean',
        boxLabel: msg`Put every package in one release component`,
        help: msg`Publish a flat layout where all packages are in a single release component.`,
        initial: () => false,
      },
      {
        name: 'structured',
        label: msg`Structured publishing`,
        kind: 'boolean',
        boxLabel: msg`Publish the release components and architectures of the repository`,
        help: msg`Publish the release components and architectures that the packages of the repository declare. At least one of the two modes stays on.`,
        initial: () => true,
      },
      // Where package files go under pool/: the server's own layout is by
      // package name, and it is sent only when another is chosen.
      {
        name: 'layout',
        label: msg`Layout`,
        kind: 'select',
        options: [
          { value: 'nested_alphabetically', label: msg`By name` },
          { value: 'nested_by_digest', label: msg`By digest` },
          { value: 'nested_by_both', label: msg`By name and by digest` },
        ],
        help: msg`Where the package files go under pool/: in a directory named after the package, in one named after the start of their checksum, or in both.`,
        initial: () => 'nested_alphabetically',
      },
      {
        name: 'publish_legacy_release_files',
        label: msg`Legacy release files`,
        kind: 'boolean',
        boxLabel: msg`Publish a Release file for each component and architecture`,
        help: msg`Publish the per-component and per-architecture Release files that old apt clients read. Current clients do not need them.`,
        initial: () => false,
      },
      // The publication has no default of its own for these: the server takes
      // them from nowhere when they are left out, so the choice starts at the
      // repository's setting and is always sent, which records it with the
      // publication.
      {
        name: 'publish_upstream_release_fields',
        label: msg`Upstream release fields`,
        kind: 'boolean',
        boxLabel: msg`Publish the release fields of the upstream repository`,
        help: msg`Take the version, origin, label and description of the Release file from the upstream repository that was synced, instead of values of Pulp's own.`,
        initial: () => true,
        start: (repository) =>
          repository.publish_upstream_release_fields ?? true,
        alwaysSend: true,
      },
      // The server signs a publication that names no service with the
      // repository's own, so no service sent would still sign: the choice
      // starts at the repository's service and is always sent, which is also
      // what records the signer with the publication.
      {
        name: 'signing_service',
        label: msg`Signing service`,
        kind: 'signing-service',
        help: msg`The service that signs the Release files of this publication.`,
        initial: () => null,
        start: (repository) => repository.signing_service ?? null,
        alwaysSend: true,
        // Unsigned is a result only where nothing would sign: the server signs
        // with the repository's service, or with the service of a release,
        // whenever the publication names none.
        allowNone: (repository) =>
          !repository.signing_service && !hasReleaseServices(repository),
        note: (value, repository) => {
          if (value) {
            return value === repository.signing_service
              ? t`The signing service of the repository signs this publication unless you pick another.`
              : null;
          }

          return hasReleaseServices(repository)
            ? t`The signing services of individual releases sign this publication unless you pick another service.`
            : t`This publication will be unsigned. apt refuses an unsigned repository unless the client marks the source as trusted, which turns off the check that packages come from this repository.`;
        },
      },
    ],
    // Turning one mode off while the other is off turns the other on, so the
    // server is never sent a publication with neither.
    adjust: (values, changed) =>
      values.simple === false && values.structured === false
        ? { ...values, [changed === 'simple' ? 'structured' : 'simple']: true }
        : values,
  },
};

export default descriptor;
