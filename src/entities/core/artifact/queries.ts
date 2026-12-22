import { useSessionQuery } from 'src/query/use-session-query';
import { requestErrorStatus } from 'src/utilities/request-error';
import { readArtifact } from './client';
import { isArtifactHref } from './model';

export const artifactKeys = {
  size: (href: string) => ['pulp', 'core', 'artifact', 'size', href] as const,
};

// What the read of an artifact's size settled to.
export type ArtifactSize =
  | { state: 'loading' }
  // the artifact was read, and its size is known
  | { state: 'ready'; size: number }
  // the size cannot be shown: the user may not read artifacts, the artifact is
  // gone, or the address names none. Nothing is wrong, so there is no error
  | { state: 'unavailable' }
  | { state: 'error'; retry: () => void };

// The size of one artifact, in bytes. Reading artifacts is a permission of its
// own, so a refusal (403) or an artifact that is gone (404) is not a failure:
// the size is unavailable. Any other failure is an error that can be read again.
// A missing or foreign address reads nothing.
export function useArtifactSize(href: string | null | undefined): ArtifactSize {
  const known = isArtifactHref(href);
  const query = useSessionQuery({
    queryKey: artifactKeys.size(href ?? ''),
    queryFn: async ({ signal }) => {
      try {
        const { size } = await readArtifact(href as string, { signal });

        return typeof size === 'number' ? size : null;
      } catch (error) {
        const status = requestErrorStatus(error);
        if (status === 403 || status === 404) {
          return null;
        }
        throw error;
      }
    },
    enabled: known,
    staleTime: 60_000,
  });

  if (!known) {
    return { state: 'unavailable' };
  }
  if (query.isError) {
    return { state: 'error', retry: () => void query.refetch() };
  }
  if (query.data === undefined) {
    return { state: 'loading' };
  }

  return query.data === null
    ? { state: 'unavailable' }
    : { state: 'ready', size: query.data };
}
