import { artifactsRead } from '@pulp-ui/sdk/core/artifacts';
import type { Options } from 'src/entities/plugin/request';
import { parseResponse } from 'src/entities/response-shape';
import { type Artifact, artifactSchema, isArtifactHref } from './model';

// The fields a read of an artifact asks for: where it is and how big it is.
const FIELDS = ['pulp_href', 'size'];

// The address given to a read of an artifact is not that of one. No request is
// sent for it.
export class NotAnArtifactError extends Error {
  constructor() {
    super('The address is not the address of an artifact.');
    this.name = 'NotAnArtifactError';
  }
}

// One artifact by its address, narrowed to its address and size. An address that
// is not an artifact's is refused before any request. A failed read is thrown.
export async function readArtifact(
  href: string,
  options?: Options,
): Promise<Artifact> {
  if (!isArtifactHref(href)) {
    throw new NotAnArtifactError();
  }

  return parseResponse(
    artifactSchema,
    await artifactsRead(href, { fields: FIELDS }, options),
  );
}
