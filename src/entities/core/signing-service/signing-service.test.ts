import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import { ResponseShapeError } from 'src/entities/response-shape';
import {
  listOf,
  signingService,
  signingServiceListHandler,
} from 'src/test-utils/pulp';
import { server } from 'src/test-utils/server';
import { requestErrorStatus } from 'src/utilities/request-error';
import { SigningServiceClient } from './client';

const SERVICES = '/pulp/api/v3/signing-services/';

describe(
  'Integration: listing the signing services',
  { tags: ['integration'] },
  () => {
    it('sends one request for a page: the offset, the limit, the order and the fields it shows', async () => {
      const list = listOf(SERVICES, [signingService({ name: 'zz-signer' })]);
      server.use(list.handler);

      await SigningServiceClient.list({
        page: 3,
        page_size: 20,
        sort: '-name',
      });

      expect(list.queries).toHaveLength(1);
      const query = list.queries[0] as URLSearchParams;
      expect(query.get('offset')).toBe('40');
      expect(query.get('limit')).toBe('20');
      expect(query.get('ordering')).toBe('-name');
      expect(query.has('name')).toBe(false);
    });

    it('never asks for the script of a service, only what the screen shows', async () => {
      const list = listOf(SERVICES, []);
      server.use(list.handler);

      await SigningServiceClient.list({ page: 1, page_size: 50, sort: 'name' });

      const fields = (list.queries[0] as URLSearchParams)
        .getAll('fields')
        .flatMap((field) => field.split(','));
      expect(fields.sort()).toStrictEqual([
        'name',
        'pubkey_fingerprint',
        'public_key',
        'pulp_created',
        'pulp_href',
      ]);
      expect(fields).not.toContain('script');
    });

    it('sends the name filter only when a name is given, as the server takes it', async () => {
      const list = listOf(SERVICES, []);
      server.use(list.handler);

      await SigningServiceClient.list({
        page: 1,
        page_size: 50,
        sort: 'name',
        name: 'zz-signer',
      });
      await SigningServiceClient.list({ page: 1, page_size: 50, sort: 'name' });

      expect(list.queries[0]?.get('name')).toBe('zz-signer');
      expect(list.queries[0]?.has('name__icontains')).toBe(false);
      expect(list.queries[1]?.has('name')).toBe(false);
    });

    it('answers the count and the rows of the page with the fields the screen shows', async () => {
      const rows = [
        signingService({ name: 'zz-a', pubkey_fingerprint: 'ABCD' }),
        signingService({ name: 'zz-b', public_key: 'zz key' }),
      ];
      server.use(listOf(SERVICES, rows).handler);

      const page = await SigningServiceClient.list({
        page: 1,
        page_size: 50,
        sort: 'name',
      });

      expect(page.count).toBe(2);
      expect(page.results.map(({ name }) => name)).toStrictEqual([
        'zz-a',
        'zz-b',
      ]);
      expect(page.results[0]?.pubkey_fingerprint).toBe('ABCD');
      expect(page.results[1]?.public_key).toBe('zz key');
    });

    it('rejects with the server failure and never answers an empty list for it', async () => {
      server.use(
        http.get(`*${SERVICES}`, () =>
          HttpResponse.json({ detail: 'boom' }, { status: 500 }),
        ),
      );

      const failure = await SigningServiceClient.list({
        page: 1,
        page_size: 50,
        sort: 'name',
      }).catch((error: unknown) => error);

      expect(requestErrorStatus(failure)).toBe(500);
    });

    it('rejects an answer whose rows have no usable address', async () => {
      server.use(
        http.get(`*${SERVICES}`, () =>
          HttpResponse.json({
            count: 1,
            next: null,
            previous: null,
            results: [
              { pulp_href: 'https://elsewhere.example.org/x/', name: 'a' },
            ],
          }),
        ),
      );

      await expect(
        SigningServiceClient.list({ page: 1, page_size: 50, sort: 'name' }),
      ).rejects.toBeInstanceOf(ResponseShapeError);
    });
  },
);

