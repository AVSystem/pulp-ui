// A package name: lower case letters and digits, plus, hyphen and dot, starting
// with a letter or digit. Anything else in a dependency text is not part of a
// name.
const NAME = /^[A-Za-z0-9][A-Za-z0-9+.-]*/;

// The package names a Depends or Pre-Depends field mentions: alternatives
// (`a | b`) give each of their names, and version constraints (`>= 1.0`),
// architecture qualifiers (`:any`), architecture lists (`[amd64]`) and build
// profiles (`<!nocheck>`) are dropped. Empty and repeated names are left out;
// the first place of a name stays. Nothing about versions or which alternative
// would be chosen is worked out here.
export function dependencyNames(field: string | null | undefined): string[] {
  if (!field) {
    return [];
  }
  const names: string[] = [];
  const seen = new Set<string>();

  for (const part of field.split(/[,|\n]/)) {
    const bare = part
      .replace(/\([^)]*\)|\[[^\]]*\]|<[^>]*>/g, ' ')
      .trim()
      .split(/\s+/)[0]
      ?.split(':')[0];
    const name = bare ? (NAME.exec(bare)?.[0] ?? '') : '';
    if (name && !seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  }

  return names;
}
