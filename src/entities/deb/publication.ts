import {
  getPublicationsListUrl,
  publicationsList,
} from '@pulp-ui/sdk/core/publications';
import {
  getPublicationsDebAptListUrl,
  publicationsDebAptCreate,
  publicationsDebAptDelete,
  publicationsDebAptList,
  publicationsDebAptRead,
} from '@pulp-ui/sdk/deb/publications-apt';
import {
  publicationsDebVerbatimCreate,
  publicationsDebVerbatimDelete,
  publicationsDebVerbatimList,
  publicationsDebVerbatimRead,
} from '@pulp-ui/sdk/deb/publications-verbatim';
import { z } from 'zod';
import { pageSchemaOf } from 'src/entities/plugin/model';
import {
  type PublishBody,
  makePublicationEntity,
  publicationSchema,
} from 'src/entities/plugin/publication';
import { type Options, taskOf } from 'src/entities/plugin/request';
import { parseResponse } from 'src/entities/response-shape';
import type { PublishPreset } from 'src/framework/descriptor';
import { type AptPublicationFacts, aptPublicationFactsSchema } from './model';

// The deb plugin's publications, as far as the screens read them: which
// repository and version each one was made from. A deb repository has two kinds
// of publication, apt and verbatim, and the address says which a delete goes to.
// An address is of one kind only when the whole of it is: the segments are plain
// names, so an address that reaches another object through `..`, a query or a
// host matches neither kind.

// The address of one apt publication: the apt publication path of the plugin
// with whatever the server's root and a domain put before `api/v3`, and one id.
const APT_PUBLICATION_HREF =
  /^(?:\/[A-Za-z0-9_-]+)+\/api\/v3\/publications\/deb\/apt\/[A-Za-z0-9-]+\/$/;

const VERBATIM_PUBLICATION_HREF =
  /^(?:\/[A-Za-z0-9_-]+)+\/api\/v3\/publications\/deb\/verbatim\/[A-Za-z0-9-]+\/$/;

export const isAptPublicationHref = (href: string): boolean =>
  APT_PUBLICATION_HREF.test(href);

export const isVerbatimPublicationHref = (href: string): boolean =>
  VERBATIM_PUBLICATION_HREF.test(href);

// The address given to a read of an apt publication is not that of one. No
// request is sent for it.
export class NotAnAptPublicationError extends Error {
  constructor() {
    super('The address is not the address of an apt publication.');
    this.name = 'NotAnAptPublicationError';
  }
}

// The address given to a delete is neither an apt nor a verbatim publication's.
// No request is sent for it.
export class NotADebPublicationError extends Error {
  constructor() {
    super('The address is not the address of a deb publication.');
    this.name = 'NotADebPublicationError';
  }
}

// What one apt publication says of where it puts the package files, read by its
// address with only the fields that tell it. An address that is not an apt
// publication's, a verbatim publication's included, is refused before any
// request.
export async function readAptPublication(
  href: string,
  fields: readonly string[],
  options?: Options,
): Promise<AptPublicationFacts> {
  if (!isAptPublicationHref(href)) {
    throw new NotAnAptPublicationError();
  }

  return parseResponse(
    aptPublicationFactsSchema,
    await publicationsDebAptRead(href, { fields: [...fields] }, options),
  );
}

// What one deb publication of either kind says, read by its address with only
// the fields asked for. The address picks the endpoint; an address that is
// neither an apt nor a verbatim publication's is refused before any request.
export async function readPublication(
  href: string,
  fields: readonly string[],
  options?: Options,
): Promise<AptPublicationFacts> {
  if (isVerbatimPublicationHref(href)) {
    return parseResponse(
      aptPublicationFactsSchema,
      await publicationsDebVerbatimRead(href, { fields: [...fields] }, options),
    );
  }

  return readAptPublication(href, fields, options);
}

// The kinds of publication a deb repository has.
const DEB_PUBLICATION_TYPES: (
  'deb.apt-publication' | 'deb.verbatim-publication'
)[] = ['deb.apt-publication', 'deb.verbatim-publication'];

type DebPublicationListParams = Parameters<typeof publicationsList>[0];

// Both kinds are listed through the one endpoint that holds every publication,
// narrowed to the two deb types: the order, the count and the paging are the
// server's over both kinds at once, and a read of rows by address finds either.
// The fields every screen reads are the ones both kinds have; an apt-only field
// is absent from a verbatim row.
const withDebTypes = (params?: DebPublicationListParams) => ({
  ...params,
  pulp_type__in: DEB_PUBLICATION_TYPES,
});

