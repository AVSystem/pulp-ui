import type { CopyUnit } from '../descriptor';

// The units to copy: the ones ticked, then the ones a hint added, each unit
// once and in the order it was first given.
export function withExtra(
  ticked: readonly CopyUnit[],
  extra: readonly CopyUnit[],
): CopyUnit[] {
  const seen = new Set<string>();

  return [...ticked, ...extra].filter(({ href }) => {
    if (seen.has(href)) {
      return false;
    }
    seen.add(href);
    return true;
  });
}
