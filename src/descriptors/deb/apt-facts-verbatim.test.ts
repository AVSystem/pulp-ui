import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from 'src/test-utils/server';
import { aptFacts } from './apt-facts';

const API = '/pulp/api/v3';
const VERBATIM = `${API}/publications/deb/verbatim/00000000-0000-4000-8000-000000000002/`;
const VERSION = `${API}/repositories/deb/apt/00000000-0000-4000-8000-000000000001/versions/3/`;

describe(
  'Integration: the apt facts of a verbatim publication through the entities',
  { tags: ['integration'] },
  () => {
    it('reads the version of the verbatim publication by its address, then the release files of that version', async () => {
      const seen: string[] = [];
      server.use(
        http.get(`*${VERBATIM}`, ({ request }) => {
          seen.push(`${new URL(request.url).pathname}`);
          return HttpResponse.json({
            pulp_href: VERBATIM,
            repository_version: VERSION,
          });
        }),
        http.get(`*${API}/content/deb/release_files/`, ({ request }) => {
          const query = new URL(request.url).searchParams;
          seen.push(`release_files ${query.get('repository_version')}`);
          return HttpResponse.json({
            count: 2,
            next: null,
            previous: null,
            results: [
              { distribution: 'stable' },
              { distribution: 'stable' },
              { distribution: 'bookworm' },
            ],
          });
        }),
      );

      const facts = await aptFacts({
        publication: VERBATIM,
        repositoryVersion: null,
        repository: null,
      });

      expect(facts.suites).toEqual([
        { name: 'bookworm', components: null },
        { name: 'stable', components: null },
      ]);
      expect(facts.signed).toBeNull();
      expect(seen).toEqual([VERBATIM, `release_files ${VERSION}`]);
    });
  },
);
