/**
 * Playback proxy.
 *
 * Streams are served from the server over signed, expiring URLs. If the
 * renderer holds one, it is in the DOM, in the dev tools network panel and in
 * anything that can read the page — and it is a working link to the file for
 * as long as the signature lasts. So the renderer never sees one: it plays
 * from zvstream://v/<token>, and this module, in the main process, resolves
 * the token, fetches the bytes and passes them through.
 *
 * It also makes playback sturdier. A token maps to an item, not to a URL, so
 * when a signature expires mid-film the proxy fetches a new one and the
 * player never notices.
 */
import { net, protocol } from 'electron';
import crypto from 'node:crypto';
import { buildSource, isHlsUrl } from '../shared/source';
import type { PlaybackKind } from '../shared/source';
import { fetchItem } from './api';
import { getSettings } from './store';

export const STREAM_SCHEME = 'zvstream';

/** Registered before the app is ready; media needs the streaming privilege. */
export const STREAM_SCHEME_PRIVILEGES = {
  scheme: STREAM_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
};

interface VideoToken {
  itemId: string;
  url: string;          // last known signed URL
  kind: PlaybackKind;
  at: number;
}

/** Tokens live in the main process only and are never written to disk. */
const videos = new Map<string, VideoToken>();
const segments = new Map<string, { url: string; at: number }>();
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

const newToken = (): string => crypto.randomBytes(18).toString('base64url');

function sweep(): void {
  const cutoff = Date.now() - TOKEN_TTL_MS;
  for (const [key, value] of videos) if (value.at < cutoff) videos.delete(key);
  for (const [key, value] of segments) if (value.at < cutoff) segments.delete(key);
}

export interface OpenedStream {
  kind: PlaybackKind;
  /** zvstream:// handle for native and HLS; the real URL only for embeds. */
  url: string | null;
  reason?: string;
}

/**
 * Resolves an item to something the player can use. The signed URL stays
 * here; the renderer receives an opaque handle.
 */
export async function openStream(itemId: string): Promise<OpenedStream> {
  sweep();
  const origin = (getSettings().serverUrl || '').replace(/\/+$/, '');
  const item = await fetchItem(itemId);
  if (!item) return { kind: 'none', url: null, reason: 'הפריט לא נמצא בשרת' };

  const source = buildSource(item, origin);
  if (!source.url || source.kind === 'none') {
    return { kind: 'none', url: null, reason: source.reason ?? 'אין מקור וידאו' };
  }
  // An embed is a third-party page in an iframe, not one of our signed links.
  if (source.kind === 'embed') return { kind: 'embed', url: source.url };

  const token = newToken();
  videos.set(token, { itemId, url: source.url, kind: source.kind, at: Date.now() });
  return { kind: source.kind, url: `${STREAM_SCHEME}://v/${token}` };
}

/** Re-reads the item to replace a signature that the server has refused. */
async function refreshToken(token: string, entry: VideoToken): Promise<string | null> {
  const origin = (getSettings().serverUrl || '').replace(/\/+$/, '');
  const item = await fetchItem(entry.itemId);
  if (!item) return null;
  const fresh = buildSource(item, origin);
  if (!fresh.url || fresh.kind === 'none' || fresh.kind === 'embed') return null;
  videos.set(token, { ...entry, url: fresh.url, at: Date.now() });
  return fresh.url;
}

function mintSegment(url: string): string {
  const token = newToken();
  segments.set(token, { url, at: Date.now() });
  return `${STREAM_SCHEME}://s/${token}`;
}

/**
 * Rewrites a playlist so every URI inside it also goes through the proxy.
 * Without this the manifest would hand the renderer the very URLs this
 * module exists to keep out of it.
 */
