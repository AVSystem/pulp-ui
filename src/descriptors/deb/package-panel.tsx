import { i18n } from '@lingui/core';
import type { MessageDescriptor } from '@lingui/core';
import { msg, t } from '@lingui/core/macro';
import {
  Button,
  Content,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  DrawerActions,
  DrawerCloseButton,
  DrawerHead,
  DrawerPanelBody,
  Skeleton,
  Title,
} from '@patternfly/react-core';
import { type ReactNode, useMemo } from 'react';
import { ListErrorState, PulpCopyButton, Spinner } from 'src/components';
import {
  type ArtifactSize,
  useArtifactSize,
} from 'src/entities/core/artifact/queries';
import type { DebPackageDetail } from 'src/entities/deb/model';
import { isDebPackageHref, readPackage } from 'src/entities/deb/package';
import { usePackageReleaseComponents } from 'src/entities/deb/queries';
import { RELEASE_COMPONENT_BOUND } from 'src/entities/deb/structure';
import type { ContentDetailProps } from 'src/framework/descriptor';
import { LabelChips } from 'src/framework/labels/label-chips';
import {
  TOKEN_PLACEHOLDER,
  USER_PLACEHOLDER,
} from 'src/framework/snippets/urls';
import { useSessionQuery } from 'src/query/use-session-query';
import { getHumanSize } from 'src/utilities/get-human-size';
import {
  isSessionEnd,
  requestErrorDescription,
  requestErrorStatus,
} from 'src/utilities/request-error';
import { shellQuote } from 'src/utilities/shell-quote';
import {
  type DistributionServing,
  type NoLinkReason,
  type PackageServing,
  type ServingScope,
  UNSCOPED,
  usePackageServing,
} from './package-serving';

// The side panel of one deb package: what the package itself carries, read
// once by its address, in the order of a control file.

// What a row of the panel is drawn from: the package and where the panel was
// opened from.
interface PanelContext {
  pkg: DebPackageDetail;
  href: string;
  version: string | null | undefined;
  section: ContentDetailProps['section'];
  // The size of the file of the package, when the user may read the artifact.
  size: ArtifactSize;
  // Where the distributions that serve the repository the panel was opened from
  // publish the package.
  serving: PackageServing;
}

// One row of the panel. A row whose value is empty, or that says it is not
// `shown`, is left out. A label that is a message is translated; the name of a
// control field is not.
interface PanelRow {
  id: string;
  label: string | MessageDescriptor;
  shown?: (context: PanelContext) => boolean;
  value: (context: PanelContext) => ReactNode;
}

// The fields of the control file after Package, Version and Architecture, by
// the name the server gives them, in the order a package's control file names
// them. The label is the field's name in the control file, which is the name
// Debian tools and documents know it by, so it is not translated.
const CONTROL_ROWS: readonly [keyof DebPackageDetail, string][] = [
  ['maintainer', 'Maintainer'],
  ['original_maintainer', 'Original-Maintainer'],
  ['installed_size', 'Installed-Size'],
  ['depends', 'Depends'],
  ['pre_depends', 'Pre-Depends'],
  ['recommends', 'Recommends'],
  ['suggests', 'Suggests'],
  ['enhances', 'Enhances'],
  ['breaks', 'Breaks'],
  ['conflicts', 'Conflicts'],
  ['provides', 'Provides'],
  ['replaces', 'Replaces'],
  ['section', 'Section'],
  ['priority', 'Priority'],
  ['essential', 'Essential'],
  ['build_essential', 'Build-Essential'],
  ['multi_arch', 'Multi-Arch'],
  ['source', 'Source'],
  ['built_using', 'Built-Using'],
  ['origin', 'Origin'],
  ['bugs', 'Bugs'],
  ['homepage', 'Homepage'],
  ['tag', 'Tag'],
  ['auto_built_package', 'Auto-Built-Package'],
  ['description', 'Description'],
];

const textOf = (pkg: DebPackageDetail, field: keyof DebPackageDetail) => {
  const value = pkg[field];

  return typeof value === 'string' && value !== '' ? value : null;
};

