import { contentDebPackageReleaseComponentsList } from '@pulp-ui/sdk/deb/content-package-release-components';
import {
  contentDebPackagesList,
  getContentDebPackagesListUrl,
} from '@pulp-ui/sdk/deb/content-packages';
import { contentDebReleaseArchitecturesList } from '@pulp-ui/sdk/deb/content-release-architectures';
import {
  contentDebReleaseComponentsList,
  getContentDebReleaseComponentsListUrl,
} from '@pulp-ui/sdk/deb/content-release-components';
import { contentDebReleaseFilesList } from '@pulp-ui/sdk/deb/content-release-files';
import { contentDebReleasesList } from '@pulp-ui/sdk/deb/content-releases';
import { z } from 'zod';
import { chunkByUrl, runBounded } from 'src/entities/batch';
import { type Page, pageSchemaOf } from 'src/entities/plugin/model';
import { type Options, asParams } from 'src/entities/plugin/request';
import { parseResponse } from 'src/entities/response-shape';
import {
  type ReleaseArchitecture,
  type ReleaseComponent,
  packageHrefPageSchema,
  packageReleaseComponentPageSchema,
  releaseArchitecturePageSchema,
  releaseComponentPageSchema,
  releasePageSchema,
} from './model';

// How the packages of a repository version sit in its releases: a package is
// in a release component (a release and one of its components) through a unit
// of its own, and a release lists the architectures it publishes. A package
// row says none of it, so every read here is about a version and never about a
// single package.

// The most release components a column reads the packages of. A version with
// more says so instead: one read per release component would grow with the
// version, not with the page.
export const RELEASE_COMPONENT_BOUND = 10;

// The most release components or release architectures one read of a version
// asks for. A choice of them says nothing beyond these.
const STRUCTURE_LIMIT = 1000;

const RELEASE_COMPONENT_FIELDS = ['pulp_href', 'distribution', 'component'];
const RELEASE_ARCHITECTURE_FIELDS = [
  'pulp_href',
  'distribution',
  'architecture',
];

// The release components of a version, with the address, release and component
// of each, and the total. A failed read, or an answer of another shape, is
// thrown; it is never turned into an empty page.
export async function releaseComponentsOfVersion(
  version: string,
  options?: Options,
): Promise<Page<ReleaseComponent>> {
  const data = await contentDebReleaseComponentsList(
    asParams<Parameters<typeof contentDebReleaseComponentsList>[0]>({
      repository_version: version,
      ordering: ['distribution', 'component'],
      offset: 0,
      limit: STRUCTURE_LIMIT,
      fields: RELEASE_COMPONENT_FIELDS,
    }),
    options,
  );

  return parseResponse(
    releaseComponentPageSchema,
    data,
  ) as Page<ReleaseComponent>;
}

// The architectures the releases of a version list, with the release of each.
// A failed read is thrown; it is never turned into an empty page.
export async function releaseArchitecturesOfVersion(
  version: string,
  options?: Options,
): Promise<Page<ReleaseArchitecture>> {
  const data = await contentDebReleaseArchitecturesList(
    asParams<Parameters<typeof contentDebReleaseArchitecturesList>[0]>({
      repository_version: version,
      ordering: ['distribution', 'architecture'],
      offset: 0,
      limit: STRUCTURE_LIMIT,
      fields: RELEASE_ARCHITECTURE_FIELDS,
    }),
    options,
  );

  return parseResponse(
    releaseArchitecturePageSchema,
    data,
  ) as Page<ReleaseArchitecture>;
}

const packagesRequest = (
  version: string,
  releaseComponent: string,
  hrefs: readonly string[],
) =>
  asParams<Parameters<typeof contentDebPackagesList>[0]>({
    repository_version: version,
    // The server keeps the packages that are in the release component within
    // the version; it answers none for a release component the version lacks.
    release_component: `${releaseComponent},${version}`,
    pulp_href__in: [...hrefs],
    offset: 0,
    limit: hrefs.length,
    fields: ['pulp_href'],
  });

// Which of the given packages are in one release component of the version, as
// the addresses of those packages. The addresses travel in the request address,
// so they are split into reads that each stay within the address budget. A
// failed read is thrown; no half answer is returned as the whole.
export async function packagesInReleaseComponent(
  version: string,
  releaseComponent: string,
  hrefs: readonly string[],
  options?: Options,
): Promise<string[]> {
  const groups = chunkByUrl(
    (group) =>
      getContentDebPackagesListUrl(
        packagesRequest(version, releaseComponent, group),
      ),
    hrefs,
  );
  const found: string[] = [];

  for (const group of groups) {
    const data = await contentDebPackagesList(
      packagesRequest(version, releaseComponent, group),
      options,
    );
    found.push(
      ...parseResponse(packageHrefPageSchema, data).results.map(
        ({ pulp_href }) => pulp_href,
      ),
    );
  }

  return found;
}

// How many release components of one version are read at once.
const COMPONENT_READ_CONCURRENCY = 4;

// The release components one package is in within a version: one read of the
// version's release components and one read of the packages of each. Null when
// the version has more than RELEASE_COMPONENT_BOUND release components, with no
// further read. A failed read is thrown; it is never taken for a package that is
// in none.
export async function releaseComponentsOfPackage(
  version: string,
  href: string,
  options?: Options,
): Promise<ReleaseComponent[] | null> {
  const all = await releaseComponentsOfVersion(version, options);

  if (all.count > RELEASE_COMPONENT_BOUND) {
    return null;
  }
  const answers = await runBounded(
    all.results,
    COMPONENT_READ_CONCURRENCY,
    (releaseComponent) =>
      packagesInReleaseComponent(
        version,
        releaseComponent.pulp_href,
        [href],
        options,
      ),
  );

  return all.results.filter((_each, position) =>
    answers[position]?.includes(href),
  );
}

