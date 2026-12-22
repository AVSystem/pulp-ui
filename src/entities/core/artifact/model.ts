import { z } from 'zod';

// What a screen reads of an artifact: its size, and nothing else. The checksums,
// the file name and the place the file is stored are never asked for, so they
// never reach the browser. A field this schema does not name is kept as it came.
export const artifactSchema = z.looseObject({
  pulp_href: z.string().optional(),
  size: z.number().int().nonnegative().nullish(),
});

export type Artifact = z.infer<typeof artifactSchema>;

// The address of one artifact: the artifact path of the server with whatever
// its root and a domain put before `api/v3`, and one id. The segments are plain
// names, so an address that reaches another object through `..`, a query or a
// host cannot match.
const ARTIFACT_HREF =
  /^(?:\/[A-Za-z0-9_-]+)+\/api\/v3\/artifacts\/[A-Za-z0-9-]+\/$/;

export const isArtifactHref = (href: string | null | undefined): boolean =>
  typeof href === 'string' && ARTIFACT_HREF.test(href);
