import { useMemo } from 'react';
import {
  useReleaseArchitectures,
  useReleaseComponents,
} from 'src/entities/deb/queries';
import type { FilterChoices } from 'src/framework/detail/content-tab';

// The choices the filters of a deb package list offer, from the structure of
// the version the list is cut to: its release components as "release /
// component", each by its address, and the architectures its releases list,
// each once. A choice is undefined while the version's structure is being read
// or when it could not be, and a filter without choices takes text.
export function useDebFilterChoices(
  version: string | null | undefined,
): FilterChoices {
  const components = useReleaseComponents(version);
  const architectures = useReleaseArchitectures(version);

  return useMemo(
    () => ({
      release_component: components.data?.results.map(
        ({ pulp_href, distribution, component }) => ({
          id: pulp_href,
          title: `${distribution} / ${component}`,
        }),
      ),
      architecture: architectures.data
        ? Array.from(
            new Set(
              architectures.data.results.map((each) => each.architecture),
            ),
          )
            .sort()
            .map((architecture) => ({ id: architecture, title: architecture }))
        : undefined,
    }),
    [components.data, architectures.data],
  );
}
