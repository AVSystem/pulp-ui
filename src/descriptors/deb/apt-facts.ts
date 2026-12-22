import {
  isVerbatimPublicationHref,
  readPublication,
} from 'src/entities/deb/publication';
import {
  releaseComponentsOfVersion,
  releaseFileDistributionsOfVersion,
} from 'src/entities/deb/structure';
import type { ServedPublication } from 'src/framework/descriptor';

// A suite an apt client can ask the distribution for, with the components it
// holds. A name that cannot be written safely is null (the snippet shows its
// placeholder); components are null when they are not known (a verbatim
// publication republishes release files without saying which components they
// list) and empty when the suite holds none.
export interface AptSuite {
  name: string | null;
  components: (string | null)[] | null;
}

// What the publication a distribution serves publishes, as the apt snippet
// needs it.
export interface AptFacts {
  suites: AptSuite[];
  // Whether the repository is signed: null when that cannot be told.
  signed: boolean | null;
  // The armored public key of the signing service, when it may be read and is
  // one armored block; null otherwise.
  keyText: string | null;
  // How many suite or component names were left out as unsafe to write.
  dropped: number;
}

// The suite a simple publication publishes under, and its one component.
const SIMPLE_SUITE = 'default';
const SIMPLE_COMPONENT = 'all';

const PUBLICATION_FIELDS = [
  'repository_version',
  'simple',
  'structured',
  'signing_service',
  'layout',
] as const;

// The suites of a structured publication: each release of the version with the
// components it lists, in the order the server answers them.
async function structuredSuites(
  version: string,
  options?: { signal?: AbortSignal },
): Promise<AptSuite[]> {
  const page = await releaseComponentsOfVersion(version, options);
  const byRelease = new Map<string, string[]>();

  for (const { distribution, component } of page.results) {
    byRelease.set(distribution, [
      ...(byRelease.get(distribution) ?? []),
      component,
    ]);
  }

  return Array.from(byRelease, ([name, components]) => ({ name, components }));
}

// Reads what the publication that is served publishes: its suites and
// components. A failed read is thrown.
export async function aptFacts(
  served: ServedPublication,
  options?: { signal?: AbortSignal },
): Promise<AptFacts> {
  if (isVerbatimPublicationHref(served.publication)) {
    const version =
      served.repositoryVersion ??
      (
        await readPublication(
          served.publication,
          ['repository_version'],
          options,
        )
      ).repository_version;
    const suites = version
      ? await releaseFileDistributionsOfVersion(version, options)
      : [];

    return {
      suites: suites.map((name) => ({ name, components: null })),
      signed: null,
      keyText: null,
      dropped: 0,
    };
  }

  const publication = await readPublication(
    served.publication,
    PUBLICATION_FIELDS,
    options,
  );
  const version = publication.repository_version ?? served.repositoryVersion;
  const suites: AptSuite[] = [];

  if (publication.structured && version) {
    const structured = await structuredSuites(version, options);
    suites.push(
      ...(structured.length > 0
        ? structured
        : [{ name: SIMPLE_SUITE, components: [] }]),
    );
  }
  if (publication.simple) {
    suites.push({ name: SIMPLE_SUITE, components: [SIMPLE_COMPONENT] });
  }

  return { suites, signed: null, keyText: null, dropped: 0 };
}
