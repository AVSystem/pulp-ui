import { screen, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { signingService, signingServiceListHandler } from 'src/test-utils/pulp';
import { renderWithProviders } from 'src/test-utils/render';
import { server } from 'src/test-utils/server';
import { SigningServiceField } from './signing-service-field';

const FIRST = signingService({
  name: 'zz-apt-release',
  pubkey_fingerprint: 'AAAA1111',
});
const SECOND = signingService({
  name: 'zz-detached',
  pubkey_fingerprint: 'BBBB2222',
});

// Holds the value the way a form does and records every value reported.
function Harness({
  reported,
  initial = null,
  isDisabled = false,
}: {
  reported: (string | null)[];
  initial?: string | null;
  isDisabled?: boolean;
}) {
  const [value, setValue] = useState<string | null>(initial);

  return (
    <SigningServiceField
      id='signing_service'
      value={value}
      isDisabled={isDisabled}
      onChange={(next) => {
        reported.push(next);
        setValue(next);
      }}
    />
  );
}

const select = () => screen.findByRole('combobox');

describe(
  'Integration: the signing service field',
  { tags: ['integration'] },
  () => {
    it('offers None and every service by name with its fingerprint', async () => {
      server.use(signingServiceListHandler([SECOND, FIRST]).handler);

      renderWithProviders(<Harness reported={[]} />);

      const field = await select();
      await screen.findByRole('option', {
        name: 'zz-apt-release (AAAA1111)',
      });
      expect(
        Array.from(field.querySelectorAll('option')).map(
          (option) => option.textContent,
        ),
      ).toStrictEqual([
        'None',
        'zz-apt-release (AAAA1111)',
        'zz-detached (BBBB2222)',
      ]);
      expect(field).toHaveValue('');
    });

    it('opens with the service of the value selected', async () => {
      server.use(signingServiceListHandler([FIRST, SECOND]).handler);

      renderWithProviders(<Harness reported={[]} initial={SECOND.pulp_href} />);

      await screen.findByRole('option', { name: 'zz-detached (BBBB2222)' });
      expect(await select()).toHaveValue(SECOND.pulp_href);
    });

    it('reports the address of the service chosen, and null for None', async () => {
      server.use(signingServiceListHandler([FIRST, SECOND]).handler);
      const reported: (string | null)[] = [];

      const { user } = renderWithProviders(<Harness reported={reported} />);

      await screen.findByRole('option', { name: 'zz-apt-release (AAAA1111)' });
      await user.selectOptions(await select(), FIRST.pulp_href);
      await user.selectOptions(await select(), '');

      expect(reported).toStrictEqual([FIRST.pulp_href, null]);
    });

    it('names a service without a fingerprint by its name alone', async () => {
      const bare = signingService({ name: 'zz-bare' });
      server.use(
        signingServiceListHandler([{ ...bare, pubkey_fingerprint: '' }])
          .handler,
      );

      renderWithProviders(<Harness reported={[]} />);

      expect(
        await screen.findByRole('option', { name: 'zz-bare' }),
      ).toBeInTheDocument();
    });

    it('holds a choice the field was given as disabled', async () => {
      server.use(signingServiceListHandler([FIRST]).handler);

      renderWithProviders(<Harness reported={[]} isDisabled />);

      expect(await select()).toBeDisabled();
    });

    it('says that only the first 1,000 services are offered when the server holds more', async () => {
      const many = Array.from({ length: 1001 }, (_, index) =>
        signingService({
          name: `zz-service-${String(index).padStart(4, '0')}`,
          pubkey_fingerprint: 'CCCC3333',
        }),
      );
      server.use(signingServiceListHandler(many).handler);

      renderWithProviders(<Harness reported={[]} />);

      expect(
        await screen.findByText(/Only the first 1,000 signing services/),
      ).toBeInTheDocument();
      expect((await select()).querySelectorAll('option')).toHaveLength(1001);
    });

    it('offers no note when every service is offered', async () => {
      server.use(signingServiceListHandler([FIRST]).handler);

      renderWithProviders(<Harness reported={[]} />);

      await screen.findByRole('option', { name: 'zz-apt-release (AAAA1111)' });
      expect(screen.queryByText(/Only the first/)).toBeNull();
    });

    it('keeps a service that is not among the choices selected, as set with an unreadable name', async () => {
      server.use(signingServiceListHandler([FIRST]).handler);

      renderWithProviders(<Harness reported={[]} initial={SECOND.pulp_href} />);

      await screen.findByRole('option', { name: 'zz-apt-release (AAAA1111)' });
      expect(await select()).toHaveValue(SECOND.pulp_href);
      expect(
        screen.getByRole('option', { name: 'Set (name not readable)' }),
      ).toBeInTheDocument();
    });

    describe('when the server holds more services than the choice offers', () => {
      const many = Array.from({ length: 1001 }, (_, index) =>
        signingService({
          name: `zz-service-${String(index).padStart(4, '0')}`,
          pubkey_fingerprint: 'CCCC3333',
        }),
      );
      // sorted by name, so the last one is cut from the first page
      const beyond = many[1000];

      it('names a service beyond the offered ones by reading it by its address, and keeps it selected', async () => {
        server.use(
          signingServiceListHandler(many).handler,
          http.get(`*${beyond.pulp_href}`, () => HttpResponse.json(beyond)),
        );

        renderWithProviders(
          <Harness reported={[]} initial={beyond.pulp_href} />,
        );

        expect(
          await screen.findByRole('option', {
            name: 'zz-service-1000 (CCCC3333)',
          }),
        ).toBeEnabled();
        expect(screen.queryByText('Set (name not readable)')).toBeNull();
        expect(await select()).toHaveValue(beyond.pulp_href);
      });

      it('still calls it unreadable when the account may not read that service', async () => {
        server.use(
          signingServiceListHandler(many).handler,
          http.get(`*${beyond.pulp_href}`, () =>
            HttpResponse.json({ detail: 'no' }, { status: 403 }),
          ),
        );

        renderWithProviders(
          <Harness reported={[]} initial={beyond.pulp_href} />,
        );

        expect(
          await screen.findByRole('option', {
            name: 'Set (name not readable)',
          }),
        ).toBeDisabled();
      });
    });

    it('does not read a service by its address when the choice offers every service', async () => {
      const reads: string[] = [];
      server.use(
        signingServiceListHandler([FIRST]).handler,
        http.get(`*${SECOND.pulp_href}`, ({ request }) => {
          reads.push(request.url);
          return HttpResponse.json(SECOND);
        }),
      );

      renderWithProviders(<Harness reported={[]} initial={SECOND.pulp_href} />);

      await screen.findByRole('option', { name: 'Set (name not readable)' });
      expect(reads).toStrictEqual([]);
    });

    describe('when the list is refused', () => {
      const refuse = () =>
        server.use(
          http.get('*/pulp/api/v3/signing-services/', () =>
            HttpResponse.json(
              { detail: 'You do not have permission to perform this action.' },
              { status: 403 },
            ),
          ),
        );

      it('shows a service as set with an unreadable name, disabled, with the reason', async () => {
        refuse();
        const reported: (string | null)[] = [];

        renderWithProviders(
          <Harness reported={reported} initial={FIRST.pulp_href} />,
        );

        expect(
          await screen.findByText(
            'Signing services cannot be listed with this account',
          ),
        ).toBeInTheDocument();
        const field = await select();
        expect(field).toBeDisabled();
        expect(field).toHaveValue(FIRST.pulp_href);
        expect(
          screen.getByRole('option', { name: 'Set (name not readable)' }),
        ).toBeInTheDocument();
        expect(reported).toStrictEqual([]);
      });

      it('shows None, disabled, for a repository without a service', async () => {
        refuse();

        renderWithProviders(<Harness reported={[]} />);

        await screen.findByText(
          'Signing services cannot be listed with this account',
        );
        const field = await select();
        expect(field).toBeDisabled();
        expect(field).toHaveValue('');
        expect(
          Array.from(field.querySelectorAll('option')).map(
            (option) => option.textContent,
          ),
        ).toStrictEqual(['None']);
      });

      it('offers no Retry, because asking again is refused again', async () => {
        refuse();

        renderWithProviders(<Harness reported={[]} />);

        await screen.findByText(
          'Signing services cannot be listed with this account',
        );
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
      });
    });

    describe('when the list fails', () => {
      it('holds the value read-only with the failure and a Retry that reads again, never an empty select', async () => {
        let failing = true;
        server.use(
          http.get('*/pulp/api/v3/signing-services/', () =>
            failing
              ? HttpResponse.json({ detail: 'boom' }, { status: 500 })
              : HttpResponse.json({
                  count: 1,
                  next: null,
                  previous: null,
                  results: [
                    {
                      pulp_href: FIRST.pulp_href,
                      name: FIRST.name,
                      pubkey_fingerprint: FIRST.pubkey_fingerprint,
                    },
                  ],
                }),
          ),
        );

        const { user } = renderWithProviders(
          <Harness reported={[]} initial={FIRST.pulp_href} />,
        );

        expect(
          await screen.findByText(/Signing services could not be loaded/),
        ).toBeInTheDocument();
        const field = await select();
        expect(field).toBeDisabled();
        expect(field).toHaveValue(FIRST.pulp_href);
        expect(
          screen.getByRole('option', { name: 'Set (name not readable)' }),
        ).toBeInTheDocument();

        failing = false;
        await user.click(screen.getByRole('button', { name: 'Retry' }));

        await screen.findByRole('option', {
          name: 'zz-apt-release (AAAA1111)',
        });
        await waitFor(() => expect(field).toBeEnabled());
        expect(field).toHaveValue(FIRST.pulp_href);
        expect(
          screen.queryByText(/Signing services could not be loaded/),
        ).toBeNull();
      });
    });
  },
);