// A package to copy, as far as its release structure is concerned.
export interface StructurePackage {
  href: string;
  architecture?: string | null;
}

// The most units of one kind a single read of the structure asks for.
const UNIT_LIMIT = 1000;

// A package is published only through the units around it: the unit that puts
// it in a release component, that release component, the architectures of the
// release and the release itself. Adding packages to a repository without them
// leaves the packages outside every release and component, so a structured
// publication would not publish them.
//
// This reads those units for the given packages in one version, in the order
// they are added: the units that put each package in a release component, the
// release components, the release architectures of the packages' architectures
// (and `all`) in the releases involved, and the releases. Each unit appears
// once. Every read settles before the answer is given, and a failed read
// rejects the whole call: a part of the structure is never returned as if it
// were all of it.
export async function structureUnitsOf(
  version: string,
  packages: readonly StructurePackage[],
  options?: Options,
): Promise<string[]> {
  const perPackage = await runBounded(
    packages,
    COMPONENT_READ_CONCURRENCY,
    async ({ href }) => {
      const data = await contentDebPackageReleaseComponentsList(
        asParams<Parameters<typeof contentDebPackageReleaseComponentsList>[0]>({
          repository_version: version,
          package: href,
          offset: 0,
          limit: UNIT_LIMIT,
          fields: ['pulp_href', 'release_component'],
        }),
        options,
      );
      return parseResponse(packageReleaseComponentPageSchema, data).results;
    },
  );
  const links = perPackage.flat();
  const componentHrefs = unique(links.map((link) => link.release_component));
  const components = await releaseComponentsByHref(
    version,
    componentHrefs,
    options,
  );
  const distributions = unique(
    components.map(({ distribution }) => distribution),
  );
  const wanted = new Set([
    'all',
    ...packages.flatMap(({ architecture }) =>
      architecture ? [architecture] : [],
    ),
  ]);
  const perDistribution = await runBounded(
    distributions,
    COMPONENT_READ_CONCURRENCY,
    async (distribution) => {
      const [architectures, releases] = await Promise.all([
        contentDebReleaseArchitecturesList(
          asParams<Parameters<typeof contentDebReleaseArchitecturesList>[0]>({
            repository_version: version,
            distribution,
            offset: 0,
            limit: UNIT_LIMIT,
            fields: ['pulp_href', 'distribution', 'architecture'],
          }),
          options,
        ),
        contentDebReleasesList(
          asParams<Parameters<typeof contentDebReleasesList>[0]>({
            repository_version: version,
            distribution,
            offset: 0,
            limit: UNIT_LIMIT,
            fields: ['pulp_href', 'distribution'],
          }),
          options,
        ),
      ]);
      return {
        architectures: parseResponse(
          releaseArchitecturePageSchema,
          architectures,
        ).results.filter(({ architecture }) => wanted.has(architecture)),
        releases: parseResponse(releasePageSchema, releases).results,
      };
    },
  );

  return unique([
    ...packages.map(({ href }) => href),
    ...links.map(({ pulp_href }) => pulp_href),
    ...componentHrefs,
    ...perDistribution.flatMap(({ architectures }) =>
      architectures.map(({ pulp_href }) => pulp_href),
    ),
    ...perDistribution.flatMap(({ releases }) =>
      releases.map(({ pulp_href }) => pulp_href),
    ),
  ]);
}

function unique<T>(values: readonly T[]): T[] {
  return Array.from(new Set(values));
}

// The release components with these addresses in a version. The addresses
// travel in the request address, so they are split into reads that each stay
// within the address budget.
async function releaseComponentsByHref(
  version: string,
  hrefs: readonly string[],
  options?: Options,
): Promise<ReleaseComponent[]> {
  const request = (group: readonly string[]) =>
    asParams<Parameters<typeof contentDebReleaseComponentsList>[0]>({
      repository_version: version,
      pulp_href__in: [...group],
      offset: 0,
      limit: group.length,
      fields: RELEASE_COMPONENT_FIELDS,
    });
  const groups = chunkByUrl(
    (group) => getContentDebReleaseComponentsListUrl(request(group)),
    hrefs,
  );
  const found: ReleaseComponent[] = [];

  for (const group of groups) {
    const data = await contentDebReleaseComponentsList(request(group), options);
    found.push(...parseResponse(releaseComponentPageSchema, data).results);
  }

  return found;
}

const releaseFilePageSchema = pageSchemaOf(
  z.looseObject({ distribution: z.string() }),
);

// The releases a version holds release files of, by name, once each and in
// order: what a verbatim publication republishes. Only the release name of each
// file is read. A failed read is thrown; it is never turned into an empty list.
export async function releaseFileDistributionsOfVersion(
  version: string,
  options?: Options,
): Promise<string[]> {
  const data = await contentDebReleaseFilesList(
    asParams<Parameters<typeof contentDebReleaseFilesList>[0]>({
      repository_version: version,
      offset: 0,
      limit: STRUCTURE_LIMIT,
      fields: ['distribution'],
    }),
    options,
  );

  return Array.from(
    new Set(
      parseResponse(releaseFilePageSchema, data).results.map(
        ({ distribution }) => distribution,
      ),
    ),
  ).sort();
}
