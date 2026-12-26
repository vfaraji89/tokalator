// Copied from tokalator-extension-vs/src/core/coach/fetch.pure.ts by scripts/sync.mjs. Do not edit.
/**
 * Conditional, rate-limited download of a public page. Sends no user data: only the cache validators.
 * Pure: the caller passes fetch and stores the body and metadata.
 */

export const FETCH_EVERY_MS = 86_400_000;
export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_BYTES = 8 * 1024 * 1024;

export interface FetchMeta {
  etag?: string;
  lastModified?: string;
  checkedAt: number;
}

export type FetchFn = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export type FetchResult =
  | { status: 'fresh'; meta: FetchMeta }
  | { status: 'unchanged'; meta: FetchMeta }
  | { status: 'updated'; meta: FetchMeta; body: string }
  | { status: 'failed'; meta: FetchMeta; error: string };

export async function fetchIfStale(
  url: string,
  meta: FetchMeta | undefined,
  opts: { fetch: FetchFn; now: number; hasBody: boolean; everyMs?: number; timeoutMs?: number },
): Promise<FetchResult> {
  const prev: FetchMeta = meta ?? { checkedAt: 0 };
  if (opts.hasBody && opts.now - prev.checkedAt < (opts.everyMs ?? FETCH_EVERY_MS)) return { status: 'fresh', meta: prev };
  const headers: Record<string, string> = {};
  if (opts.hasBody && prev.etag) headers['If-None-Match'] = prev.etag;
  if (opts.hasBody && prev.lastModified) headers['If-Modified-Since'] = prev.lastModified;
  const checked = { ...prev, checkedAt: opts.now };
  try {
    const res = await opts.fetch(url, { headers, signal: AbortSignal.timeout(opts.timeoutMs ?? FETCH_TIMEOUT_MS) });
    if (res.status === 304 && opts.hasBody) return { status: 'unchanged', meta: checked };
    if (res.status !== 200) return { status: 'failed', meta: checked, error: `HTTP ${res.status}` };
    const body = await res.text();
    if (body.length > MAX_BYTES) return { status: 'failed', meta: checked, error: 'too large' };
    return {
      status: 'updated',
      body,
      meta: { checkedAt: opts.now, ...(res.headers.get('etag') && { etag: res.headers.get('etag')! }), ...(res.headers.get('last-modified') && { lastModified: res.headers.get('last-modified')! }) },
    };
  } catch (err) {
    return { status: 'failed', meta: checked, error: err instanceof Error ? err.message : String(err) };
  }
}
