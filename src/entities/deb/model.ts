import { z } from 'zod';
import { pulpHrefSchema } from 'src/entities/href';
import {
  pageSchemaOf,
  remoteSchema,
  repositorySchema,
} from 'src/entities/plugin/model';

// A deb repository: the fields every repository has and the ones only this
// plugin adds. As in every model, a field not named here is kept as it came.
// The signing service is held by its address; the overrides name the service
// that signs the Release file of a release, by the release's distribution.
const debRepositorySchema = repositorySchema.extend({
  autopublish: z.boolean().nullish(),
  publish_upstream_release_fields: z.boolean().nullish(),
  signing_service: z.string().nullish(),
  signing_service_release_overrides: z.record(z.string(), z.string()).nullish(),
});

// A deb remote: the suites, components and architectures it syncs, the
// public key that signed the upstream release and what besides binary
// packages it takes. The distributions are required of a new remote; the other
// fields of an answer pass through unchanged.
const debRemoteSchema = remoteSchema.extend({
  distributions: z.string().nullish(),
  components: z.string().nullish(),
  architectures: z.string().nullish(),
  gpgkey: z.string().nullish(),
  sync_sources: z.boolean().nullish(),
  sync_udebs: z.boolean().nullish(),
  sync_installer: z.boolean().nullish(),
});

// One deb package of a repository version, as far as the version page reads
// it: the package name, its version, the architecture it is built for and the
// checksum of its file.
const debPackageSchema = z.looseObject({
  pulp_href: z.string(),
  package: z.string(),
  version: z.string(),
  architecture: z.string().nullish(),
  sha256: z.string().nullish(),
});

// A release component of a repository version: the release (distribution) and
// the component packages are published in. The version's packages are in them
// through units of their own, so a package row never carries either.
const releaseComponentSchema = z.looseObject({
  pulp_href: pulpHrefSchema,
  distribution: z.string(),
  component: z.string(),
});

// An architecture a release of a version lists.
const releaseArchitectureSchema = z.looseObject({
  pulp_href: pulpHrefSchema,
  distribution: z.string(),
  architecture: z.string(),
});

// What a read of the packages answers when only their addresses are asked for.
const packageHrefSchema = z.looseObject({ pulp_href: pulpHrefSchema });

const releaseComponentPageSchema = pageSchemaOf(releaseComponentSchema);
const releaseArchitecturePageSchema = pageSchemaOf(releaseArchitectureSchema);
const packageHrefPageSchema = pageSchemaOf(packageHrefSchema);

type DebRepository = z.infer<typeof debRepositorySchema>;
type DebRemote = z.infer<typeof debRemoteSchema>;
type DebPackage = z.infer<typeof debPackageSchema>;
type ReleaseComponent = z.infer<typeof releaseComponentSchema>;
type ReleaseArchitecture = z.infer<typeof releaseArchitectureSchema>;

export {
  debPackageSchema,
  debRemoteSchema,
  debRepositorySchema,
  packageHrefPageSchema,
  releaseArchitecturePageSchema,
  releaseComponentPageSchema,
};
export type { DebPackage, DebRemote, DebRepository };
export type { ReleaseArchitecture, ReleaseComponent };
