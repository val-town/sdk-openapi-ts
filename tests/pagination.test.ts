import { describe, expect, it } from 'vitest';
import ValTown, { CursorPage, type CursorPageShape } from '../src/index';

interface Item {
  id: string;
}

/**
 * A mock list endpoint that pages through `links.next`, mirroring how Val
 * Town's list endpoints return `{ data, links }`.
 */
function pagedMock(pages: Item[][]) {
  const calls: string[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    const idx = Number(url.searchParams.get('page') ?? '1');
    calls.push(request.url);
    const body: CursorPageShape<Item> = {
      data: pages[idx - 1] ?? [],
      links: { self: request.url },
    };
    if (idx < pages.length) {
      url.searchParams.set('page', String(idx + 1));
      body.links.next = url.toString();
    }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetch, calls };
}

const PAGES: Item[][] = [
  [{ id: 'a1' }, { id: 'a2' }],
  [{ id: 'b1' }],
  [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }],
];

describe('auto-pagination', () => {
  it('iterates every item across all pages with for-await (unawaited)', async () => {
    const { fetch, calls } = pagedMock(PAGES);
    const client = new ValTown({ bearerToken: 'x', fetch });

    const all: string[] = [];
    for await (const item of client.paginate(
      (params: { limit: number }) => client.vals.list(params),
      { limit: 2 },
    )) {
      all.push(item.id);
    }

    expect(all).toEqual(['a1', 'a2', 'b1', 'c1', 'c2', 'c3']);
    // 1 initial + 2 follow-up page requests
    expect(calls.filter((u) => !u.includes('page='))).toHaveLength(1);
    expect(calls.filter((u) => u.includes('page='))).toHaveLength(2);
  });

  it('exposes hasNextPage / getNextPage on the resolved page', async () => {
    const { fetch } = pagedMock(PAGES);
    const client = new ValTown({ bearerToken: 'x', fetch });

    const page = await client.paginate(
      (params: { limit: number }) => client.vals.list(params),
      { limit: 2 },
    );

    expect(page).toBeInstanceOf(CursorPage);
    expect(page.data).toEqual([{ id: 'a1' }, { id: 'a2' }]);
    expect(page.hasNextPage()).toBe(true);

    const next = await page.getNextPage();
    expect(next.data).toEqual([{ id: 'b1' }]);
    expect(next.links.next).toBeTruthy();
  });

  it('returns hasNextPage() === false on the terminal page', async () => {
    const { fetch } = pagedMock([[{ id: 'solo' }]]);
    const client = new ValTown({ bearerToken: 'x', fetch });

    const page = await client.paginate(
      (params: { limit: number }) => client.vals.list(params),
      { limit: 10 },
    );

    expect(page.data).toEqual([{ id: 'solo' }]);
    expect(page.links.next).toBeUndefined();
    expect(page.hasNextPage()).toBe(false);
  });

  it('throws from getNextPage when there is no next page', async () => {
    const { fetch } = pagedMock([[{ id: 'solo' }]]);
    const client = new ValTown({ bearerToken: 'x', fetch });
    const page = await client.paginate(
      (params: { limit: number }) => client.vals.list(params),
      { limit: 10 },
    );
    await expect(page.getNextPage()).rejects.toThrow(/No next page/);
  });

  it('sends the bearer token on follow-up page requests', async () => {
    const { fetch } = pagedMock([[{ id: 'a' }], [{ id: 'b' }]]);
    const authHeaders: (string | null)[] = [];
    const original = fetch;
    const client = new ValTown({
      bearerToken: 'tok',
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        authHeaders.push(request.headers.get('authorization'));
        return original(input, init);
      },
    });

    const all: string[] = [];
    for await (const item of client.paginate(
      (params: { limit: number }) => client.vals.list(params),
      { limit: 1 },
    )) {
      all.push(item.id);
    }
    expect(all).toEqual(['a', 'b']);
    // first page is served by the generated list() (which sets the header),
    // follow-ups by the paginate helper (which must too)
    expect(authHeaders.every((h) => h === 'Bearer tok')).toBe(true);
  });
});