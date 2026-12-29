import { screen } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import { signingService, signingServiceListHandler } from 'src/test-utils/pulp';
import { renderWithProviders } from 'src/test-utils/render';
import { server } from 'src/test-utils/server';
import { SigningServiceName } from './signing-service-name';

const many = Array.from({ length: 1001 }, (_, index) =>
  signingService({
    name: `zz-service-${String(index).padStart(4, '0')}`,
    pubkey_fingerprint: 'CCCC3333',
  }),
);
// sorted by name, so the last one is cut from the first page
const beyond = many[1000];
const inside = many[0];

describe(
  'Integration: the name of a signing service on a screen',
  { tags: ['integration'] },
  () => {
    it('names a service the list of choices holds, with its fingerprint', async () => {
      server.use(signingServiceListHandler(many).handler);

      renderWithProviders(<SigningServiceName href={inside.pulp_href} />);

      expect(
        await screen.findByText('zz-service-0000 (CCCC3333)'),
      ).toBeVisible();
    });

    it('names a service beyond the offered ones by reading it by its address', async () => {
      server.use(
        signingServiceListHandler(many).handler,
        http.get(`*${beyond.pulp_href}`, () => HttpResponse.json(beyond)),
      );

      renderWithProviders(<SigningServiceName href={beyond.pulp_href} />);

      expect(
        await screen.findByText('zz-service-1000 (CCCC3333)'),
      ).toBeVisible();
      expect(screen.queryByText('Set (name not readable)')).toBeNull();
    });

    it('says the name is not readable when the account may not read that service', async () => {
      server.use(
        signingServiceListHandler(many).handler,
        http.get(`*${beyond.pulp_href}`, () =>
          HttpResponse.json({ detail: 'no' }, { status: 403 }),
        ),
      );

      renderWithProviders(<SigningServiceName href={beyond.pulp_href} />);

      expect(await screen.findByText('Set (name not readable)')).toBeVisible();
    });

    it('reads no service by its address when the choice offers every service', async () => {
      const reads: string[] = [];
      server.use(
        signingServiceListHandler([inside]).handler,
        http.get(`*${beyond.pulp_href}`, ({ request }) => {
          reads.push(request.url);
          return HttpResponse.json(beyond);
        }),
      );

      renderWithProviders(<SigningServiceName href={beyond.pulp_href} />);

      expect(await screen.findByText('Set (name not readable)')).toBeVisible();
      expect(reads).toStrictEqual([]);
    });
  },
);
