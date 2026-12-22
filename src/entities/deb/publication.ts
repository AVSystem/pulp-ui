import {
  getPublicationsDebAptListUrl,
  publicationsDebAptCreate,
  publicationsDebAptDelete,
  publicationsDebAptList,
} from '@pulp-ui/sdk/deb/publications-apt';
import {
  publicationsDebVerbatimCreate,
  publicationsDebVerbatimDelete,
} from '@pulp-ui/sdk/deb/publications-verbatim';
import {
  type PublishBody,
  makePublicationEntity,
  publicationSchema,
} from 'src/entities/plugin/publication';
import { type Options, taskOf } from 'src/entities/plugin/request';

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
