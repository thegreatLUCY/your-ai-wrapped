// Headless MP4 render: serves the player, drives a Chromium-based browser over the DevTools
// protocol (no npm dependencies), runs window.__wrapped.exportMp4() and writes the file.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { platform, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePayload } from './payload.mjs';
import { startServer } from './serve.mjs';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Small chunks: large DevTools messages make the browser drop the socket.
const CHUNK = 512 * 1024;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function which(name) {
  try {
    const out = execFileSync('which', [name], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    return out || null;
  } catch {
    return null;
  }
}

export function findBrowser() {
  const env = process.env.CHROME_PATH;
  if (env) {
    if (existsSync(env)) return env;
    throw new Error(`CHROME_PATH points to a file that does not exist: ${env}`);
  }
  const os = platform();
  const candidates = [];
  if (os === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else if (os === 'win32') {
    const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
    for (const r of roots) {
      candidates.push(
        path.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(r, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      );
    }
  } else {
    for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) {
      const p = which(name);
      if (p) return p;
    }
  }
  for (const c of candidates) if (existsSync(c)) return c;
  throw new Error('No Chromium-based browser found. Install Google Chrome or set CHROME_PATH to a Chrome, Chromium or Edge executable.');
}

function launchBrowser(exe, profileDir) {
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    '--autoplay-policy=no-user-gesture-required',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1200,2000',
    'about:blank',
  ];
  const child = spawn(exe, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  return new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('Browser did not open its DevTools port in time')), 30000);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Browser exited before it was ready (code ${code})`));
    });
    child.stderr.on('data', (d) => {
      buf += d;
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
      if (m) {
        clearTimeout(timer);
        resolve({ child, wsUrl: m[1] });
      }
    });
  });
}

function cdpConnect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  const pending = new Map();
  let nextId = 0;
  const ready = new Promise((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error('Could not connect to the browser DevTools socket'));
  });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    const p = msg.id !== undefined && pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(`${msg.error.message}`));
    else p.resolve(msg.result ?? {});
  };
  ws.onclose = () => {
    for (const p of pending.values()) p.reject(new Error('Browser connection closed'));
    pending.clear();
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  return { ready, send, close: () => ws.close() };
}

async function evaluate(cdp, sessionId, expression, awaitPromise = false) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true }, sessionId);
  if (r.exceptionDetails) {
    const ex = r.exceptionDetails.exception;
    throw new Error(ex?.description?.split('\n')[0] || r.exceptionDetails.text || 'page script failed');
  }
  return r.result?.value;
}

async function waitForPlayer(cdp, sessionId, child) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('Browser exited while loading the player');
    const ok = await evaluate(cdp, sessionId, '!!(window.__wrapped && window.__wrapped.exportMp4)').catch(() => false);
    if (ok) return;
    await sleep(200);
  }
  throw new Error('The player did not start (window.__wrapped is missing)');
}

// Copies a Blob held in the page (window[name]) out over DevTools in small base64 chunks.
async function readBlob(cdp, sessionId, name, size) {
  const parts = [];
  for (let off = 0; off < size; off += CHUNK) {
    const end = Math.min(size, off + CHUNK);
    const b64 = await evaluate(cdp, sessionId, `(async () => {
      const bytes = new Uint8Array(await window.${name}.slice(${off}, ${end}).arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return btoa(s);
    })()`, true);
    const buf = Buffer.from(b64, 'base64');
    if (buf.length !== end - off) throw new Error('Short read while copying data out of the browser');
    parts.push(buf);
  }
  return Buffer.concat(parts);
}

// song: null (instrumental), { make: true } (new theme song via the proxy), or { bytes, align } (reuse a saved one).
export async function renderMp4({ payload, out, fps = 30, song = null, onSong = null }) {
  const exe = findBrowser();
  const started = Date.now();
  const server = await startServer(PACKAGE_ROOT);
  const profile = await mkdtemp(path.join(tmpdir(), 'your-ai-wrapped-chrome-'));
  let browser = null;
  let cdp = null;
  let cleanupPromise = null;
  const cleanup = () => {
    cleanupPromise ??= (async () => {
      try { cdp?.close(); } catch {}
      if (browser && browser.child.exitCode === null) {
        browser.child.kill('SIGTERM');
        await new Promise((r) => {
          const t = setTimeout(() => { browser.child.kill('SIGKILL'); r(); }, 3000);
          browser.child.once('exit', () => { clearTimeout(t); r(); });
        });
      }
      // Chrome's helper processes (audio, GPU) can hold the stderr pipe open for a while after the
      // browser itself exits, which kept the command waiting ~20 s after the video was written.
      try { browser?.child.stderr?.destroy(); browser?.child.unref(); } catch {}
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
      await server.close();
    })();
    return cleanupPromise;
  };
  const onSigint = () => {
    process.stderr.write('\ninterrupted, cleaning up\n');
    cleanup().finally(() => process.exit(130));
  };
  process.on('SIGINT', onSigint);

  let outFile = null;
  try {
    browser = await launchBrowser(exe, profile);
    cdp = cdpConnect(browser.wsUrl);
    await cdp.ready;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });

    const pageUrl = `${server.url}/player/index.html?video=1#d=${encodePayload(payload)}`;
    const nav = await cdp.send('Page.navigate', { url: pageUrl }, sessionId);
    if (nav.errorText) throw new Error(`Could not open the player: ${nav.errorText}`);
    await waitForPlayer(cdp, sessionId, browser.child);

    let madeSong = null;
    if (song?.make) {
      process.stderr.write('  Writing your theme song (sends only the lyrics; about 2 min)...\n');
      const t0 = Date.now();
      const r = await evaluate(cdp, sessionId, 'window.__wrapped.makeSong()', true).catch((e) => {
        throw new Error(`Theme song failed: ${e.message}. Run again without --song for the instrumental version.`);
      });
      madeSong = { bytes: await readBlob(cdp, sessionId, '__songBlob', r.size), align: r.align, words: r.words ?? null };
      if (onSong) await onSong(madeSong); // saved before the export, so a failed render never wastes a paid song
      process.stderr.write(`  Theme song ready in ${Math.round((Date.now() - t0) / 1000)} s${r.align ? ', slides timed to the vocals' : ' (no word timings, pacing stretched to fit)'}\n`);
    } else if (song?.bytes) {
      await evaluate(cdp, sessionId, 'window.__songParts = []');
      const b64 = song.bytes.toString('base64');
      for (let i = 0; i < b64.length; i += CHUNK) await evaluate(cdp, sessionId, `window.__songParts.push(${JSON.stringify(b64.slice(i, i + CHUNK))})`);
      await evaluate(cdp, sessionId, `window.__wrapped.useSong(window.__songParts, ${JSON.stringify(song.align ?? null)}, ${JSON.stringify(song.words ?? null)})`, true);
      process.stderr.write('  Reusing your saved theme song\n');
    }

    const exportExpr = `(async () => {
      const w = window.__wrapped;
      window.__renderProgress = { p: 0, label: 'Preparing' };
      await w.audio.load(w.story.music);
      const blob = await w.exportMp4({ fps: ${Number(fps)}, onProgress: (p, label) => { window.__renderProgress = { p, label }; } });
      window.__renderBlob = blob;
      return blob.size;
    })()`;
    let done = false;
    let size = null;
    let failure = null;
    const exporting = evaluate(cdp, sessionId, exportExpr, true).then(
      (s) => { size = s; done = true; },
      (e) => { failure = e; done = true; },
    );

    let lastLine = '';
    while (!done) {
      if (browser.child.exitCode !== null) throw new Error('Browser exited during the render');
      const pr = await evaluate(cdp, sessionId, 'window.__renderProgress || null').catch(() => null);
      if (pr) {
        lastLine = `  ${pr.label} ${Math.round(pr.p * 100)}%`;
        process.stderr.write(`\r${lastLine.padEnd(40)}`);
      }
      await sleep(1000);
    }
    await exporting;
    if (failure) throw failure;
    process.stderr.write(`\r  Done 100%${' '.repeat(30)}\n`);

    outFile = out;
    const fh = await open(out, 'w');
    try {
      for (let off = 0; off < size; off += CHUNK) {
        const end = Math.min(size, off + CHUNK);
        const b64 = await evaluate(cdp, sessionId, `(async () => {
          const bytes = new Uint8Array(await window.__renderBlob.slice(${off}, ${end}).arrayBuffer());
          let s = '';
          for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
          return btoa(s);
        })()`, true);
        const buf = Buffer.from(b64, 'base64');
        if (buf.length !== end - off) throw new Error('Short read while copying the video out of the browser');
        await fh.write(buf, 0, buf.length, off);
      }
    } finally {
      await fh.close();
    }
    return { out, bytes: size, browser: exe, seconds: (Date.now() - started) / 1000, song: madeSong };
  } catch (err) {
    if (outFile) await rm(outFile, { force: true }).catch(() => {});
    throw err;
  } finally {
    process.off('SIGINT', onSigint);
    await cleanup();
  }
}
