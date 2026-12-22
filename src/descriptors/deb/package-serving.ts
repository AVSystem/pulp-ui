import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { DebPackageDetail } from 'src/entities/deb/model';
import { packageInVersion } from 'src/entities/deb/package';
import {
  isVerbatimPublicationHref,
  readAptPublication,
} from 'src/entities/deb/publication';
import { releaseComponentsOfPackage } from 'src/entities/deb/structure';
import { versionNumberOf } from 'src/entities/href';
import type { DistributionBase } from 'src/entities/plugin/distribution';
import type { RepositoryBase } from 'src/entities/plugin/model';
import { useRepositoryPublications } from 'src/entities/plugin/publication';
import type { PluginDescriptor } from 'src/framework/descriptor';
import type { FrameworkPlugin } from 'src/framework/manifest';
import { servedPublication } from 'src/framework/serving/served-state';
import type { ServedDistribution } from 'src/framework/serving/use-served-distributions';
import { useServedDistributions } from 'src/framework/serving/use-served-distributions';
import { entryPointFor } from 'src/framework/snippets/entry-points';
import { readUrl } from 'src/framework/snippets/urls';
import { useSessionEnded } from 'src/session/session-events';
import { poolPath } from './pool-path';

// Where the file of one deb package is published by the distributions that
// serve its repository, and the address each one downloads it from. Everything
// is read from what the distribution serves, never from the package alone: the
// path the package carries is the one it had upstream, and the version the list
// shows need not be the version a distribution serves.

// Why a distribution gives no download link.
export type NoLinkReason =
  // nothing is published for it to serve
  | 'no-publication'
  // the user may not read what tells what it serves
  | 'cannot-check'
  // it serves by timestamp, which has no pool of its own to point into
  | 'by-timestamp'
  // it serves a verbatim publication, which republishes the files a sync
  // stored under their upstream paths
  | 'verbatim'
  // the version it serves does not hold the package
  | 'absent'
  // the version holds the package, but no release component publishes it
  | 'no-component'
  // the version has more release components than are read
  | 'too-many-components'
  // the publication or the package does not say enough to tell the path
  | 'unknown';

export type DistributionState =
  | { kind: 'loading' }
  | { kind: 'error'; retry: () => void }
  | { kind: 'none'; reason: NoLinkReason }
  // the pool paths of the package, which are the same file under each
  // component
  | { kind: 'published'; paths: string[] };

export interface DistributionServing {
  href: string;
  name: string;
  // Whether downloads need credentials. Only the server's own answer makes a
  // distribution public.
  guarded: boolean;
  // The address clients read the distribution at, or null when there is none
  // that can be linked to.
  url: string | null;
  state: DistributionState;
}

export type PackageServing =
  // the list the panel was opened from is not about one repository
  | { status: 'unscoped' }
  | { status: 'loading' }
  | { status: 'error'; retry: () => void }
  | { status: 'ready'; lines: DistributionServing[] };

export const UNSCOPED: PackageServing = { status: 'unscoped' };

// The screen the panel was opened from, as far as it knows the repository.
export interface ServingScope {
  plugin: FrameworkPlugin;
  descriptor: PluginDescriptor;
  repository: RepositoryBase;
}

// How long what a distribution serves of one package is taken as current.
const SERVING_STALE_MS = 30_000;

const PUBLICATION_FIELDS = ['layout', 'simple', 'repository_version'] as const;

// The answer of what one publication does with one package.
type Published =
  | { kind: 'none'; reason: NoLinkReason }
  | { kind: 'published'; paths: string[] };

// What the publication at `publication` does with the package: whether the
// version it was made from holds it, and the path it puts the file under in
// each component. A read that fails is thrown.
async function publishedPaths(
  pkg: DebPackageDetail,
  href: string,
  publication: string,
  options: { signal?: AbortSignal },
): Promise<Published> {
  if (isVerbatimPublicationHref(publication)) {
    return { kind: 'none', reason: 'verbatim' };
  }
  const facts = await readAptPublication(
    publication,
    PUBLICATION_FIELDS,
    options,
  );
  const version = facts.repository_version;
  if (!version || !pkg.relative_path) {
    return { kind: 'none', reason: 'unknown' };
  }
  if (!(await packageInVersion(href, version, options))) {
    return { kind: 'none', reason: 'absent' };
  }

  let components: string[];
  if (facts.simple) {
    components = ['all'];
  } else {
    const found = await releaseComponentsOfPackage(version, href, options);
    if (found === null) {
      return { kind: 'none', reason: 'too-many-components' };
    }
    components = found.map(({ component }) => component);
    if (components.length === 0) {
      return { kind: 'none', reason: 'no-component' };
    }
  }

  const paths = Array.from(
    new Set(
      components.flatMap((component) => {
        const path = poolPath(
          {
            package: pkg.package,
            source: pkg.source,
            sha256: pkg.sha256,
            relative_path: pkg.relative_path as string,
          },
          component,
          facts.layout,
        );

        return path === null ? [] : [path];
      }),
    ),
  ).sort();

  return paths.length > 0
    ? { kind: 'published', paths }
    : { kind: 'none', reason: 'unknown' };
}

// Only a web address can be linked to: a value of another scheme, which a
// tampered answer could carry, is never offered as a link.
const isWebAddress = (url: string): boolean => /^https?:\/\//i.test(url);

