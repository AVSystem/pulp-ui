import {
  getRepositoriesDebAptListUrl,
  repositoriesDebAptCreate,
  repositoriesDebAptDelete,
  repositoriesDebAptList,
  repositoriesDebAptModify,
  repositoriesDebAptPartialUpdate,
  repositoriesDebAptRead,
  repositoriesDebAptSetLabel,
  repositoriesDebAptSync,
  repositoriesDebAptUnsetLabel,
} from '@pulp-ui/sdk/deb/repositories-apt';
import {
  repositoriesDebAptVersionsDelete,
  repositoriesDebAptVersionsList,
  repositoriesDebAptVersionsRead,
} from '@pulp-ui/sdk/deb/repositories-apt-versions';
import { z } from 'zod';
import { makeRepositoryEntity } from 'src/entities/plugin/repository';
import type { Options } from 'src/entities/plugin/request';
import { parseResponse } from 'src/entities/response-shape';
import { debRepositorySchema } from './model';

// The deb plugin's repositories: its generated functions and its schema are
// all that differs from any other plugin.
export const debRepository = makeRepositoryEntity({
  app: 'deb',
  schema: debRepositorySchema,
  api: {
    list: repositoriesDebAptList,
    listUrl: getRepositoriesDebAptListUrl,
    read: repositoriesDebAptRead,
    create: repositoriesDebAptCreate,
    partialUpdate: repositoriesDebAptPartialUpdate,
    remove: repositoriesDebAptDelete,
    setLabel: repositoriesDebAptSetLabel,
    unsetLabel: repositoriesDebAptUnsetLabel,
    versionsList: repositoriesDebAptVersionsList,
    versionRead: repositoriesDebAptVersionsRead,
    versionDelete: repositoriesDebAptVersionsDelete,
    sync: repositoriesDebAptSync,
    modify: repositoriesDebAptModify,
  },
});

const repositorySigningSchema = z.looseObject({
  signing_service: z.string().nullish(),
  signing_service_release_overrides: z.record(z.string(), z.string()).nullish(),
});

// The signing services a repository names: the one it signs its releases with
// and the ones it names for single releases, in that order and once each.
export async function readRepositorySigning(
  href: string,
  options?: Options,
): Promise<string[]> {
  const row = parseResponse(
    repositorySigningSchema,
    await repositoriesDebAptRead(
      href,
      { fields: ['signing_service', 'signing_service_release_overrides'] },
      options,
    ),
  );

  return Array.from(
    new Set(
      [
        row.signing_service,
        ...Object.values(row.signing_service_release_overrides ?? {}),
      ].filter((service): service is string => Boolean(service)),
    ),
  );
}