function rewritePlaylist(text: string, baseUrl: string): string {
  const base = new URL(baseUrl);
  const absolute = (uri: string): string => {
    try { return new URL(uri, base).toString(); } catch { return uri; }
  };
  return text
    .split('\n')
    .map((rawLine) => {
      const line = rawLine.trim();
      if (!line) return rawLine;
      if (line.startsWith('#')) {
        // Keys, maps and renditions carry their target in URI="…".
        return rawLine.replace(/URI="([^"]+)"/g, (_m, uri: string) => `URI="${mintSegment(absolute(uri))}"`);
      }
      return mintSegment(absolute(line));
    })
    .join('\n');
}

function passthroughHeaders(upstream: Headers): Headers {
  const headers = new Headers();
  for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control', 'etag', 'last-modified']) {
    const value = upstream.get(name);
    if (value) headers.set(name, value);
  }
  return headers;
}

async function fetchUpstream(url: string, request: Request): Promise<Response> {
  const headers = new Headers();
  const range = request.headers.get('range');
  if (range) headers.set('range', range);
  // The server identifies the app, not the page that asked.
  headers.set('user-agent', 'ZovexDesktop');
  // The player opens a request for the whole file, then cancels it as soon as
  // it has what it needs — and does the same on every seek. Without passing
  // the cancellation on, each of those would leave a download of the entire
  // film running here, eating bandwidth and memory for the rest of the
  // session.
  return net.fetch(url, { method: 'GET', headers, redirect: 'follow', signal: request.signal });
}

export function registerStreamProtocol(): void {
  protocol.handle(STREAM_SCHEME, async (request) => {
    let parsed: URL;
    try { parsed = new URL(request.url); } catch { return new Response('bad request', { status: 400 }); }

    const kind = parsed.hostname;           // "v" for a video, "s" for a segment
    const token = parsed.pathname.replace(/^\/+/, '');
    if (!token) return new Response('not found', { status: 404 });

    if (process.env.ZOVEX_PROXY_LOG) {
      console.log(`[proxy] ${request.method} ${kind}/${token.slice(0, 6)} range=${request.headers.get('range') ?? '-'}`);
    }

    try {
      if (kind === 's') {
        const entry = segments.get(token);
        if (!entry) return new Response('gone', { status: 410 });
        const upstream = await fetchUpstream(entry.url, request);
        // A playlist can point at another playlist; rewrite that one too.
        if (isHlsUrl(entry.url) && upstream.ok) {
          const body = rewritePlaylist(await upstream.text(), entry.url);
          return new Response(body, { status: 200, headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
        }
        return new Response(upstream.body, { status: upstream.status, headers: passthroughHeaders(upstream.headers) });
      }

      if (kind !== 'v') return new Response('not found', { status: 404 });
      const entry = videos.get(token);
      if (!entry) return new Response('gone', { status: 410 });

      let upstream = await fetchUpstream(entry.url, request);
      // 403 is what an expired signature looks like. Get a new one and retry
      // once, so a long film does not stop when its link ages out.
      if (upstream.status === 403 || upstream.status === 401) {
        const fresh = await refreshToken(token, entry);
        if (fresh) upstream = await fetchUpstream(fresh, request);
      }

      if (process.env.ZOVEX_PROXY_LOG) {
        console.log(`[proxy] upstream ${upstream.status} len=${upstream.headers.get('content-length') ?? '-'}`
          + ` range=${upstream.headers.get('content-range') ?? '-'} type=${upstream.headers.get('content-type') ?? '-'}`);
      }
      const current = videos.get(token)?.url ?? entry.url;
      if (isHlsUrl(current) && upstream.ok) {
        const body = rewritePlaylist(await upstream.text(), current);
        return new Response(body, { status: 200, headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
      }
      return new Response(upstream.body, { status: upstream.status, headers: passthroughHeaders(upstream.headers) });
    } catch {
      return new Response('upstream failed', { status: 502 });
    }
  });
}

/** Drops every handle; used when the player closes or the user signs out. */
export function clearStreamTokens(): void {
  videos.clear();
  segments.clear();
}