// The address clients read a distribution at: the deployment's entry point for
// it when it names one, the address the server reports otherwise, as the client
// configuration shows it.
function clientUrlOf(
  plugin: FrameworkPlugin,
  kind: NonNullable<PluginDescriptor['distribution']>,
  row: DistributionBase,
): string | null {
  const origin = window.location.origin;
  const entry = entryPointFor(plugin, row.base_path, origin);
  const url = kind.entity.clientUrlOf(row) ?? entry?.read ?? null;

  if (url === null) {
    return null;
  }
  const read = readUrl({
    name: row.name,
    basePath: row.base_path,
    url,
    guarded: row.content_guard !== null,
    entry,
    origin,
    repositoryName: null,
  });

  return isWebAddress(read) ? read : null;
}

// What one distribution does with the package, before anything is read: the
// publication it serves, or the reason it serves none that can be checked.
type Plan =
  { publication: string } | { reason: NoLinkReason } | { waiting: true };

function planOf(
  { row, served }: ServedDistribution,
  facts: ReturnType<typeof publicationFacts> | undefined,
): Plan {
  if (row.publication) {
    return { publication: row.publication };
  }
  switch (served.state) {
    case 'unbound':
    case 'no-publication':
      return { reason: 'no-publication' };
    case 'not-applicable':
      return { reason: 'by-timestamp' };
    case 'cannot-check':
      return { reason: 'cannot-check' };
    default:
  }
  if (!facts) {
    return { waiting: true };
  }
  const publication = servedPublication(row, facts);

  return publication
    ? { publication: publication.pulp_href }
    : { reason: 'no-publication' };
}

const publicationFacts = (
  rows: readonly {
    pulp_href: string;
    repository_version?: string | null;
    pulp_created?: string | null;
  }[],
) =>
  rows.map((row) => ({
    pulp_href: row.pulp_href,
    repository_version: row.repository_version,
    version: versionNumberOf(row.repository_version),
    created: row.pulp_created,
  }));

// The distributions that serve the repository the panel was opened from, each
// with where it publishes the package and the address it is downloaded from.
// The distributions and what they serve come from the same read every screen
// that shows where a repository is served shares; a distribution that is not
// bound to a publication of its own is resolved through the repository's
// publications, which that read shares as well. For each serving publication
// there is one read of the publication, one read of whether its version holds
// the package and, for a structured one, the release components of the package.
export function usePackageServing(
  scope: ServingScope,
  href: string,
  pkg: DebPackageDetail | undefined,
): PackageServing {
  const { plugin, descriptor, repository } = scope;
  const kind = descriptor.distribution as NonNullable<
    PluginDescriptor['distribution']
  >;
  const publicationKind = descriptor.publication as NonNullable<
    PluginDescriptor['publication']
  >;
  const { ended } = useSessionEnded();
  const serving = useServedDistributions({
    plugin,
    distribution: kind.entity,
    publication: publicationKind,
    repository,
  });
  const distributions = serving.distributions;
  const needsPublications =
    publicationKind.servesFromPublication &&
    (distributions ?? []).some(({ row }) => !row.publication);
  const publications = useRepositoryPublications(
    publicationKind.entity,
    repository.pulp_href,
    { enabled: needsPublications },
  );
  const facts = useMemo(
    () => (publications.data ? publicationFacts(publications.data) : undefined),
    [publications.data],
  );

  const plans = useMemo(
    () => (distributions ?? []).map((each) => planOf(each, facts)),
    [distributions, facts],
  );
  const reads = useQueries({
    queries: plans.map((plan) => ({
      queryKey: [
        'pulp',
        'deb',
        'package',
        'serving',
        href,
        'publication' in plan ? plan.publication : '',
      ] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        publishedPaths(
          pkg as DebPackageDetail,
          href,
          (plan as { publication: string }).publication,
          { signal },
        ),
      enabled: !ended && !!pkg && 'publication' in plan,
      staleTime: SERVING_STALE_MS,
    })),
  });

  if (serving.status === 'error') {
    return { status: 'error', retry: serving.retry };
  }
  if (needsPublications && publications.isError) {
    return { status: 'error', retry: () => void publications.refetch() };
  }
  if (!distributions || !pkg || (needsPublications && !facts)) {
    return { status: 'loading' };
  }

  return {
    status: 'ready',
    lines: distributions.map(({ row }, position) => {
      const plan = plans[position] as Plan;
      const read = reads[position];
      const state = ((): DistributionState => {
        if ('reason' in plan) {
          return { kind: 'none', reason: plan.reason };
        }
        if ('waiting' in plan || !read || read.isPending) {
          return { kind: 'loading' };
        }
        if (read.isError) {
          return { kind: 'error', retry: () => void read.refetch() };
        }

        return (read.data as Published).kind === 'published'
          ? {
              kind: 'published',
              paths: (read.data as { paths: string[] }).paths,
            }
          : {
              kind: 'none',
              reason: (read.data as { reason: NoLinkReason }).reason,
            };
      })();

      return {
        href: row.pulp_href,
        name: row.name,
        guarded: row.content_guard !== null,
        url: clientUrlOf(plugin, kind, row),
        state,
      };
    }),
  };
}
