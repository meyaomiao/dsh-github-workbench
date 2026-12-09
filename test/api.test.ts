import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  GhError,
  listIssues,
  listPulls,
  patchIssue,
  searchInboxCreatedSince,
} from '../src/api.ts';

function mockResponse(
  status: number,
  body: unknown,
  opts?: { headers?: Record<string, string>; rawTextError?: boolean },
): Response {
  const map = new Map<string, string>();
  for (const [k, v] of Object.entries(opts?.headers ?? {})) {
    map.set(k.toLowerCase(), v);
  }
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) => map.get(name.toLowerCase()) ?? null,
    },
    json: async () => {
      if (opts?.rawTextError) throw new SyntaxError('Unexpected end of JSON input');
      return body;
    },
  } as unknown as Response;
}

async function withMockFetch(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
  fn: () => Promise<void>,
): Promise<void> {
  const original = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) =>
    handler(String(input), init)) as typeof fetch;
  try {
    await fn();
  } finally {
    globalThis.fetch = original;
  }
}

describe('GitHub API 422 处理与 Search → REST 回退', () => {
  const ref = { owner: 'octo', repo: 'workbench' };

  it('空 JSON body 或无 body 的 HTTP 422 使用干净兜底文案,不留悬空冒号', async () => {
    for (const rawTextError of [false, true]) {
      await withMockFetch(
        async () => mockResponse(422, {}, { rawTextError }),
        async () => {
          await assert.rejects(
            () => patchIssue(ref, 17, { state: 'closed' }),
            (err: unknown) => {
              assert.ok(err instanceof GhError);
              assert.equal(err.status, 422);
              assert.equal(err.message, '请求被 GitHub 拒绝(HTTP 422)：参数校验失败');
              assert.ok(!/[:：]\s*$/.test(err.message), '422 文案不应以悬空冒号结尾');
              return true;
            },
          );
        },
      );
    }
  });

  it('带 errors[] 的 HTTP 422 拼出完整明细', async () => {
    await withMockFetch(
      async () => mockResponse(422, {
        message: 'Validation Failed',
        errors: [{ resource: 'Search', field: 'q', code: 'missing' }],
      }),
      async () => {
        await assert.rejects(
          () => patchIssue(ref, 11, { title: '' }),
          (err: unknown) => {
            assert.ok(err instanceof GhError);
            assert.equal(err.status, 422);
            assert.equal(err.message, '请求被 GitHub 拒绝(HTTP 422):Validation Failed · Search.q missing');
            return true;
          },
        );
      },
    );
  });

  it('listIssues 首屏 Search 422 回退 REST /issues 并滤除 PR,后续 REST nextUrl 续走 REST', async () => {
    const urls: string[] = [];
    await withMockFetch(
      async (url) => {
        urls.push(url);
        if (url.includes('/search/issues')) {
          return mockResponse(422, {
            message: 'Validation Failed',
            errors: [{ resource: 'Search', field: 'q', code: 'invalid' }],
          });
        }
        if (url.includes('page=2')) {
          return mockResponse(200, [
            { number: 3, title: 'second page issue', state: 'open', html_url: '', user: null, created_at: '', updated_at: '', closed_at: null, comments: 0, labels: [], body: null },
          ]);
        }
        return mockResponse(
          200,
          [
            { number: 1, title: 'real issue', state: 'open', html_url: '', user: null, created_at: '', updated_at: '', closed_at: null, comments: 0, labels: [], body: null },
            { number: 2, title: 'a pull request', state: 'open', html_url: '', user: null, created_at: '', updated_at: '', closed_at: null, comments: 0, labels: [], body: null, pull_request: { url: 'https://api.github.com/repos/octo/workbench/pulls/2' } },
          ],
          { headers: { link: '<https://api.github.com/repositories/42/issues?state=open&page=2>; rel="next"' } },
        );
      },
      async () => {
        const page1 = await listIssues(ref, 'open', 'created');
        assert.deepEqual(page1.items.map((x) => x.number), [1]);
        assert.equal(page1.totalCount, null);
        assert.equal(page1.nextUrl, 'https://api.github.com/repositories/42/issues?state=open&page=2');

        const page2 = await listIssues(ref, 'open', 'created', page1.nextUrl!);
        assert.deepEqual(page2.items.map((x) => x.number), [3]);
        assert.equal(urls.filter((u) => u.includes('/search/issues')).length, 1);
      },
    );
  });

  it('listPulls 首屏 Search 422 回退 REST /pulls 并按 merged_at 区分 closed / merged', async () => {
    await withMockFetch(
      async (url) => {
        if (url.includes('/search/issues')) {
          return mockResponse(422, { message: 'Validation Failed', errors: [{ resource: 'Search', field: 'q', code: 'missing' }] });
        }
        return mockResponse(200, [
          { number: 10, title: 'merged pr', state: 'closed', merged_at: '2026-01-01T00:00:00Z' },
          { number: 11, title: 'unmerged pr', state: 'closed', merged_at: null },
        ]);
      },
      async () => {
        const merged = await listPulls(ref, 'merged', 'updated');
        assert.deepEqual(merged.items.map((x) => x.number), [10]);
        const closed = await listPulls(ref, 'closed', 'updated');
        assert.deepEqual(closed.items.map((x) => x.number), [11]);
      },
    );
  });

  it('Search 翻页(pageUrl 为 Search URL)422 不回退 REST;收件箱跨仓 Search 422 不回退 REST', async () => {
    await withMockFetch(
      async () => mockResponse(422, {
        message: 'Validation Failed',
        errors: [{ message: 'cannot be searched', resource: 'Search', field: 'q', code: 'invalid' }],
      }),
      async () => {
        await assert.rejects(
          () => listIssues(ref, 'open', 'created', '/search/issues?q=repo:octo/workbench&page=2'),
          (err: unknown) => err instanceof GhError && err.status === 422 && /cannot be searched/.test(err.message),
        );
        await assert.rejects(
          () => searchInboxCreatedSince(['octo/workbench'], '2026-01-01T00:00:00Z', null),
          (err: unknown) => err instanceof GhError && err.status === 422 && /cannot be searched/.test(err.message),
        );
      },
    );
  });
});
