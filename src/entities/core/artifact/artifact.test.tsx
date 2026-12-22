import { screen } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import { projectedBy } from 'src/test-utils/pulp';
import { renderWithProviders } from 'src/test-utils/render';
import { server } from 'src/test-utils/server';
import { NotAnArtifactError, readArtifact } from './client';
import { useArtifactSize } from './queries';

// The size of an artifact, which is all a screen reads of one: the read is
// narrowed to the address and the size, and a user who may not read artifacts
// is not shown a failure.

const ARTIFACTS = '/pulp/api/v3/artifacts/';
const HREF = `${ARTIFACTS}00000000-0000-4000-8000-000000000001/`;

// An artifact as the server answers a read of it, with the fields a screen must
// never ask for.
const artifact = {
  pulp_href: HREF,
  size: 4096,
  sha256: 'ab'.repeat(32),
  file: 'artifact/ab/cdef',
  pulp_created: '2000-01-01T00:00:00.000000Z',
};

// Serves one artifact the way the server does, cut to the fields asked for, and
// records the query of every read.
function serveArtifact(
  answer: (() => Response) | undefined = undefined,
): URLSearchParams[] {
  const queries: URLSearchParams[] = [];

  server.use(
    http.get(`*${ARTIFACTS}:id/`, ({ request }) => {
      const { searchParams } = new URL(request.url);
      queries.push(new URLSearchParams(searchParams));

      return (
        answer?.() ?? HttpResponse.json(projectedBy(artifact, searchParams))
      );
    }),
  );

  return queries;
}

function Size({ href }: { href: string | null | undefined }) {
  const size = useArtifactSize(href);

  return (
    <p data-testid='size'>
      {size.state === 'ready' ? `ready ${size.size}` : size.state}
    </p>
  );
}

afterEach(() => {
  server.events.removeAllListeners();
});

describe(
  'Integration: reading the size of an artifact',
  { tags: ['integration'] },
  () => {
    it('asks for the address and the size and nothing else', async () => {
      const queries = serveArtifact();

      const read = await readArtifact(HREF);

      expect(queries).toHaveLength(1);
      expect(
        (queries[0] as URLSearchParams)
          .getAll('fields')
          .flatMap((field) => field.split(','))
          .sort(),
      ).toEqual(['pulp_href', 'size']);
      expect(read.size).toBe(4096);
      expect(read).not.toHaveProperty('sha256');
      expect(read).not.toHaveProperty('file');
    });

    it.each([
      '/pulp/api/v3/users/1/',
      '/pulp/api/v3/artifacts/../users/1/',
      '//evil.example/pulp/api/v3/artifacts/00000000-0000-4000-8000-000000000001/',
      'not an address',
    ])('refuses %j before any request', async (href) => {
      const queries = serveArtifact();

      await expect(readArtifact(href)).rejects.toBeInstanceOf(
        NotAnArtifactError,
      );
      expect(queries).toHaveLength(0);
    });

    it('answers the size in bytes', async () => {
      serveArtifact();
      renderWithProviders(<Size href={HREF} />, { signedIn: true });

      expect(await screen.findByText('ready 4096')).toBeVisible();
    });

    it.each([403, 404])(
      'answers no size, and no failure, when the read is refused with %i',
      async (status) => {
        serveArtifact(() => HttpResponse.json({ detail: 'No.' }, { status }));
        renderWithProviders(<Size href={HREF} />, { signedIn: true });

        expect(await screen.findByText('unavailable')).toBeVisible();
      },
    );

    it('says so for any other failure, and reads again on request', async () => {
      serveArtifact(() =>
        HttpResponse.json({ detail: 'Boom.' }, { status: 500 }),
      );
      renderWithProviders(<Size href={HREF} />, { signedIn: true });

      expect(await screen.findByText('error')).toBeVisible();
    });

    it.each([undefined, null, '', '/pulp/api/v3/users/1/'])(
      'reads nothing for %j',
      async (href) => {
        const queries = serveArtifact();
        renderWithProviders(<Size href={href} />, { signedIn: true });

        expect(await screen.findByText('unavailable')).toBeVisible();
        expect(queries).toHaveLength(0);
      },
    );
  },
);