// The release components the package is in within the version the panel was
// opened from, one per line. Where a package sits is a property of the version,
// so it is read from the version's release components and not from the
// package. A failed read says so, with a button that reads again, in this row.
const ReleaseComponentsValue = ({ href, version }: PanelContext) => {
  const hrefs = useMemo(() => [href], [href]);
  const read = usePackageReleaseComponents(version, hrefs);

  if (read.state === 'loading') {
    return <Skeleton width='70%' />;
  }
  if (read.state === 'error') {
    return (
      <>
        {t`The release components of this version could not be read.`}{' '}
        <Button variant='link' isInline onClick={read.retry}>
          {t`Retry`}
        </Button>
      </>
    );
  }
  if (read.state === 'unsupported') {
    const bound = RELEASE_COMPONENT_BOUND;

    return (
      <>
        {t`Not loaded: more than ${bound} release components in this version`}
      </>
    );
  }
  const found = read.byHref.get(href) ?? [];
  if (found.length === 0) {
    return (
      <>
        {t`None`}
        <br />
        <Content component='small'>
          {t`A structured publication does not publish this package.`}
        </Content>
      </>
    );
  }

  return (
    <>
      {found
        .map(({ distribution, component }) => `${distribution}/${component}`)
        .sort()
        .join('\n')}
    </>
  );
};

// Every path under which the distributions publish the package, one per line.
const publishedPathsOf = ({ serving }: PanelContext): string[] =>
  serving.status === 'ready'
    ? Array.from(
        new Set(
          serving.lines.flatMap(({ state }) =>
            state.kind === 'published' ? state.paths : [],
          ),
        ),
      ).sort()
    : [];

// The address of a published path under the address a distribution is read at.
// Each segment is encoded, so a file name never changes the shape of the
// address.
const addressOf = (base: string, path: string): string =>
  `${base}${path.split('/').map(encodeURIComponent).join('/')}`;

// Why a distribution gives no link, in words for the person looking at the
// package.
const NO_LINK: Record<NoLinkReason, MessageDescriptor> = {
  'no-publication': msg`The distribution serves no publication`,
  'cannot-check': msg`What the distribution serves cannot be checked with your permissions`,
  'by-timestamp': msg`The distribution serves by timestamp, which has no download link here`,
  verbatim: msg`The distribution serves a verbatim publication`,
  absent: msg`The distribution serves a version without this package`,
  'no-component': msg`The distribution publishes this package in no release component`,
  'too-many-components': msg`The version the distribution serves has more release components than are read`,
  unknown: msg`No download path can be worked out for this package`,
};

// The line a command-line client uses to fetch a file of a guarded
// distribution. The account and the token are placeholders for the reader to
// replace: no credential is ever read or written here.
const curlLine = (address: string): string =>
  `curl -fsSLO -u ${shellQuote(`${USER_PLACEHOLDER}:${TOKEN_PLACEHOLDER}`)} ${shellQuote(address)}`;

// What one distribution gives for the package: a link to the file when it is
// published and the distribution is public; the address and a command with
// placeholders where credentials are needed, because the content app ignores
// the session and a plain link would fail; the reason there is none otherwise.
const DownloadLine = ({ line }: { line: DistributionServing }) => {
  const { state, url, guarded } = line;

  if (state.kind === 'loading') {
    return <Skeleton width='70%' />;
  }
  if (state.kind === 'error') {
    return (
      <>
        {t`What this distribution serves could not be read.`}{' '}
        <Button variant='link' isInline onClick={state.retry}>
          {t`Retry`}
        </Button>
      </>
    );
  }
  if (state.kind === 'none') {
    return <>{i18n._(NO_LINK[state.reason])}</>;
  }
  if (url === null) {
    return (
      <>{t`The server reports no address to download from for this distribution`}</>
    );
  }
  const path = state.paths[0] as string;
  const address = addressOf(url, path);

  if (!guarded) {
    return (
      <a href={address} download>
        {path.split('/').pop()}
      </a>
    );
  }

  return (
    <>
      <span>{address}</span> <PulpCopyButton text={address} />
      <br />
      <code>{curlLine(address)}</code>
    </>
  );
};