describe(
  'Integration: reading the signing services to choose from',
  { tags: ['integration'] },
  () => {
    it('sends one request that asks for the address, the name and the fingerprint and nothing else', async () => {
      const list = signingServiceListHandler([
        signingService({ name: 'zz-signer' }),
      ]);
      server.use(list.handler);

      await SigningServiceClient.choices();

      expect(list.queries).toHaveLength(1);
      const fields = (list.queries[0] as URLSearchParams)
        .getAll('fields')
        .flatMap((field) => field.split(','));
      expect(fields.sort()).toStrictEqual([
        'name',
        'pubkey_fingerprint',
        'pulp_href',
      ]);
    });

    it('asks for the first 1,000 services by name', async () => {
      const list = signingServiceListHandler([]);
      server.use(list.handler);

      await SigningServiceClient.choices();

      const query = list.queries[0] as URLSearchParams;
      expect(query.get('offset')).toBe('0');
      expect(query.get('limit')).toBe('1000');
      expect(query.get('ordering')).toBe('name');
    });

    it('answers the services in name order with the total, and no script or key text', async () => {
      server.use(
        signingServiceListHandler([
          signingService({ name: 'zz-b', pubkey_fingerprint: 'BBBB' }),
          signingService({ name: 'zz-a', pubkey_fingerprint: 'AAAA' }),
        ]).handler,
      );

      const choices = await SigningServiceClient.choices();

      expect(choices.count).toBe(2);
      expect(
        choices.results.map(({ name, pubkey_fingerprint }) => [
          name,
          pubkey_fingerprint,
        ]),
      ).toStrictEqual([
        ['zz-a', 'AAAA'],
        ['zz-b', 'BBBB'],
      ]);
      expect(choices.results[0]).not.toHaveProperty('public_key');
      expect(choices.results[0]).not.toHaveProperty('script');
    });

    it('rejects with the server failure and never answers an empty list for it', async () => {
      server.use(
        http.get(`*${SERVICES}`, () =>
          HttpResponse.json({ detail: 'boom' }, { status: 500 }),
        ),
      );

      const failure = await SigningServiceClient.choices().catch(
        (error: unknown) => error,
      );

      expect(requestErrorStatus(failure)).toBe(500);
    });
  },
);

describe(
  'Integration: reading the public key of one signing service',
  { tags: ['integration'] },
  () => {
    const KEY =
      '-----BEGIN PGP PUBLIC KEY BLOCK-----\n\nmQINBF\n-----END PGP PUBLIC KEY BLOCK-----\n';

    it.each([
      ['hyphen', '/pulp/api/v3/signing-services/0000-1/'],
      ['underscore', '/pulp/api/v3/signing_services/0000-1/'],
    ])(
      'reads the key through an address with the %s spelling',
      async (_name, href) => {
        server.use(
          http.get(`*${href}`, () =>
            HttpResponse.json({ pulp_href: href, public_key: KEY }),
          ),
        );

        await expect(SigningServiceClient.publicKeyOf(href)).resolves.toBe(KEY);
      },
    );

    it('answers null when the user may not read the service', async () => {
      const href = '/pulp/api/v3/signing-services/0000-2/';
      server.use(
        http.get(`*${href}`, () =>
          HttpResponse.json({ detail: 'no' }, { status: 403 }),
        ),
      );

      await expect(SigningServiceClient.publicKeyOf(href)).resolves.toBeNull();
    });

    it.each([
      '/pulp/api/v3/repositories/deb/apt/0000-1/',
      '/pulp/api/v3/signing-services/../users/1/',
      'https://elsewhere.example.org/pulp/api/v3/signing-services/0000-1/',
    ])('refuses %s before any request', async (href) => {
      await expect(SigningServiceClient.publicKeyOf(href)).rejects.toThrow(
        'not the address of a signing service',
      );
    });
  },
);

describe(
  'Integration: reading one signing service to name it',
  { tags: ['integration'] },
  () => {
    it('reads the service by its address with the address, the name and the fingerprint and nothing else', async () => {
      const service = signingService({
        name: 'zz-far',
        pubkey_fingerprint: 'FFFF',
      });
      const queries: URLSearchParams[] = [];
      server.use(
        http.get(`*${service.pulp_href}`, ({ request }) => {
          queries.push(new URL(request.url).searchParams);
          return HttpResponse.json(service);
        }),
      );

      const choice = await SigningServiceClient.choiceOf(service.pulp_href);

      expect(choice).toMatchObject({
        pulp_href: service.pulp_href,
        name: 'zz-far',
        pubkey_fingerprint: 'FFFF',
      });
      const fields = queries[0]
        .getAll('fields')
        .flatMap((field) => field.split(','));
      expect(fields.sort()).toStrictEqual([
        'name',
        'pubkey_fingerprint',
        'pulp_href',
      ]);
    });

    it.each([401, 403, 404])(
      'answers null when the server answers %i',
      async (status) => {
        const href = '/pulp/api/v3/signing-services/0000-3/';
        server.use(
          http.get(`*${href}`, () =>
            HttpResponse.json({ detail: 'no' }, { status }),
          ),
        );

        await expect(SigningServiceClient.choiceOf(href)).resolves.toBeNull();
      },
    );

    it('throws any other failure', async () => {
      const href = '/pulp/api/v3/signing-services/0000-4/';
      server.use(
        http.get(`*${href}`, () =>
          HttpResponse.json({ detail: 'boom' }, { status: 500 }),
        ),
      );

      const failure = await SigningServiceClient.choiceOf(href).catch(
        (error: unknown) => error,
      );

      expect(requestErrorStatus(failure)).toBe(500);
    });

    it('refuses an address that is not a signing service before any request', async () => {
      await expect(
        SigningServiceClient.choiceOf('/pulp/api/v3/users/1/'),
      ).rejects.toThrow('not the address of a signing service');
    });
  },
);
