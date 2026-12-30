/**
 * Update checks and installation.
 *
 * The release itself carries the answer: the workflow publishes a small
 * update.json next to the installer, and the app reads it from the permanent
 * "latest" address. A release can be marked mandatory, and then the app
 * refuses to go on until it is installed — which is the point of a forced
 * update: an old build talking to a server that has moved on is worse than a
 * minute of waiting.
 */
import { app, BrowserWindow, shell } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { net } from 'electron';

const FEED_URL = 'https://github.com/davidggjg/Zovexpc1/releases/latest/download/update.json';
const INSTALLER_URL = 'https://github.com/davidggjg/Zovexpc1/releases/latest/download/ZOVEX-Setup.exe';

export interface UpdateInfo {
  version: string;
  mandatory: boolean;
  notes: string;
  url: string;
  /** True when this build is older than the published one. */
  outdated: boolean;
  current: string;
}

/** Compares "1.2.10" style versions. */
export function compareVersions(a: string, b: string): number {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

let cached: UpdateInfo | null = null;

export async function checkForUpdate(force = false): Promise<UpdateInfo | null> {
  if (cached && !force) return cached;
  try {
    const res = await net.fetch(`${FEED_URL}?t=${Date.now()}`, { redirect: 'follow' });
    if (!res.ok) return cached;
    const feed = (await res.json()) as Partial<UpdateInfo>;
    const version = String(feed.version ?? '').trim();
    if (!version) return cached;
    const current = app.getVersion();
    cached = {
      version,
      mandatory: feed.mandatory === true,
      notes: typeof feed.notes === 'string' ? feed.notes : '',
      url: typeof feed.url === 'string' && feed.url ? feed.url : INSTALLER_URL,
      outdated: compareVersions(current, version) < 0,
      current,
    };
    return cached;
  } catch {
    return cached;
  }
}

export interface DownloadProgress {
  received: number;
  total: number;
}

/**
 * Downloads the installer and runs it. The app has to quit for the installer
 * to replace its files, so it quits as soon as the installer is launched.
 */
export async function downloadAndInstall(
  onProgress: (p: DownloadProgress) => void,
): Promise<{ ok: boolean; error?: string }> {
  const info = await checkForUpdate(true);
  const url = info?.url ?? INSTALLER_URL;
  const target = path.join(app.getPath('temp'), `ZOVEX-Setup-${info?.version ?? 'latest'}.exe`);

  try {
    const res = await net.fetch(url, { redirect: 'follow' });
    if (!res.ok || !res.body) return { ok: false, error: `ההורדה נכשלה (${res.status})` };

    const total = Number(res.headers.get('content-length') ?? 0);
    let received = 0;
    const chunks: Buffer[] = [];
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      chunks.push(chunk);
      received += chunk.length;
      onProgress({ received, total });
    }
    fs.writeFileSync(target, Buffer.concat(chunks));

    if (process.platform !== 'win32') {
      // Nothing to run here; hand the file over instead.
      void shell.openPath(target);
      return { ok: true };
    }

    // Detached, so closing this process does not take the installer with it.
    const child = spawn(target, [], { detached: true, stdio: 'ignore' });
    child.unref();
    setTimeout(() => {
      for (const win of BrowserWindow.getAllWindows()) win.destroy();
      app.quit();
      app.exit(0);
    }, 1200);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'ההורדה נכשלה' };
  }
}
