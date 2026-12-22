import { runBounded } from 'src/entities/batch';
import { useSessionQuery } from 'src/query/use-session-query';
import type { ReleaseComponent } from './model';
import {
  RELEASE_COMPONENT_BOUND,
  packagesInReleaseComponent,
  releaseArchitecturesOfVersion,
  releaseComponentsOfVersion,
} from './structure';

export const debStructureKeys = {
  releaseComponents: (version: string) =>
    ['pulp', 'deb', 'release-component', 'list', version] as const,
  releaseArchitectures: (version: string) =>
    ['pulp', 'deb', 'release-architecture', 'list', version] as const,
  packageReleaseComponents: (version: string, hrefs: readonly string[]) =>
    [
      'pulp',
      'deb',
      'release-component',
      'of-packages',
      version,
      hrefs,
    ] as const,
};

// The content of a version never changes, so what is read of its structure is
// kept for a minute.
const STRUCTURE_STALE_MS = 60_000;

// How many packages reads of one page run at once.
const READ_CONCURRENCY = 4;

// The release components of a version, read once for the column that shows
// them and for the filter that offers them. A null version is the version of
// nothing: no request is sent. A failure is the query's error.
export function useReleaseComponents(version: string | null | undefined) {
  return useSessionQuery({
    queryKey: debStructureKeys.releaseComponents(version ?? ''),
    queryFn: ({ signal }) =>
      releaseComponentsOfVersion(version as string, { signal }),
    enabled: !!version,
    staleTime: STRUCTURE_STALE_MS,
  });
}

// The architectures the releases of a version list, read for the filter that
// offers them.
export function useReleaseArchitectures(version: string | null | undefined) {
  return useSessionQuery({
    queryKey: debStructureKeys.releaseArchitectures(version ?? ''),
    queryFn: ({ signal }) =>
      releaseArchitecturesOfVersion(version as string, { signal }),
    enabled: !!version,
    staleTime: STRUCTURE_STALE_MS,
  });
}

// Why a column of release components shows nothing: it has no version to ask
// about, or the version has more release components than are read.
export type ReleaseComponentsUnavailable = 'no-version' | 'too-many';

export interface PackageReleaseComponents {
  state: 'loading' | 'ready' | 'error' | 'unsupported';
  // For each package address of the page, the release components it is in.
  // A package that is in none has an entry with no release component.
  byHref: ReadonlyMap<string, readonly ReleaseComponent[]>;
  unavailable?: ReleaseComponentsUnavailable;
  // Reads again what failed: the version's release components when they could
  // not be read, the packages' otherwise. Of no use in any other state.
  retry: () => void;
}

const NOTHING: ReadonlyMap<string, readonly ReleaseComponent[]> = new Map();

// The release components each package of a page is in, within one version:
// one read of the version's release components and, for each of them, one read
// of which packages of the page it holds. Nothing is read per package, and a
// version with more than RELEASE_COMPONENT_BOUND release components is
// reported as unsupported with no further read. Every page has a read of its
// own, so the answer for another page is never shown for this one.
export function usePackageReleaseComponents(
  version: string | null | undefined,
  hrefs: readonly string[],
): PackageReleaseComponents {
  const components = useReleaseComponents(version);
  const tooMany =
    components.data !== undefined &&
    components.data.count > RELEASE_COMPONENT_BOUND;
  const wanted =
    !!version && components.data !== undefined && !tooMany && hrefs.length > 0;
  const found = useSessionQuery({
    queryKey: debStructureKeys.packageReleaseComponents(version ?? '', hrefs),
    queryFn: async ({ signal }) => {
      const releaseComponents = components.data?.results ?? [];
      const answers = await runBounded(
        releaseComponents,
        READ_CONCURRENCY,
        (releaseComponent) =>
          packagesInReleaseComponent(
            version as string,
            releaseComponent.pulp_href,
            hrefs,
            { signal },
          ),
      );
      const byHref = new Map<string, ReleaseComponent[]>(
        hrefs.map((href) => [href, []]),
      );
      answers.forEach((inside, position) => {
        for (const href of inside) {
          byHref
            .get(href)
            ?.push(releaseComponents[position] as ReleaseComponent);
        }
      });

      return byHref;
    },
    enabled: wanted,
    staleTime: STRUCTURE_STALE_MS,
  });

  const retry = () => {
    if (components.isError) {
      void components.refetch();
    } else {
      void found.refetch();
    }
  };

  if (!version) {
    return {
      state: 'unsupported',
      byHref: NOTHING,
      unavailable: 'no-version',
      retry,
    };
  }
  if (components.isError) {
    return { state: 'error', byHref: NOTHING, retry };
  }
  if (components.data === undefined) {
    return { state: 'loading', byHref: NOTHING, retry };
  }
  if (tooMany) {
    return {
      state: 'unsupported',
      byHref: NOTHING,
      unavailable: 'too-many',
      retry,
    };
  }
  if (hrefs.length === 0) {
    return { state: 'ready', byHref: NOTHING, retry };
  }
  if (found.isError) {
    return { state: 'error', byHref: NOTHING, retry };
  }

  return found.data
    ? { state: 'ready', byHref: found.data, retry }
    : { state: 'loading', byHref: NOTHING, retry };
}