// The download link of the package: one line for each distribution that serves
// the repository.
const DownloadValue = ({ serving }: PanelContext) => {
  if (serving.status === 'unscoped') {
    return <>{t`Open the package from a repository to get a download link`}</>;
  }
  if (serving.status === 'loading') {
    return <Skeleton width='70%' />;
  }
  if (serving.status === 'error') {
    return (
      <>
        {t`The distributions of this repository could not be read.`}{' '}
        <Button variant='link' isInline onClick={serving.retry}>
          {t`Retry`}
        </Button>
      </>
    );
  }

  if (serving.lines.length === 0) {
    return <>{t`No distribution serves this repository`}</>;
  }
  const named = serving.lines.length > 1;

  return (
    <>
      {serving.lines.map((line) => (
        <div key={line.href} data-cy='DownloadLine'>
          {named ? <strong>{line.name}</strong> : null}
          {named ? <br /> : null}
          <DownloadLine line={line} />
        </div>
      ))}
    </>
  );
};

// The size of the file, in human units. The row is left out when the size is not
// available to the user (reading artifacts is a permission of its own), which is not a
// failure; any other failure shows in the row with a button that reads again.
const sizeOf = ({ size }: PanelContext): ReactNode => {
  switch (size.state) {
    case 'ready':
      return getHumanSize(size.size);
    case 'loading':
      return <Skeleton width='30%' />;
    case 'error':
      return (
        <>
          {t`The size could not be read.`}{' '}
          <Button variant='link' isInline onClick={size.retry}>
            {t`Retry`}
          </Button>
        </>
      );
    default:
      return null;
  }
};

const labelsOf = ({ pkg }: PanelContext) =>
  Object.keys(pkg.pulp_labels ?? {}).length > 0 ? (
    <LabelChips labels={pkg.pulp_labels} />
  ) : null;

// Every row of the panel, in the order it shows them. A control field is a row
// of its own that reads its text.
const PANEL_ROWS: readonly PanelRow[] = [
  { id: 'package', label: 'Package', value: ({ pkg }) => pkg.package },
  { id: 'version', label: 'Version', value: ({ pkg }) => pkg.version },
  {
    id: 'architecture',
    label: 'Architecture',
    value: ({ pkg }) => textOf(pkg, 'architecture'),
  },
  ...CONTROL_ROWS.map(([field, label]) => ({
    id: field,
    label,
    value: ({ pkg }: PanelContext) => textOf(pkg, field),
  })),
  {
    id: 'sha256',
    label: msg`SHA256`,
    value: ({ pkg }) => textOf(pkg, 'sha256'),
  },
  { id: 'size', label: msg`Size`, value: sizeOf },
  { id: 'labels', label: msg`Labels`, value: labelsOf },
  {
    // What a version removed is not in the version, and a list of every package
    // is not cut to a version: neither has a release component to show.
    id: 'release-component',
    label: msg`Release / component`,
    shown: ({ version, section }) => !!version && section !== 'removed',
    value: (context) => <ReleaseComponentsValue {...context} />,
  },
  // The path the package had where it came from.
  {
    id: 'upstream-path',
    label: msg`Upstream path`,
    value: ({ pkg }) => textOf(pkg, 'relative_path'),
  },
  {
    // The path a package has in the pool of a publication depends on the layout
    // of the publication and the component it is published in.
    id: 'published-path',
    label: msg`Published path`,
    shown: (context) => publishedPathsOf(context).length > 0,
    value: (context) => publishedPathsOf(context).join('\n'),
  },
  {
    id: 'download',
    label: msg`Download`,
    value: (context) => <DownloadValue {...context} />,
  },
];

// Control fields are written by whoever built the package. Every value is drawn
// as React text, never as markup, and keeps its line breaks.
const VALUE_STYLE = {
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
} as const;

