import { copyContent2 } from '@pulp-ui/sdk/deb/deb-copy';
import {
  type ModifyBody,
  addContentBody,
} from 'src/entities/plugin/repository';
import { type Options, taskOf } from 'src/entities/plugin/request';
import { requestErrorStatus } from 'src/utilities/request-error';
import { type StructurePackage, structureUnitsOf } from './structure';

// One repository version copied into one repository.
export interface DebCopyEntry {
  source_repo_version: string;
  dest_repo: string;
  content: string[];
}

// What deb/copy/ takes. The server can be asked to solve dependencies, but the
// plugin version this interface serves fails the copy when it is, so the
// switch is not part of the type: a copy cannot ask for it. A structured copy
// brings the release structure of the packages along.
export interface DebCopyBody {
  config: DebCopyEntry[];
  structured: true;
}

export interface DebCopyParams {
  sourceVersion: string;
  repository: string;
  packages: readonly StructurePackage[];
  // True when the user may ask the server to copy; the repository's own
  // change is used when the server refuses and for every other user.
  serverCopy: boolean;
  // Changes the content of a repository and answers the task's address.
  modify: (
    href: string,
    body: ModifyBody,
    options?: Options,
  ) => Promise<string>;
  signal?: AbortSignal;
}

export interface DebCopyStarted {
  task: string;
  path: 'copy' | 'modify';
  refused: boolean;
}

// Copies packages into a repository and answers the task that does it.
//
// A user the server allows to copy asks it to: the body is built here, because
// the generated body type is shared with other plugins and has another shape,
// so it is cast at the call.
//
// The repository's own change is the other way: it adds the packages together
// with their release structure (see structureUnitsOf), and is used for every
// user who may not copy through the server and when the server refuses (403).
// Any other failure of the server copy is the answer: the copy is not retried
// another way.
export async function copyDebPackages(
  params: DebCopyParams,
): Promise<DebCopyStarted> {
  const options: Options = params.signal
    ? { signal: params.signal }
    : undefined;
  let refused = false;

  if (params.serverCopy) {
    const body: DebCopyBody = {
      config: [
        {
          source_repo_version: params.sourceVersion,
          dest_repo: params.repository,
          content: params.packages.map(({ href }) => href),
        },
      ],
      structured: true,
    };
    try {
      const answer = await copyContent2(
        body as unknown as Parameters<typeof copyContent2>[0],
        options,
      );
      return { task: taskOf(answer), path: 'copy', refused: false };
    } catch (error) {
      if (requestErrorStatus(error) !== 403) {
        throw error;
      }
      refused = true;
    }
  }

  // Every read settles before the change is sent, and one that fails ends the
  // copy: packages added without their release and component are not
  // published.
  const units = await structureUnitsOf(
    params.sourceVersion,
    params.packages,
    options,
  );
  const task = await params.modify(
    params.repository,
    addContentBody(units),
    options,
  );

  return { task, path: 'modify', refused };
}
