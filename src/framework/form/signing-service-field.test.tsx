import { screen } from '@testing-library/react';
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
}: {
  reported: (string | null)[];
  initial?: string | null;
}) {
  const [value, setValue] = useState<string | null>(initial);

  return (
    <SigningServiceField
      id='signing_service'
      value={value}
      isDisabled={false}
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
  },
);
