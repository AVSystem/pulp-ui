import { runBounded } from 'src/entities/batch';
import { apiPathOfHref } from 'src/entities/href';
import type {
  ContentFields,
  UploadableContent,
} from 'src/entities/plugin/content';
import type { ModifyBody } from 'src/entities/plugin/repository';
import {
  isSessionEnd,
  requestErrorReason,
  requestErrorStatus,
  requestErrorText,
} from 'src/utilities/request-error';
import { UPLOAD_LIMITS, type UploadProgress, uploadFile } from './upload-file';

// A file the user chose, with the path they typed for it, if any.
export interface UploadItem {
  file: File;
  relativePath?: string;
}

// How a task the upload waits for has ended. The task reader of the screens
// answers exactly this.
export type TaskEnded =
  | { state: 'completed'; created: string[] }
  | { state: 'failed'; reason: string }
  | { state: 'pending' | 'unknown' | 'unconfirmed' };

export type WaitForTask = (
  task: string,
  options: { signal?: AbortSignal },
) => Promise<TaskEnded>;

// What became of one file.
export type UploadOutcome =
  // The server started the task that makes the file's content and adds it to
  // the repository as a version of its own.
  | { kind: 'started'; task: string }
  // The content exists but is not in the repository yet: it is added together
  // with the other files in one step, when every file has been made.
  | { kind: 'created'; content: string[] }
  // The task ended without naming any content, so there is nothing to add.
  | { kind: 'no-content'; task: string }
  // Refused or failed, with the server's reason.
  | { kind: 'failed'; reason: string }
  // The wait for the task that makes the content was ended before it finished
  // (pending) or the task could not be read (unknown): it may still do its
  // work, but the file is not added.
  | { kind: 'unfinished'; task: string; why: 'pending' | 'unknown' }
  // The caller canceled while the file was on its way.
  | { kind: 'canceled' }
  // Nothing was sent: the caller canceled or the session ended first.
  | { kind: 'not-sent' }
  // The session ended while the file was on its way, so it is not known
  // whether the server took it.
  | { kind: 'unconfirmed' };

export interface UploadResult {
  file: File;
  outcome: UploadOutcome;
}

// What became of the one request that adds the new content to the repository.
export type AddOutcome =
  | { kind: 'started'; task: string }
  | { kind: 'failed'; reason: string }
  | { kind: 'unconfirmed' };

export interface UploadFilesResult {
  // One result per file, in the order of the files.
  results: UploadResult[];
  // Only in the one-version flow, and only when every file was made: the task
  // that adds all the content to the repository.
  add?: AddOutcome;
  // True when the server refused to create content outside a repository, so
  // every file was added in a version of its own after all. It happens to an
  // account that was taken for a superuser and is not one.
  switchedToPerFile: boolean;
}

export interface UploadFilesParams {
  items: readonly UploadItem[];
  contentEntity: UploadableContent<unknown>;
  // The repository the content goes into, and the entity that changes it.
  repository: string;
  repositoryEntity: {
    modify?: (
      href: string,
      body: ModifyBody,
      options?: RequestInit,
    ) => Promise<string>;
  };
  // Whether the user may create content without naming a repository. Only a
  // superuser may, and only then do several files make one version.
  superuser: boolean;
  // Fields the plugin asks the user for, sent with the create of every file.
  fields?: Readonly<Record<string, string>>;
  // True for a plugin whose fields the server records only when a file is
  // created together with its repository (a deb package's distribution and
  // component). Every file is then created with the repository and makes a
  // version of its own, for a superuser too.
  oneVersionPerFile?: boolean;
  // Whether the user may create uploads.
  mayChunk: boolean;
  waitForTask: WaitForTask;
  signal?: AbortSignal;
  // Called when a chunk of a file has been taken, with the index of the file.
  onProgress?: (index: number, progress: UploadProgress) => void;
  // Called when a file's outcome is known, with the index of the file.
  onSettled?: (index: number, outcome: UploadOutcome) => void;
}

// What a server that refuses a create without a repository says. Pulp gives
// this sentence, as a 400, to every account that is not a superuser; any other
// 400 of the same create is about the file or its fields.
const MISSING_REPOSITORY_REASON =
  'Destination upload repository was not provided.';

// True when the failure is the server's refusal of a create without a
// repository.
function refusesContentWithoutRepository(error: unknown): boolean {
  return (
    requestErrorStatus(error) === 400 &&
    requestErrorReason(error)?.trim() === MISSING_REPOSITORY_REASON
  );
}

// The reason to show for a request that failed: the server's own words for a
// refused one, the status line for any other.
function reasonOf(error: unknown): string {
  return requestErrorReason(error) ?? requestErrorText(error);
}

// The addresses of content units among what a task created.
function contentOf(created: readonly string[]): string[] {
  return created.filter((href) =>
    (apiPathOfHref(href) ?? '').startsWith('content/'),
  );
}

