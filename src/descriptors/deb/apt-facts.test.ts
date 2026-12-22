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

describe(
  'Unit: the signing facts of a served publication',
  { tags: ['unit'] },
  () => {
    const KEY =
      '-----BEGIN PGP PUBLIC KEY BLOCK-----\n\nmQINBF\n=abcd\n-----END PGP PUBLIC KEY BLOCK-----\n';

    it('counts a publication that names a signing service as signed and reads that service key', async () => {
      publishes({ signing_service: SERVICE });
      publicKeyOf.mockResolvedValue(KEY);

      const facts = await aptFacts(served(APT));

      expect(facts.signed).toBe(true);
      expect(facts.keyText).toBe(KEY.trimEnd());
      expect(publicKeyOf).toHaveBeenCalledWith(SERVICE, undefined);
      expect(readRepositorySigning).not.toHaveBeenCalled();
    });

    it('counts a publication without a service as signed when its repository names one', async () => {
      publishes({});
      readRepositorySigning.mockResolvedValue([SERVICE]);
      publicKeyOf.mockResolvedValue(KEY);

      const facts = await aptFacts(served(APT));

      expect(readRepositorySigning).toHaveBeenCalledWith(REPOSITORY, undefined);
      expect(facts.signed).toBe(true);
      expect(publicKeyOf).toHaveBeenCalledWith(SERVICE, undefined);
    });

    it('counts a repository that signs only some releases as signed', async () => {
      publishes({});
      readRepositorySigning.mockResolvedValue([SERVICE]);
      publicKeyOf.mockResolvedValue(null);

      const facts = await aptFacts(served(APT));

      expect(facts.signed).toBe(true);
      expect(facts.keyText).toBeNull();
    });

    it('counts a publication whose repository names no service and no override as unsigned', async () => {
      publishes({});

      const facts = await aptFacts(served(APT));

      expect(facts.signed).toBe(false);
      expect(facts.keyText).toBeNull();
      expect(publicKeyOf).not.toHaveBeenCalled();
    });

    it('does not tell a publication unsigned when its repository cannot be read', async () => {
      publishes({});
      readRepositorySigning.mockRejectedValue(new Error('refused'));

      const facts = await aptFacts(served(APT));

      expect(facts.signed).toBeNull();
    });

    it('takes the repository from the publication when the distribution is bound to one publication', async () => {
      publishes({ repository: REPOSITORY });
      readRepositorySigning.mockResolvedValue([SERVICE]);
      publicKeyOf.mockResolvedValue(KEY);

      const facts = await aptFacts({ ...served(APT), repository: null });

      expect(readPublication).toHaveBeenCalledWith(
        APT,
        expect.arrayContaining(['repository']),
        undefined,
      );
      expect(readRepositorySigning).toHaveBeenCalledWith(REPOSITORY, undefined);
      expect(facts.signed).toBe(true);
      expect(facts.keyText).toBe(KEY.trimEnd());
    });

    it('counts such a publication unsigned when its own repository names no service', async () => {
      publishes({ repository: REPOSITORY });

      const facts = await aptFacts({ ...served(APT), repository: null });

      expect(facts.signed).toBe(false);
    });

    it('prefers the repository the distribution names over the publication one', async () => {
      const OTHER = '/pulp/api/v3/repositories/deb/apt/0009/';
      publishes({ repository: OTHER });

      await aptFacts(served(APT));

      expect(readRepositorySigning).toHaveBeenCalledWith(REPOSITORY, undefined);
    });

    it('does not tell signing when neither the distribution nor the publication names a repository', async () => {
      publishes({ repository: null });

      const facts = await aptFacts({ ...served(APT), repository: null });

      expect(facts.signed).toBeNull();
      expect(readRepositorySigning).not.toHaveBeenCalled();
    });

    it('leaves the key out when the service key cannot be read', async () => {
      publishes({ signing_service: SERVICE });
      publicKeyOf.mockResolvedValue(null);

      const facts = await aptFacts(served(APT));

      expect(facts.signed).toBe(true);
      expect(facts.keyText).toBeNull();
    });
  },
);

describe(
  'Unit: values of the server that an apt snippet must not write',
  { tags: ['unit'] },
  () => {
    const HOSTILE = [
      'stable\nX-Evil: 1',
      'a b',
      '$(id)',
      'ma"in',
      "ma'in",
      'main;id',
      '',
    ];

    it('replaces a suite or component outside letters, digits and . _ + ~ / - and counts what it left out', async () => {
      publishes({});
      releaseComponentsOfVersion.mockResolvedValue({
        count: 4,
        next: null,
        previous: null,
        results: [
          component('stable', 'main'),
          component('stable', 'ma"in'),
          component('a b', 'main'),
          component('updates/main', 'c++'),
        ],
      });

      const facts = await aptFacts(served(APT));

      expect(facts.suites).toEqual([
        { name: 'stable', components: ['main', null] },
        { name: null, components: ['main'] },
        { name: 'updates/main', components: ['c++'] },
      ]);
      expect(facts.dropped).toBe(2);
    });

    it('never keeps a hostile release name of a verbatim publication', async () => {
      releaseFileDistributionsOfVersion.mockResolvedValue(HOSTILE);

      const facts = await aptFacts(served(VERBATIM));

      expect(JSON.stringify(facts)).not.toMatch(/X-Evil|\$\(|;id|a b/);
      expect(facts.dropped).toBe(HOSTILE.length);
      expect(facts.suites.every(({ name }) => name === null)).toBe(true);
    });

    const block = (body: string) =>
      `-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n${body}\n-----END PGP PUBLIC KEY BLOCK-----`;

    it.each([
      ['text before the block', `echo hi\n${block('AA')}`],
      ['text after the block', `${block('AA')}\necho hi`],
      ['a second block', `${block('AA')}\n${block('BB')}`],
      ['a line that ends the heredoc', block('AA\nPULP_UI_KEY_END\nid')],
      ['a control character', block('AA\u0007')],
      ['a line that starts with a dash', block('AA\n-x')],
    ])('leaves a key out that holds %s', async (_name, key) => {
      publishes({ signing_service: SERVICE });
      publicKeyOf.mockResolvedValue(key);

      const facts = await aptFacts(served(APT));

      expect(facts.signed).toBe(true);
      expect(facts.keyText).toBeNull();
    });

    it('keeps one armored block as it is', async () => {
      publishes({ signing_service: SERVICE });
      publicKeyOf.mockResolvedValue(`${block('AA')}\n`);

      const facts = await aptFacts(served(APT));

      expect(facts.keyText).toBe(block('AA'));
    });
  },
);