const titleOf = (pkg: DebPackageDetail) =>
  pkg.architecture
    ? `${pkg.package} ${pkg.version} (${pkg.architecture})`
    : `${pkg.package} ${pkg.version}`;

// The panel's head: its heading and the button that closes it.
const PanelHead = ({ title, close }: { title: string; close: () => void }) => (
  <DrawerHead>
    <Title headingLevel='h2' size='xl'>
      {title}
    </Title>
    <DrawerActions>
      <DrawerCloseButton onClose={close} aria-label={t`Close`} />
    </DrawerActions>
  </DrawerHead>
);

// The panel of the package at `href`. An address that is not a deb package's is
// never requested; it and a package the server no longer has read as a package
// that no longer exists.
export function PackagePanel({
  href,
  version,
  section,
  repository,
  plugin,
  descriptor,
  close,
}: ContentDetailProps) {
  const known = isDebPackageHref(href);
  const query = useSessionQuery({
    queryKey: ['pulp', 'deb', 'package', 'read', href] as const,
    queryFn: ({ signal }) => readPackage(href, { signal }),
    enabled: known,
  });
  const gone = !known || requestErrorStatus(query.error) === 404;
  const pkg = query.data;

  if (gone) {
    return (
      <>
        <PanelHead title={t`Package`} close={close} />
        <DrawerPanelBody>
          <Content component='p'>{t`This package no longer exists`}</Content>
        </DrawerPanelBody>
      </>
    );
  }
  if (!pkg) {
    const failed =
      query.isError && !isSessionEnd(query.error) && !query.isFetching;

    return (
      <>
        <PanelHead title={t`Package`} close={close} />
        <DrawerPanelBody>
          {failed ? (
            <ListErrorState
              title={t`The package could not be displayed.`}
              message={requestErrorDescription(query.error)}
              onRetry={() => query.refetch()}
            />
          ) : (
            <Spinner size='lg' aria-label={t`Loading package`} />
          )}
        </DrawerPanelBody>
      </>
    );
  }

  const loaded = { pkg, href, version, section, close };

  // Where the package is published is read for the repository the list is about.
  // A list that is not about one has no distributions to ask.
  return repository &&
    plugin &&
    descriptor?.distribution &&
    descriptor.publication ? (
    <ScopedPanel {...loaded} scope={{ plugin, descriptor, repository }} />
  ) : (
    <LoadedPanel {...loaded} serving={UNSCOPED} />
  );
}

interface LoadedProps {
  pkg: DebPackageDetail;
  href: string;
  version: string | null | undefined;
  section: ContentDetailProps['section'];
  close: () => void;
}

// The panel of a package for a list that is about one repository: the
// distributions that serve it are read here, once, for every row that shows
// where the package is published.
const ScopedPanel = ({
  scope,
  ...loaded
}: LoadedProps & { scope: ServingScope }) => (
  <LoadedPanel
    {...loaded}
    serving={usePackageServing(scope, loaded.href, loaded.pkg)}
  />
);

// The panel of a package that was read: its head and every row it shows.
const LoadedPanel = ({
  pkg,
  href,
  version,
  section,
  close,
  serving,
}: LoadedProps & { serving: PackageServing }) => {
  const size = useArtifactSize(pkg.artifact);
  const context: PanelContext = { pkg, href, version, section, size, serving };

  return (
    <>
      <PanelHead title={titleOf(pkg)} close={close} />
      <DrawerPanelBody>
        <DescriptionList isHorizontal isCompact>
          {PANEL_ROWS.map(({ id, label, shown, value }) => {
            const drawn = shown && !shown(context) ? null : value(context);

            return drawn === null || drawn === undefined ? null : (
              <DescriptionListGroup key={id}>
                <DescriptionListTerm>
                  {typeof label === 'string' ? label : i18n._(label)}
                </DescriptionListTerm>
                <DescriptionListDescription>
                  <span style={VALUE_STYLE}>{drawn}</span>
                </DescriptionListDescription>
              </DescriptionListGroup>
            );
          })}
        </DescriptionList>
      </DrawerPanelBody>
    </>
  );
};