// Uploads the files and makes their content, and answers what became of each.
//
// A superuser may create content without a repository. Every file is then made
// first, and only when all of them were made does one request add all the new
// content to the repository, so the files together make one new version. If a
// file fails nothing is added: the others stay as content that belongs to no
// repository, and the result says which file failed and why.
//
// Everyone else creates each file with the repository, so every file makes a
// version of its own and one that fails does not stop the others. So does a
// superuser when `oneVersionPerFile` is set.
//
// Whether the account is a superuser is only assumed: the caller cannot read
// it from the server. While the assumption is unproven the first file is sent
// alone and the others wait for its outcome, so that a wrong assumption leaves
// no content outside a repository. A server that refuses a create without a
// repository answers it with status 400 and one sentence of its own, so the
// refusal is recognised by both. The same file is then sent again with the
// repository (a chunked file sends its chunks again, the upload of the refused
// create having been deleted), every other file is created with the repository
// too, and the result says so in `switchedToPerFile`. Any other 400, like any
// other failure of the first file, is that file's failure with the server's
// own reason and leaves the flow as it was: a file that is invalid does not
// turn one version into one version per file.
//
// The function never rejects for the failure of a file or of the final
// request; each is reported in the result. At most two files are on their way
// at once.
export async function uploadFiles({
  items,
  contentEntity,
  repository,
  repositoryEntity,
  superuser,
  fields,
  oneVersionPerFile = false,
  mayChunk,
  waitForTask,
  signal,
  onProgress,
  onSettled,
}: UploadFilesParams): Promise<UploadFilesResult> {
  // Whether the files are made first and added together afterwards. It turns
  // false when the server refuses a create without a repository.
  let oneVersion = superuser && !oneVersionPerFile;
  if (oneVersion && !repositoryEntity.modify) {
    throw new Error('This kind of repository has no modify request.');
  }
  let switchedToPerFile = false;
  let sessionEnded = false;

  // The create without a repository that the server refused for want of a
  // repository, if the last send of the first file met one.
  let refusedWithoutRepository = false;
  const entity: UploadableContent<unknown> = {
    ...contentEntity,
    create: async (body, options) => {
      try {
        return await contentEntity.create(body, options);
      } catch (error) {
        if (!body.repository && refusesContentWithoutRepository(error)) {
          refusedWithoutRepository = true;
        }
        throw error;
      }
    },
  };

  const send = async (
    { file, relativePath }: UploadItem,
    index: number,
  ): Promise<UploadOutcome> => {
    const task = await uploadFile({
      file,
      contentEntity: entity,
      fields: {
        ...contentEntity.fieldsOf(file.name, relativePath),
        ...fields,
      } satisfies ContentFields,
      ...(oneVersion ? {} : { repository }),
      mayChunk,
      signal,
      onProgress: (progress) => onProgress?.(index, progress),
    });
    if (!oneVersion) {
      return { kind: 'started', task };
    }

    const ended = await waitForTask(task, { signal });
    if (ended.state === 'completed') {
      const content = contentOf(ended.created);
      return content.length > 0
        ? { kind: 'created', content }
        : { kind: 'no-content', task };
    }
    if (ended.state === 'failed') {
      return { kind: 'failed', reason: ended.reason };
    }
    if (ended.state === 'unconfirmed') {
      return { kind: 'unconfirmed' };
    }
    return { kind: 'unfinished', task, why: ended.state };
  };

  const failureOf = (error: unknown): UploadOutcome => {
    if (isSessionEnd(error)) {
      return { kind: 'unconfirmed' };
    }
    return signal?.aborted
      ? { kind: 'canceled' }
      : { kind: 'failed', reason: reasonOf(error) };
  };

  // Never rejects: what went wrong with a file is the file's outcome.
  const settle = async (
    item: UploadItem,
    index: number,
  ): Promise<UploadOutcome> => {
    if (sessionEnded || signal?.aborted) {
      return { kind: 'not-sent' };
    }
    try {
      return await send(item, index);
    } catch (error) {
      return failureOf(error);
    }
  };

  // The first file while the one-version flow is unproven: when its create
  // without a repository is refused for want of a repository, it is sent again
  // as a file of the per-file flow, and so is every file after it.
  const settleFirst = async (
    item: UploadItem,
    index: number,
  ): Promise<UploadOutcome> => {
    if (sessionEnded || signal?.aborted) {
      return { kind: 'not-sent' };
    }
    refusedWithoutRepository = false;
    try {
      return await send(item, index);
    } catch (error) {
      if (
        refusedWithoutRepository &&
        !isSessionEnd(error) &&
        !signal?.aborted
      ) {
        oneVersion = false;
        switchedToPerFile = true;
        return settle(item, index);
      }
      return failureOf(error);
    }
  };

  const settleAndReport = async (
    item: UploadItem,
    index: number,
    first: boolean,
  ): Promise<UploadResult> => {
    const outcome = await (first ? settleFirst : settle)(item, index);
    if (outcome.kind === 'unconfirmed') {
      sessionEnded = true;
    }
    onSettled?.(index, outcome);
    return { file: item.file, outcome };
  };

  const results: UploadResult[] = [];
  if (oneVersion && items.length > 0) {
    results.push(await settleAndReport(items[0], 0, true));
  }
  results.push(
    ...(await runBounded(
      items.map((item, index) => ({ item, index })).slice(results.length),
      UPLOAD_LIMITS.filesInFlight,
      ({ item, index }) => settleAndReport(item, index, false),
    )),
  );

  if (!oneVersion) {
    return { results, switchedToPerFile };
  }

  // One version for all of them, and only when every file was made.
  const added = new Set<string>();
  for (const { outcome } of results) {
    if (outcome.kind !== 'created') {
      return { results, switchedToPerFile };
    }
    outcome.content.forEach((href) => added.add(href));
  }
  if (results.length === 0) {
    return { results, switchedToPerFile };
  }

  try {
    const task = await repositoryEntity.modify(
      repository,
      { add_content_units: Array.from(added) },
      { signal },
    );
    return { results, add: { kind: 'started', task }, switchedToPerFile };
  } catch (error) {
    return {
      results,
      add: isSessionEnd(error)
        ? { kind: 'unconfirmed' }
        : { kind: 'failed', reason: reasonOf(error) },
      switchedToPerFile,
    };
  }
}
