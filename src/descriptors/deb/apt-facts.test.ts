import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aptFacts } from './apt-facts';

const readPublication = vi.hoisted(() => vi.fn());
const releaseComponentsOfVersion = vi.hoisted(() => vi.fn());
const releaseFileDistributionsOfVersion = vi.hoisted(() => vi.fn());
const readRepositorySigning = vi.hoisted(() => vi.fn());
const publicKeyOf = vi.hoisted(() => vi.fn());

vi.mock('src/entities/deb/publication', () => ({
  readPublication,
  isVerbatimPublicationHref: (href: string) =>
    /\/publications\/deb\/verbatim\//.test(href),
}));
vi.mock('src/entities/deb/structure', () => ({
  releaseComponentsOfVersion,
  releaseFileDistributionsOfVersion,
}));
vi.mock('src/entities/deb/repository', () => ({ readRepositorySigning }));
vi.mock('src/entities/core/signing-service/client', () => ({
  SigningServiceClient: { publicKeyOf },
}));

const APT = '/pulp/api/v3/publications/deb/apt/0001/';
const VERBATIM = '/pulp/api/v3/publications/deb/verbatim/0002/';
const VERSION = '/pulp/api/v3/repositories/deb/apt/0001/versions/3/';
const REPOSITORY = '/pulp/api/v3/repositories/deb/apt/0001/';
const SERVICE = '/pulp/api/v3/signing_services/0000-1/';

const served = (publication: string) => ({
  publication,
  repositoryVersion: VERSION,
  repository: REPOSITORY,
});

const component = (distribution: string, name: string) => ({
  pulp_href: `/pulp/api/v3/content/deb/release_components/${distribution}-${name}/`,
  distribution,
  component: name,
});

const publishes = (facts: Record<string, unknown>) =>
  readPublication.mockResolvedValue({
    repository_version: VERSION,
    simple: false,
    structured: true,
    signing_service: null,
    ...facts,
  });

beforeEach(() => {
  for (const mock of [
    readPublication,
    releaseComponentsOfVersion,
    releaseFileDistributionsOfVersion,
    readRepositorySigning,
    publicKeyOf,
  ]) {
    mock.mockReset();
  }
  releaseComponentsOfVersion.mockResolvedValue({
    count: 3,
    next: null,
    previous: null,
    results: [
      component('stable', 'main'),
      component('stable', 'contrib'),
      component('testing', 'main'),
    ],
  });
  readRepositorySigning.mockResolvedValue([]);
});

describe(
  'Unit: the apt facts of a served publication',
  { tags: ['unit'] },
  () => {
    it('gives each release of a structured publication as a suite with its components', async () => {
      publishes({});

      const facts = await aptFacts(served(APT));

      expect(facts.suites).toEqual([
        { name: 'stable', components: ['main', 'contrib'] },
        { name: 'testing', components: ['main'] },
      ]);
      expect(readPublication).toHaveBeenCalledWith(
        APT,
        expect.arrayContaining(['simple', 'structured', 'signing_service']),
        undefined,
      );
      expect(releaseComponentsOfVersion).toHaveBeenCalledWith(
        VERSION,
        undefined,
      );
    });

    it('gives a simple publication the suite default with the component all and reads no release components', async () => {
      publishes({ simple: true, structured: false });

      const facts = await aptFacts(served(APT));

      expect(facts.suites).toEqual([{ name: 'default', components: ['all'] }]);
      expect(releaseComponentsOfVersion).not.toHaveBeenCalled();
    });

    it('adds the suite default to the releases when the publication is both', async () => {
      publishes({ simple: true, structured: true });

      const facts = await aptFacts(served(APT));

      expect(facts.suites.map(({ name }) => name)).toEqual([
        'stable',
        'testing',
        'default',
      ]);
      expect(facts.suites[2]?.components).toEqual(['all']);
    });

    it('gives a structured publication of a version without releases the suite default with no components', async () => {
      publishes({});
      releaseComponentsOfVersion.mockResolvedValue({
        count: 0,
        next: null,
        previous: null,
        results: [],
      });

      const facts = await aptFacts(served(APT));

      expect(facts.suites).toEqual([{ name: 'default', components: [] }]);
    });

    it('gives the release files of a verbatim publication as suites whose components are not known', async () => {
      releaseFileDistributionsOfVersion.mockResolvedValue([
        'bookworm',
        'stable',
      ]);

      const facts = await aptFacts(served(VERBATIM));

      expect(facts.suites).toEqual([
        { name: 'bookworm', components: null },
        { name: 'stable', components: null },
      ]);
      expect(facts.signed).toBeNull();
      expect(releaseFileDistributionsOfVersion).toHaveBeenCalledWith(
        VERSION,
        undefined,
      );
      expect(readPublication).not.toHaveBeenCalled();
    });

    it('reads the version of a publication when the serving screen does not know it', async () => {
      publishes({});

      await aptFacts({ ...served(APT), repositoryVersion: null });

      expect(releaseComponentsOfVersion).toHaveBeenCalledWith(
        VERSION,
        undefined,
      );
    });
  },
);
