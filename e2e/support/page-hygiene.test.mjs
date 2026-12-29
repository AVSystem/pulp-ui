// @vitest-environment node
// Tests of the judgement helpers of the page hygiene check that need no browser.
import { describe, expect, it } from 'vitest';
import { isCancelled, repeatedRequests } from './page-hygiene.ts';

describe('repeatedRequests', () => {
  it('names the requests sent more than once with their count', () => {
    const counts = new Map([
      ['GET /pulp/api/v3/status/', 1],
      ['GET /pulp/api/v3/tasks/?limit=1', 2],
      ['POST /pulp/api/v3/x/', 3],
    ]);
    expect(repeatedRequests(counts)).toEqual([
      'GET /pulp/api/v3/tasks/?limit=1 x2',
      'POST /pulp/api/v3/x/ x3',
    ]);
  });

  it('is empty when every request was sent once', () => {
    expect(repeatedRequests(new Map([['GET /pulp/api/a/', 1]]))).toEqual([]);
  });
});

describe('isCancelled', () => {
  it('treats only a cancellation by the browser as not a failure', () => {
    expect(isCancelled('net::ERR_ABORTED')).toBe(true);
    expect(isCancelled('net::ERR_CONNECTION_RESET')).toBe(false);
    expect(isCancelled(undefined)).toBe(false);
  });
});
