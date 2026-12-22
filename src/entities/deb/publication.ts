import {
  getPublicationsDebAptListUrl,
  publicationsDebAptCreate,
  publicationsDebAptDelete,
  publicationsDebAptList,
} from '@pulp-ui/sdk/deb/publications-apt';
import {
  publicationsDebVerbatimCreate,
  publicationsDebVerbatimDelete,
  publicationsDebVerbatimList,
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

// The deb plugin's publications, as far as the screens read them: which
// repository and version each one was made from. A deb repository has two kinds
// of publication, apt and verbatim, and the address says which a delete goes to.
const VERBATIM = /\/publications\/deb\/verbatim\//;

export const debPublication = makePublicationEntity({
  app: 'deb',
  schema: publicationSchema,
  api: {
    create: publicationsDebAptCreate,
    remove: (href, options) =>
      VERBATIM.test(href)
        ? publicationsDebVerbatimDelete(href, options)
        : publicationsDebAptDelete(href, options),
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
