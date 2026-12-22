// The order of Debian package versions, as Debian Policy 5.6.12 defines it: an
// optional epoch, the upstream version and an optional revision, compared in
// that order. The upstream version and the revision are compared in turns of a
// run of non-digits and a run of digits, so 1.9 comes before 1.10 and 1.0~rc1
// before 1.0.

interface VersionParts {
  epoch: string;
  upstream: string;
  revision: string;
}

const isDigit = (char: string | undefined): boolean =>
  char !== undefined && char >= '0' && char <= '9';

const isLetter = (char: string): boolean =>
  (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z');

// Where a character of a non-digit run sorts: the tilde before everything,
// even the end of the run, then the end, then the letters, then every other
// character. A digit is not part of a non-digit run and ends it, like the end.
function weightOf(char: string | undefined): number {
  if (char === undefined || isDigit(char)) {
    return 0;
  }
  if (char === '~') {
    return -1;
  }

  return isLetter(char) ? char.charCodeAt(0) : char.charCodeAt(0) + 256;
}

// The epoch is the digits before the first colon, the revision is what follows
// the last hyphen, so an upstream version may hold hyphens and colons.
function partsOf(version: string): VersionParts {
  const colon = version.indexOf(':');
  const hasEpoch = colon > 0 && /^[0-9]+$/.test(version.slice(0, colon));
  const rest = hasEpoch ? version.slice(colon + 1) : version;
  const hyphen = rest.lastIndexOf('-');

  return {
    epoch: hasEpoch ? version.slice(0, colon) : '0',
    upstream: hyphen < 0 ? rest : rest.slice(0, hyphen),
    revision: hyphen < 0 ? '' : rest.slice(hyphen + 1),
  };
}

// Two runs of digits as numbers, however long: without leading zeros the
// longer is the greater, and equal lengths compare character by character.
function compareDigits(first: string, second: string): number {
  const a = first.replace(/^0+/, '');
  const b = second.replace(/^0+/, '');

  if (a.length !== b.length) {
    return a.length < b.length ? -1 : 1;
  }
  if (a === b) {
    return 0;
  }

  return a < b ? -1 : 1;
}

// One part of a version (the upstream version or the revision): a run of
// non-digits by weight, then a run of digits by number, until both end.
function comparePart(first: string, second: string): number {
  let i = 0;
  let j = 0;

  while (i < first.length || j < second.length) {
    while (
      (i < first.length && !isDigit(first[i])) ||
      (j < second.length && !isDigit(second[j]))
    ) {
      const difference = weightOf(first[i]) - weightOf(second[j]);
      if (difference !== 0) {
        return difference < 0 ? -1 : 1;
      }
      i += 1;
      j += 1;
    }

    const startOfFirst = i;
    const startOfSecond = j;
    while (isDigit(first[i])) {
      i += 1;
    }
    while (isDigit(second[j])) {
      j += 1;
    }
    const numbers = compareDigits(
      first.slice(startOfFirst, i),
      second.slice(startOfSecond, j),
    );
    if (numbers !== 0) {
      return numbers;
    }
  }

  return 0;
}

// Negative when `first` is the older version, positive when it is the newer
// and zero when the two are equal by the policy (1.0 and 1.0-0 are). Two texts
// that are equal by it are two spellings of one version; a caller that needs a
// total order breaks the tie by the text.
export function compareDebianVersions(first: string, second: string): number {
  const a = partsOf(first);
  const b = partsOf(second);

  return (
    compareDigits(a.epoch, b.epoch) ||
    comparePart(a.upstream, b.upstream) ||
    comparePart(a.revision, b.revision)
  );
}
