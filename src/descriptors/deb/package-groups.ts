import { msg } from '@lingui/core/macro';
import type { DebPackage } from 'src/entities/deb/model';
import type { ContentGroupBy } from 'src/framework/descriptor';
import { compareDebianVersions } from './version-compare';

const text = (first: string, second: string): number =>
  first < second ? -1 : first > second ? 1 : 0;

// The newer version first by the Debian order. Two versions that are equal by
// it are two spellings of one version; they keep a fixed order by their text,
// and then by architecture and address, so the same set of packages always
// lists in the same order.
function newestFirst(first: DebPackage, second: DebPackage): number {
  return (
    compareDebianVersions(second.version, first.version) ||
    text(first.version, second.version) ||
    text(first.architecture ?? '', second.architecture ?? '') ||
    text(first.pulp_href, second.pulp_href)
  );
}

// Deb packages grouped by package name: one row per name with its newest
// version, how many versions and files there are and the architectures they
// are built for. A group expands to the files of its name, newest first.
export const debPackageGroups: ContentGroupBy<DebPackage> = {
  fields: ['package', 'version', 'architecture'],
  key: ({ package: name }) => name,
  columns: [
    { id: 'package', label: msg`Package` },
    { id: 'newest', label: msg`Newest version` },
    { id: 'versions', label: msg`Versions` },
    { id: 'files', label: msg`Files` },
    { id: 'architectures', label: msg`Architectures` },
  ],
  summary: (rows) => {
    const newest = [...rows].sort(newestFirst)[0];
    const architectures = Array.from(
      new Set(
        rows.flatMap(({ architecture }) =>
          architecture ? [architecture] : [],
        ),
      ),
    ).sort(text);

    return {
      package: newest?.package,
      newest: newest?.version,
      versions: String(new Set(rows.map(({ version }) => version)).size),
      files: String(rows.length),
      architectures:
        architectures.length > 0 ? architectures.join(', ') : '---',
    };
  },
  filterOf: (name) => ({ package: name }),
  compare: newestFirst,
};
