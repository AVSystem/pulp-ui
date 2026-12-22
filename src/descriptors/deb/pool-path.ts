// The file name of the last segment of a path, or an empty text for a path that
// names no file.
const basenameOf = (path: string): string => path.split('/').pop() ?? '';

// Where an apt publication puts the file of a package, relative to the address
// the distribution serves. It mirrors the way the server lays out its pool: the
// directory of the component, a prefix directory (the first four characters for
// a source name that starts with "lib", the first character otherwise), the
// source name without the version the control file may append, and the file
// name. The layouts that nest by digest put the file one level lower, under
// `by-digest`, with the first six characters of its sha256 before its name; the
// default layout, which an older publication does not record, nests
// alphabetically. A simple publication has the component `all`.
//
// Answers null when the path cannot be told: a package with no name or no file
// name, or a layout by digest for a package with no digest.
export function poolPath(
  pkg: {
    package: string;
    source?: string | null;
    sha256?: string | null;
    relative_path: string;
  },
  component: string,
  layout: string | null | undefined,
): string | null {
  const sourceName = (pkg.source || pkg.package).split('(', 1)[0]?.trimEnd();
  const basename = basenameOf(pkg.relative_path);

  if (!sourceName || !basename) {
    return null;
  }

  const prefix = sourceName.startsWith('lib')
    ? sourceName.slice(0, 4)
    : sourceName.slice(0, 1);
  const directory = `pool/${component}/${prefix}/${sourceName}`;

  if (
    layout === undefined ||
    layout === null ||
    layout === 'nested_alphabetically'
  ) {
    return `${directory}/${basename}`;
  }

  return pkg.sha256
    ? `${directory}/by-digest/${pkg.sha256.slice(0, 6)}-${basename}`
    : null;
}
