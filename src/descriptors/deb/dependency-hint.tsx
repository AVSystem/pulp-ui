import { plural, t } from '@lingui/core/macro';
import { Checkbox, Content } from '@patternfly/react-core';
import { useState } from 'react';
import { Alert, Spinner } from 'src/components';
import { runBounded } from 'src/entities/batch';
import { packagesNamedInVersion, readPackage } from 'src/entities/deb/package';
import type { CopyHintProps } from 'src/framework/descriptor';
import { useSessionQuery } from 'src/query/use-session-query';
import { isSessionEnd, requestErrorText } from 'src/utilities/request-error';
import { dependencyNames } from './dependency-names';

// The most dependency names the hint looks for in the source version.
const MAX_NAMES = 200;

// How many selected packages are read at once.
const READS_AT_ONCE = 4;

const HINT_STALE_MS = 60_000;

const textOf = (value: unknown) => (typeof value === 'string' ? value : '');

// The name, version and architecture of a package as the hint writes them.
const labelOf = (row: Record<string, unknown>) =>
  `${textOf(row.package)} ${textOf(row.version)} (${textOf(row.architecture)})`;

// Advice drawn before packages are copied: the names in Depends and
// Pre-Depends of the selected packages that the selection leaves out, with the
// packages of the source version that carry them, each with a box to copy it
// too. It matches names only. It does not choose between alternatives, compare
// versions or follow the dependencies of what it offers: the user decides, and
// copying never waits for it.
export const DependencyHint = ({
  sourceVersion,
  selected,
  onAdd,
}: CopyHintProps) => {
  // What the user chose to copy too, by address.
  const [added, setAdded] = useState<Map<string, string>>(new Map());
  const hrefs = selected.map(({ href }) => href);
  const selectedNames = new Set(
    selected.map(({ row }) => textOf(row.package)).filter(Boolean),
  );

  const wanted = useSessionQuery({
    queryKey: ['pulp', 'deb', 'dependency-hint', 'names', ...hrefs],
    queryFn: async ({ signal }) => {
      const details = await runBounded(hrefs, READS_AT_ONCE, (href) =>
        readPackage(href, { signal }),
      );
      return Array.from(
        new Set(
          details.flatMap((detail) => [
            ...dependencyNames(detail.depends),
            ...dependencyNames(detail.pre_depends),
          ]),
        ),
      );
    },
    enabled: hrefs.length > 0,
    staleTime: HINT_STALE_MS,
    retry: false,
  });

  const candidates = (wanted.data ?? []).filter(
    (name) => !selectedNames.has(name),
  );
  const checked = candidates.slice(0, MAX_NAMES);
  const skipped = candidates.length - checked.length;

  const found = useSessionQuery({
    queryKey: [
      'pulp',
      'deb',
      'dependency-hint',
      'in-version',
      sourceVersion,
      ...checked,
    ],
    queryFn: ({ signal }) =>
      packagesNamedInVersion(sourceVersion, checked, { signal }),
    enabled: wanted.isSuccess && checked.length > 0,
    staleTime: HINT_STALE_MS,
    retry: false,
  });

  if (hrefs.length === 0) {
    return null;
  }

  const failure = [wanted, found].find(
    (query) => query.isError && !query.isFetching && !isSessionEnd(query.error),
  );
  if (failure) {
    return (
      <Alert
        isInline
        variant='warning'
        title={t`The dependency hint is not available`}
      >
        {t`Copying does not depend on it. Select the packages the copy needs yourself. ${requestErrorText(failure.error)}`}
      </Alert>
    );
  }
  const waiting = wanted.isPending || (checked.length > 0 && found.isPending);
  if (waiting) {
    return (
      <Content component='p'>
        <Spinner size='sm' />{' '}
        {t`Looking for dependencies of the selected packages.`}
      </Content>
    );
  }

  const packages = found.data?.packages ?? [];
  const incomplete = found.data !== undefined && !found.data.complete;
  const rows = packages.filter(({ pulp_href: href }) => !hrefs.includes(href));
  const holding = new Set(packages.map(({ package: name }) => name));
  // A name is absent only when every package of the names was read.
  const absent = incomplete
    ? 0
    : checked.filter((name) => !holding.has(name)).length;
  if (
    rows.length === 0 &&
    absent === 0 &&
    skipped === 0 &&
    added.size === 0 &&
    !incomplete
  ) {
    return null;
  }

  return (
    <Alert
      isInline
      variant='info'
      title={t`Dependencies of the selected packages (advice only)`}
    >
      <Content component='p'>
        {t`The names in Depends and Pre-Depends of the selected packages. Dependencies are not selected for you: tick the ones to copy too.`}
      </Content>
      {rows.length > 0 ? (
        <ul>
          {rows.map((each) => {
            const label = labelOf(each);
            return (
              <li key={each.pulp_href}>
                <span>{label}</span>{' '}
                <Checkbox
                  id={`dependency-${each.pulp_href}`}
                  label={t`Copy it too`}
                  aria-label={t`Copy it too: ${label}`}
                  isChecked={false}
                  onChange={() => {
                    setAdded((now) => new Map(now).set(each.pulp_href, label));
                    onAdd({
                      href: each.pulp_href,
                      row: each as Record<string, unknown>,
                    });
                  }}
                />
              </li>
            );
          })}
        </ul>
      ) : null}
      {added.size > 0 ? (
        <Content component='p'>
          {t`Also copied: ${Array.from(added.values()).join(', ')}`}
        </Content>
      ) : null}
      {incomplete ? (
        <Content component='p'>
          {t`The check of this version was incomplete: more packages carry these names than could be read. The list may miss some, and no name is reported as absent.`}
        </Content>
      ) : null}
      {absent > 0 ? (
        <Content component='p'>
          {plural(absent, {
            one: '# name is not in this version.',
            other: '# names are not in this version.',
          })}
        </Content>
      ) : null}
      {skipped > 0 ? (
        <Content component='p'>
          {plural(skipped, {
            one: `# name was not checked: the hint looks for at most ${MAX_NAMES} names.`,
            other: `# names were not checked: the hint looks for at most ${MAX_NAMES} names.`,
          })}
        </Content>
      ) : null}
    </Alert>
  );
};
