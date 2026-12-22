import { useAppContext } from 'src/app-context';
import type { RepositoryBase } from 'src/entities/plugin/model';
import {
  type FrameworkPlugin,
  PLUGIN_MANIFESTS,
  type PluginManifest,
  type RepositoryPermissions,
  repositoryPermissions,
} from '../manifest';
import { useResourcePermission } from './use-resource-permission';

// A permission of a repository's actions, by its key in the plugin's manifest.
type RepositoryPermission = keyof RepositoryPermissions;

// Whether the user may be confirmed to hold a permission on a repository (see
// useResourcePermission).
export function useRepositoryPermission(
  plugin: FrameworkPlugin,
  repository: RepositoryBase | null | undefined,
  permission: RepositoryPermission,
): boolean {
  return useResourcePermission(
    plugin,
    repository,
    (permissions) => repositoryPermissions(permissions)[permission],
  );
}

// Whether the user holds a permission of the plugin's repositories on every
// repository, so that some repository of the plugin may be changed by them
// whichever one is on screen.
export function useRepositoryPermissionEverywhere(
  plugin: FrameworkPlugin,
  permission: RepositoryPermission,
): boolean {
  const { hasPermission } = useAppContext();
  const manifest = PLUGIN_MANIFESTS.find(
    (candidate) => candidate.plugin === plugin,
  ) as PluginManifest;

  return hasPermission(repositoryPermissions(manifest.permissions)[permission]);
}
