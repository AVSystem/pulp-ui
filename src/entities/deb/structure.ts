import {
  contentDebPackagesList,
  getContentDebPackagesListUrl,
} from '@pulp-ui/sdk/deb/content-packages';
import { contentDebReleaseArchitecturesList } from '@pulp-ui/sdk/deb/content-release-architectures';
import { contentDebReleaseComponentsList } from '@pulp-ui/sdk/deb/content-release-components';
import { chunkByUrl, runBounded } from 'src/entities/batch';
import { type Page } from 'src/entities/plugin/model';
import { type Options, asParams } from 'src/entities/plugin/request';
import { parseResponse } from 'src/entities/response-shape';
import {
  type ReleaseArchitecture,
  type ReleaseComponent,
  packageHrefPageSchema,
  releaseArchitecturePageSchema,
  releaseComponentPageSchema,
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
