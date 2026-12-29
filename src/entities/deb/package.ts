import {
  contentDebPackagesCreate,
  contentDebPackagesList,
  contentDebPackagesRead,
  contentDebPackagesSetLabel,
  contentDebPackagesUnsetLabel,
  getContentDebPackagesListUrl,
} from '@pulp-ui/sdk/deb/content-packages';
import type { DebPackage } from '@pulp-ui/sdk/deb/models/content-packages/deb-package.zod';
import { chunkByUrl, runBounded } from 'src/entities/batch';
import { makeContentEntity } from 'src/entities/plugin/content';
import { type Options, asParams } from 'src/entities/plugin/request';
import { parseResponse } from 'src/entities/response-shape';
import {
  type DebPackageDetail,
  type DebPackage as DebPackageRow,
  debPackageDetailSchema,
  debPackagePageSchema,
  debPackageSchema,
  packageHrefPageSchema,
} from './model';

// The deb packages of a repository version, which the version page lists: the
// generated list function and the schema are all that differs from any other
// content type.
export const debPackage = makeContentEntity({
  app: 'deb',
  object: 'package',
  schema: debPackageSchema,
  textFilters: [
    'package',
    'package__contains',
    'version',
    'architecture',
    'release_component',
    'sha256',
    'pulp_label_select',
  ],
  api: {
    list: contentDebPackagesList,
    listUrl: getContentDebPackagesListUrl,
    setLabel: contentDebPackagesSetLabel,
    unsetLabel: contentDebPackagesUnsetLabel,
  },
  // A deb package carries its own path; one is sent only when the user gave it.
  upload: {
    create: (body, options) =>
      contentDebPackagesCreate(body as DebPackage, options),
    relativePath: 'given',
  },
});

// The address of one deb package: the content path of the package type, with
// whatever the server's root and a domain put before `api/v3`, and one id. The
// id and the segments before it are plain names, so an address that reaches
// another object through `..`, a query or a host cannot match.
const PACKAGE_HREF =
  /^(?:\/[A-Za-z0-9_-]+)+\/api\/v3\/content\/deb\/packages\/[A-Za-z0-9-]+\/$/;

export function isDebPackageHref(href: string): boolean {
  return PACKAGE_HREF.test(href);
}

// The address given to a read of a package is not that of a deb package. No
// request is sent for it.
export class NotADebPackageError extends Error {
  constructor() {
    super('The address is not the address of a deb package.');
    this.name = 'NotADebPackageError';
  }
}

// One package read by its address, with every field the server returns for it.
// An address that is not a deb package's is refused before any request, so a
// crafted link cannot point the read at another object.
export async function readPackage(
  href: string,
  options?: Options,
): Promise<DebPackageDetail> {
  if (!isDebPackageHref(href)) {
    throw new NotADebPackageError();
  }

  return parseResponse(
    debPackageDetailSchema,
    await contentDebPackagesRead(href, undefined, options),
  );
}

// Whether a repository version holds a package: one read of the version's
// packages narrowed to the address asked about. A failed read is thrown; it is
// never taken for "not in the version".
export async function packageInVersion(
  href: string,
  version: string,
  options?: Options,
): Promise<boolean> {
  if (!isDebPackageHref(href)) {
    throw new NotADebPackageError();
  }
  const data = await contentDebPackagesList(
    asParams<Parameters<typeof contentDebPackagesList>[0]>({
      repository_version: version,
      pulp_href__in: [href],
      fields: ['pulp_href'],
    }),
    options,
  );

  return parseResponse(packageHrefPageSchema, data).results.some(
    (row) => row.pulp_href === href,
  );
}

// The rows one read of names asks for.
const NAMED_PACKAGES_PAGE = 1000;

// The most pages read for one group of names. A group with more rows than this
// holds is reported as not completely read.
const NAMED_PACKAGES_MAX_PAGES = 20;

// How many reads of names are in flight at once.
const NAME_READS_AT_ONCE = 4;

// What was found for a list of names, and whether that is all of it.
export interface NamedPackages {
  packages: DebPackageRow[];
  // False when some group of names holds more packages than were read, so the
  // packages may be missing some and a name without a row is not known to be
  // absent.
  complete: boolean;
}

// The packages of a repository version that carry one of these names: their
// address, name, version and architecture. The names travel in the request
// address, so they are split into reads that each stay within the address
// budget, and each read goes through its pages until the server's count is
// reached. A failed read is thrown.
export async function packagesNamedInVersion(
  version: string,
  names: readonly string[],
  options?: Options,
): Promise<NamedPackages> {
  const request = (group: readonly string[], offset: number) =>
    asParams<Parameters<typeof contentDebPackagesList>[0]>({
      repository_version: version,
      package__in: [...group],
      offset,
      limit: NAMED_PACKAGES_PAGE,
      fields: ['pulp_href', 'package', 'version', 'architecture'],
    });
  const groups = chunkByUrl(
    (group) => getContentDebPackagesListUrl(request(group, 0)),
    names,
  );
  const reads = await runBounded(groups, NAME_READS_AT_ONCE, async (group) => {
    const rows: DebPackageRow[] = [];
    let count = 0;
    for (let page = 0; page < NAMED_PACKAGES_MAX_PAGES; page += 1) {
      const read = parseResponse(
        debPackagePageSchema,
        await contentDebPackagesList(request(group, rows.length), options),
      );
      rows.push(...read.results);
      count = read.count;
      if (!read.next || read.results.length === 0 || rows.length >= count) {
        break;
      }
    }
    return { rows, complete: rows.length >= count };
  });

  return {
    packages: reads.flatMap((read) => read.rows),
    complete: reads.every((read) => read.complete),
  };
}
