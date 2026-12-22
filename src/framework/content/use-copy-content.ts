import { useMutation } from '@tanstack/react-query';
import { useAppContext } from 'src/app-context';
import type { CopyDef, CopyParams } from '../descriptor';

// Starts a copy of content into a repository through the plugin's own way of
// copying. A user with the staff flag may ask the server to copy; the plugin
// decides what happens when the server refuses. The caller follows the task.
export function useCopyContent(copy: CopyDef | undefined) {
  const { isStaff } = useAppContext();

  return useMutation({
    mutationFn: (params: Omit<CopyParams, 'serverCopy'>) => {
      if (!copy) {
        throw new Error('The plugin has no way to copy content');
      }
      return copy.copy({ ...params, serverCopy: isStaff });
    },
    retry: false,
  });
}
