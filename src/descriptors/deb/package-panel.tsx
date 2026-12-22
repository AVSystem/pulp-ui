import { t } from '@lingui/core/macro';
import {
  Content,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  DrawerActions,
  DrawerCloseButton,
  DrawerHead,
  DrawerPanelBody,
  Title,
} from '@patternfly/react-core';
import type { ReactNode } from 'react';
import { ListErrorState, Spinner } from 'src/components';
import type { DebPackageDetail } from 'src/entities/deb/model';
import { isDebPackageHref, readPackage } from 'src/entities/deb/package';
import type { ContentDetailProps } from 'src/framework/descriptor';
import { useSessionQuery } from 'src/query/use-session-query';
import {
  isSessionEnd,
  requestErrorDescription,
  requestErrorStatus,
} from 'src/utilities/request-error';

// The side panel of one deb package: what the package itself carries, read
// once by its address, in the order of a control file.

// What a row of the panel is drawn from.
interface PanelContext {
  pkg: DebPackageDetail;
}

// One row of the panel. A row whose value is empty is left out.
interface PanelRow {
  id: string;
  label: string;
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
export function PackagePanel({ href, close }: ContentDetailProps) {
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

  const context: PanelContext = { pkg };

  return (
    <>
      <PanelHead title={titleOf(pkg)} close={close} />
      <DrawerPanelBody>
        <DescriptionList isHorizontal isCompact>
          {PANEL_ROWS.map(({ id, label, value }) => {
            const shown = value(context);

            return shown === null || shown === undefined ? null : (
              <DescriptionListGroup key={id}>
                <DescriptionListTerm>{label}</DescriptionListTerm>
                <DescriptionListDescription>
                  <span style={VALUE_STYLE}>{shown}</span>
                </DescriptionListDescription>
              </DescriptionListGroup>
            );
          })}
        </DescriptionList>
      </DrawerPanelBody>
    </>
  );
}