export const debPublication = makePublicationEntity({
  app: 'deb',
  schema: publicationSchema,
  api: {
    create: publicationsDebAptCreate,
    remove: (href, options) => {
      if (isVerbatimPublicationHref(href)) {
        return publicationsDebVerbatimDelete(href, options);
      }
      if (isAptPublicationHref(href)) {
        return publicationsDebAptDelete(href, options);
      }
      return Promise.reject(new NotADebPublicationError());
    },
    list: (params, options) => publicationsList(withDebTypes(params), options),
    listUrl: (params) => getPublicationsListUrl(withDebTypes(params)),
  },
});

// The apt publications read through the apt endpoint, which alone answers with
// the options of a publication (the modes and the signing service). The
// Publications tab reads its option columns from here; a verbatim publication
// has no options and is not in this list.
export const debAptPublicationOptions = makePublicationEntity({
  app: 'deb',
  schema: publicationSchema,
  api: {
    list: publicationsDebAptList,
    listUrl: getPublicationsDebAptListUrl,
  },
});

// Starts a verbatim publication, which republishes the release files a sync
// stored, and answers the address of the task that makes it. The body names the
// repository or one repository version and nothing else: a verbatim
// publication has no options.
export async function createVerbatimPublication(
  body: PublishBody,
  options?: Options,
): Promise<string> {
  return taskOf(
    await publicationsDebVerbatimCreate(
      body as Parameters<typeof publicationsDebVerbatimCreate>[0],
      options,
    ),
  );
}

// What an apt publication records of how it was made, and when. A publication
// that predates an option, or never recorded it, answers none for it.
const aptSettingsSchema = z.looseObject({
  pulp_created: z.string().nullish(),
  simple: z.boolean().nullish(),
  structured: z.boolean().nullish(),
  signing_service: z.string().nullish(),
  layout: z.string().nullish(),
  publish_legacy_release_files: z.boolean().nullish(),
  publish_upstream_release_fields: z.boolean().nullish(),
});

const aptSettingsPage = pageSchemaOf(aptSettingsSchema);
const createdPage = pageSchemaOf(
  z.looseObject({ pulp_created: z.string().nullish() }),
);

const SETTING_NAMES = [
  'simple',
  'structured',
  'signing_service',
  'layout',
  'publish_legacy_release_files',
  'publish_upstream_release_fields',
] as const;

const createdAt = (created: string | null | undefined) =>
  created ? Date.parse(created) : Number.NEGATIVE_INFINITY;

// The settings of the newest publication of a repository, apt or verbatim, as a
// publish dialog opens with them; null when the repository has none. Both kinds
// are read, one row each, and the newer one is taken, so a failed read rejects
// rather than answer from half of the publications. An apt publication yields
// each option it recorded; one it did not record (a signing service that was
// not named, an option an older server did not have) is left out so the dialog
// keeps what it would offer otherwise. A verbatim publication has no options.
export async function lastPublicationSettings(
  repository: string,
  options?: Options,
): Promise<PublishPreset | null> {
  const [apt, verbatim] = await Promise.all([
    publicationsDebAptList(
      {
        repository,
        ordering: ['-pulp_created'],
        limit: 1,
        fields: ['pulp_created', ...SETTING_NAMES],
      },
      options,
    ),
    publicationsDebVerbatimList(
      {
        repository,
        ordering: ['-pulp_created'],
        limit: 1,
        fields: ['pulp_created'],
      },
      options,
    ),
  ]);
  const newestApt = parseResponse(aptSettingsPage, apt).results[0];
  const newestVerbatim = parseResponse(createdPage, verbatim).results[0];

  if (!newestApt && !newestVerbatim) {
    return null;
  }
  if (
    newestVerbatim &&
    (!newestApt ||
      createdAt(newestVerbatim.pulp_created) >
        createdAt(newestApt.pulp_created))
  ) {
    return { variant: 'verbatim', values: {} };
  }

  const recorded = newestApt as z.infer<typeof aptSettingsSchema>;

  return {
    variant: 'apt',
    values: Object.fromEntries(
      SETTING_NAMES.flatMap((name) => {
        const value = recorded[name];

        return value === null || value === undefined ? [] : [[name, value]];
      }),
    ),
  };
}
