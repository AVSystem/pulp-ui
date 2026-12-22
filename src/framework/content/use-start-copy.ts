import { i18n } from '@lingui/core';
import type {
  CopyDef,
  CopyStarted,
  CopyUnit,
  repositoryOf,
} from '../descriptor';
import { useWatchTask } from '../watched-tasks';
import { useCopyContent } from './use-copy-content';

type Entity = ReturnType<typeof repositoryOf>['entity'];

// Starts a copy into a repository and hands its task to the root, which
// follows it to its end wherever the user is by then and reads the repository
// and its content again. The caller shows the outcome.
export function useStartCopy(copy: CopyDef | undefined, entity: Entity) {
  const copier = useCopyContent(copy);
  const { watch } = useWatchTask();

  async function start(params: {
    sourceVersion: string;
    target: { pulp_href: string; name: string };
    content: readonly CopyUnit[];
    signal?: AbortSignal;
  }): Promise<CopyStarted> {
    if (!copy) {
      throw new Error('The plugin has no way to copy content');
    }
    const { target } = params;
    const started = await copier.mutateAsync({
      sourceVersion: params.sourceVersion,
      repository: target.pulp_href,
      content: params.content,
      ...(params.signal ? { signal: params.signal } : {}),
    });
    watch({
      href: started.task,
      label: i18n._(copy.taskLabel(target.name)),
      resource: {
        app: entity.app,
        object: entity.object,
        href: target.pulp_href,
      },
    });
    return started;
  }

  return { start, isPending: copier.isPending };
}
