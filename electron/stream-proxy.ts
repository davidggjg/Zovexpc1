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

/** Video handles live in the main process only and are never written to disk. */
const videos = new Map<string, VideoToken>();
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

/**
 * Key for sealing segment addresses, made fresh each run and never stored.
 *
 * Segment addresses are not kept in a table. A playlist can list thousands of
 * segments — one channel here lists over eight thousand — and any table with
 * a bound would evict entries the player still needs, which is exactly how a
 * channel freezes a minute in. Sealing the address into the handle itself
 * keeps the real URL out of the page with nothing to run out of.
 */
const segmentKey = crypto.randomBytes(32);

const newToken = (): string => crypto.randomBytes(18).toString('base64url');

/** Drops video handles that no one can still be using. */
function sweep(): void {
  const cutoff = Date.now() - TOKEN_TTL_MS;
  for (const [key, value] of videos) if (value.at < cutoff) videos.delete(key);
}

function sealUrl(url: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', segmentKey, iv);
  const body = Buffer.concat([cipher.update(url, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

function unsealUrl(token: string): string | null {
  try {
    const raw = Buffer.from(token, 'base64url');
    if (raw.length < 29) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', segmentKey, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const url = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    return /^https?:\/\//i.test(url) ? url : null;
  } catch {
    return null;                       // tampered with, or from a previous run
  }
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

  // Playing straight from the source is the path the website and the phone
  // app use, and it is the one that behaves. The pipe buys address privacy,
  // and for films it also renews a signature that has expired mid-play; for a
  // live channel it has to rewrite a playlist of thousands of segments every
  // few seconds, which is where it earns its trouble.
  const protection = getSettings().linkProtection;
  const proxied = protection === 'all' || (protection === 'vod' && !item.is_live);
  if (!proxied) return { kind: source.kind, url: source.url };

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
  return `${STREAM_SCHEME}://s/${sealUrl(url)}`;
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
  // Deliberately not forwarding request.signal: Electron aborts it as soon as
  // the handler returns, which cancels the upstream before a single byte has
  // been read — measured as a live channel that never buffers at all. The
  // stream's own backpressure stops the pull when the player stops reading.
  // Guards the connection only: net.fetch resolves when the headers arrive,
  // so clearing the timer there leaves the body free to stream for as long as
  // it needs. Without this a CDN that accepts the connection and then says
  // nothing would hang the player until its own timeout, every retry.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 20000);
  try {
    return await net.fetch(url, { method: 'GET', headers, redirect: 'follow', signal: abort.signal });
  } finally {
    clearTimeout(timer);
  }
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
        const url = unsealUrl(token);
        if (!url) {
          if (process.env.ZOVEX_PROXY_LOG) console.log('[proxy] segment handle not readable');
          return new Response('gone', { status: 410 });
        }
        const upstream = await fetchUpstream(url, request);
        if (process.env.ZOVEX_PROXY_LOG) {
          console.log(`[proxy] seg upstream ${upstream.status} type=${upstream.headers.get('content-type') ?? '-'}`
            + ` hls=${isHlsUrl(url)} len=${upstream.headers.get('content-length') ?? '-'}`);
        }
        // A playlist can point at another playlist; rewrite that one too.
        if (isHlsUrl(url) && upstream.ok) {
          const body = rewritePlaylist(await upstream.text(), url);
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
}
