import { SigningServiceClient } from 'src/entities/core/signing-service/client';
import {
  isVerbatimPublicationHref,
  readPublication,
} from 'src/entities/deb/publication';
import { readRepositorySigning } from 'src/entities/deb/repository';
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

// Letters, digits and . _ + ~ / - : what a suite or component of a repository
// is written with. Anything else could end the line, the field or the word it is
// written into, so it is never written.
const SAFE_NAME = /^[A-Za-z0-9._+~/-]+$/;

export const isSafeName = (name: string): boolean => SAFE_NAME.test(name);

// The line that ends the heredoc a key is written with.
export const KEY_TERMINATOR = 'PULP_UI_KEY_END';

const KEY_BEGIN = '-----BEGIN PGP PUBLIC KEY BLOCK-----';
const KEY_END = '-----END PGP PUBLIC KEY BLOCK-----';
const KEY_BOUND = 65_536;

// The text of one armored public key block and nothing else, or null: no text
// around it, no second block, no control character, no line that starts with a
// dash inside it and none that would end the heredoc it is written with.
export function armoredKey(text: string | null | undefined): string | null {
  if (!text || text.length > KEY_BOUND) {
    return null;
  }
  const lines = text.replace(/\r?\n$/, '').split('\n');
  const inside = lines.slice(1, -1);

  return lines.length >= 2 &&
    lines[0] === KEY_BEGIN &&
    lines[lines.length - 1] === KEY_END &&
    inside.every(
      (line) =>
        /^[\x20-\x7e]*$/.test(line) &&
        !line.startsWith('-') &&
        line !== KEY_TERMINATOR,
    )
    ? lines.join('\n')
    : null;
}

// Keeps the names that can be written and replaces the others with null,
// counting them.
export function safeSuites(suites: readonly AptSuite[]): {
  suites: AptSuite[];
  dropped: number;
} {
  let dropped = 0;
  const keep = (name: string | null): string | null => {
    if (name !== null && isSafeName(name)) {
      return name;
    }
    dropped += 1;

    return null;
  };

  return {
    suites: suites.map((suite) => ({
      name: keep(suite.name),
      components: suite.components?.map(keep) ?? null,
    })),
    dropped,
  };
}

const PUBLICATION_FIELDS = [
  'repository_version',
  'simple',
  'structured',
  'signing_service',
  'layout',
  'repository',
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

// Whether the publication is signed, and the key that checks it. The
// publication signs with the service it names, else with the one of its
// repository (the repository the distribution serves from, or, for a
// distribution bound to one publication, the repository the publication was
// made from), else with a service of one release; with none of them it is
// unsigned. When the repository cannot be read nothing is said either way, and
// a key that cannot be read is left out: both only take away what the snippet
// could have written.
async function signingOf(
  publication: { signing_service?: string | null },
  repository: string | null,
  options?: { signal?: AbortSignal },
): Promise<Pick<AptFacts, 'signed' | 'keyText'>> {
  let services: string[];

  if (publication.signing_service) {
    services = [publication.signing_service];
  } else if (repository) {
    try {
      services = await readRepositorySigning(repository, options);
    } catch {
      return { signed: null, keyText: null };
    }
  } else {
    return { signed: null, keyText: null };
  }
  if (services.length === 0) {
    return { signed: false, keyText: null };
  }
  try {
    return {
      signed: true,
      keyText: armoredKey(
        await SigningServiceClient.publicKeyOf(services[0] as string, options),
      ),
    };
  } catch {
    return { signed: true, keyText: null };
  }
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
      ...safeSuites(suites.map((name) => ({ name, components: null }))),
      signed: null,
      keyText: null,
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

  return {
    ...safeSuites(suites),
    ...(await signingOf(
      publication,
      served.repository ?? publication.repository ?? null,
      options,
    )),
  };
}
