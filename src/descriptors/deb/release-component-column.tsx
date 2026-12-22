import { t } from '@lingui/core/macro';
import { Content, Skeleton } from '@patternfly/react-core';
import { useMemo } from 'react';
import type { ReleaseComponent } from 'src/entities/deb/model';
import { usePackageReleaseComponents } from 'src/entities/deb/queries';
import { RELEASE_COMPONENT_BOUND } from 'src/entities/deb/structure';
import type { RowExtra, RowExtras } from 'src/framework/detail/content-tab';
import type { VersionSection } from 'src/framework/detail/content-tab';

// The release and component each package of a page is in, as the list of a
// version shows them. Where a package sits is a property of the version, not of
// the package, so the column is read from the version's release components
// (see usePackageReleaseComponents) and is not offered where there is no
// version to ask.

// Why the column cannot be offered, in the words of the cell.
function unavailableText(
  unavailable: 'no-version' | 'too-many' | undefined,
  section: VersionSection | undefined,
): string {
  if (unavailable === 'too-many') {
    const bound = RELEASE_COMPONENT_BOUND;

    return t`Not loaded: more than ${bound} release components in this version`;
  }
  if (section === 'removed') {
    return t`Shown for the content a version holds`;
  }

  return t`Shown in a repository's Content tab`;
}

// The reads of the column for the rows of a page, in the shape a content list
// takes them.
export function useReleaseComponentExtras(
  rows: readonly { pulp_href: string }[],
  version: string | null | undefined,
  section: VersionSection | undefined,
): RowExtras {
  const hrefs = useMemo(() => rows.map(({ pulp_href }) => pulp_href), [rows]);
  // What a version removed is not in the version, so it has no release
  // component there.
  const read = usePackageReleaseComponents(
    section === 'removed' ? undefined : version,
    hrefs,
  );

  return {
    state: read.state,
    byHref: read.byHref,
    reason:
      read.state === 'unsupported'
        ? unavailableText(read.unavailable, section)
        : undefined,
  };
}

const labelOf = ({ distribution, component }: ReleaseComponent) =>
  `${distribution} / ${component}`;

// The cell of one package.
export const ReleaseComponentCell = ({ extra }: { extra: RowExtra }) => {
  if (extra.state === 'loading') {
    return <Skeleton width='70%' />;
  }
  if (extra.state === 'unsupported') {
    return <>{extra.reason}</>;
  }
  const found = extra.value as readonly ReleaseComponent[] | undefined;
  if (extra.state === 'error' || found === undefined) {
    return <>{t`Not loaded`}</>;
  }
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

  return <>{found.map(labelOf).sort().join(', ')}</>;
};
