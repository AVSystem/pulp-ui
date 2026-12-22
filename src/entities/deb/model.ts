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

// One deb package as a read of it by its address answers: the fields of the
// list row, every field of the package's control file and the labels. A control
// field is text, which the server leaves empty for a field the package does not
// carry. Fields not named here are kept as they came.
const controlText = z.string().nullish();

const debPackageDetailSchema = debPackageSchema.extend({
  maintainer: controlText,
  original_maintainer: controlText,
  installed_size: controlText,
  depends: controlText,
  pre_depends: controlText,
  recommends: controlText,
  suggests: controlText,
  enhances: controlText,
  breaks: controlText,
  conflicts: controlText,
  provides: controlText,
  replaces: controlText,
  section: controlText,
  priority: controlText,
  essential: controlText,
  build_essential: controlText,
  multi_arch: controlText,
  source: controlText,
  built_using: controlText,
  origin: controlText,
  bugs: controlText,
  homepage: controlText,
  tag: controlText,
  auto_built_package: controlText,
  description: controlText,
  pulp_labels: z.record(z.string(), z.string().nullable()).nullish(),
  // where the package sits in the repository it came from, and its file
  relative_path: controlText,
  artifact: controlText,
});

// What a screen reads of an apt publication to tell where it puts a package
// file: how it lays out the pool, whether it publishes every package in the one
// component `all`, and the repository version it was made from. A publication
// that predates an option, or never recorded it, answers none for it.
const aptPublicationFactsSchema = z.looseObject({
  layout: z.string().nullish(),
  simple: z.boolean().nullish(),
  structured: z.boolean().nullish(),
  signing_service: z.string().nullish(),
  repository: pulpHrefSchema.nullish(),
  repository_version: pulpHrefSchema.nullish(),
  pulp_href: pulpHrefSchema.nullish(),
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

// The unit that puts one package in one release component.
const packageReleaseComponentSchema = z.looseObject({
  pulp_href: pulpHrefSchema,
  release_component: pulpHrefSchema,
});

// A release of a version, by the distribution name it is published under.
const releaseSchema = z.looseObject({
  pulp_href: pulpHrefSchema,
  distribution: z.string(),
});

const packageReleaseComponentPageSchema = pageSchemaOf(
  packageReleaseComponentSchema,
);
const releasePageSchema = pageSchemaOf(releaseSchema);
const releaseComponentPageSchema = pageSchemaOf(releaseComponentSchema);
const releaseArchitecturePageSchema = pageSchemaOf(releaseArchitectureSchema);
const packageHrefPageSchema = pageSchemaOf(packageHrefSchema);
const debPackagePageSchema = pageSchemaOf(debPackageSchema);

type DebRepository = z.infer<typeof debRepositorySchema>;
type DebRemote = z.infer<typeof debRemoteSchema>;
type DebPackage = z.infer<typeof debPackageSchema>;
type DebPackageDetail = z.infer<typeof debPackageDetailSchema>;
type AptPublicationFacts = z.infer<typeof aptPublicationFactsSchema>;
type ReleaseComponent = z.infer<typeof releaseComponentSchema>;
type ReleaseArchitecture = z.infer<typeof releaseArchitectureSchema>;

export {
  aptPublicationFactsSchema,
  debPackageDetailSchema,
  debPackagePageSchema,
  debPackageSchema,
  debRemoteSchema,
  debRepositorySchema,
  packageHrefPageSchema,
  packageReleaseComponentPageSchema,
  releaseArchitecturePageSchema,
  releaseComponentPageSchema,
  releasePageSchema,
};
export type {
  AptPublicationFacts,
  DebPackage,
  DebPackageDetail,
  DebRemote,
  DebRepository,
};
export type { ReleaseArchitecture, ReleaseComponent };
