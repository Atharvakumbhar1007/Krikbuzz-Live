import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  isServiceWorkerSupportedAndEligible,
  registerPwa,
} from '../../client/src/features/pwa/registerPwa.js';
import { isIosSafariUserAgent } from '../../client/src/features/pwa/useInstallPrompt.js';
import { buildApp } from '../../server/app.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const publicDir = path.join(rootDir, 'client', 'public');

describe('PWA manifest, icons, and HTML metadata', () => {
  it('14. provides a valid production web app manifest and original PNG icons', () => {
    const manifestPath = path.join(publicDir, 'manifest.webmanifest');
    expect(existsSync(manifestPath)).toBe(true);

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      id?: string;
      name?: string;
      short_name?: string;
      description?: string;
      start_url?: string;
      scope?: string;
      display?: string;
      theme_color?: string;
      background_color?: string;
      icons?: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };

    expect(manifest.id).toBe('/');
    expect(manifest.name).toBe('Krikbuzz Live');
    expect(manifest.short_name).toBe('Krikbuzz');
    expect(manifest.description).toBeTruthy();
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.theme_color).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(manifest.background_color).toMatch(/^#[0-9a-fA-F]{6}$/);

    const icons = manifest.icons ?? [];
    expect(icons.length).toBeGreaterThanOrEqual(3);

    const has192 = icons.some((i) => i.sizes === '192x192' && i.type === 'image/png');
    const has512 = icons.some((i) => i.sizes === '512x512' && i.type === 'image/png');
    const hasMaskable = icons.some(
      (i) => i.sizes === '512x512' && i.type === 'image/png' && i.purpose === 'maskable',
    );
    expect(has192).toBe(true);
    expect(has512).toBe(true);
    expect(hasMaskable).toBe(true);

    for (const icon of icons) {
      expect(icon.src.startsWith('/icons/')).toBe(true);
      const diskPath = path.join(publicDir, icon.src.replace(/^\//, ''));
      expect(existsSync(diskPath)).toBe(true);
      const bytes = readFileSync(diskPath);
      // Verify valid PNG magic header.
      expect(bytes.subarray(0, 8)).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
    }

    const appleIconPath = path.join(publicDir, 'icons', 'apple-touch-icon.png');
    expect(existsSync(appleIconPath)).toBe(true);
    expect(readFileSync(appleIconPath).subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
  });

  it('updates client/index.html with production metadata, Apple touch icon, and single manifest link', () => {
    const html = readFileSync(path.join(rootDir, 'client', 'index.html'), 'utf8');
    expect(html).not.toContain('Phase 01');
    expect(html).toContain('Krikbuzz Live');
    expect(html).toContain('rel="apple-touch-icon"');
    expect(html).toContain('/icons/apple-touch-icon.png');
    expect(html).toContain('apple-mobile-web-app-capable');
    const manifestMatches = html.match(/rel="manifest"/g) ?? [];
    expect(manifestMatches).toHaveLength(1);
  });
});

describe('Service worker security exclusions and registration rules', () => {
  it('15. excludes /api, /ws, and asset paths from navigation fallback and disables API runtime caching', () => {
    const viteConfig = readFileSync(path.join(rootDir, 'vite.config.ts'), 'utf8');
    expect(viteConfig).toContain("registerType: 'prompt'");
    expect(viteConfig).toContain('manifest: false');
    expect(viteConfig).toContain('cleanupOutdatedCaches: true');
    expect(viteConfig).toContain('skipWaiting: false');
    expect(viteConfig).toContain('runtimeCaching: []');
    expect(viteConfig).toContain('/^\\/api(?:\\/|$)/');
    expect(viteConfig).toContain('/^\\/ws(?:\\/|$)/');
    expect(viteConfig).toContain('enabled: false');

    // If dist/client/sw.js is present, verify compiled Workbox output enforces the exclusions too.
    const builtSwPath = path.join(rootDir, 'dist', 'client', 'sw.js');
    if (existsSync(builtSwPath)) {
      const swText = readFileSync(builtSwPath, 'utf8');
      expect(swText).toContain('cleanupOutdatedCaches()');
      expect(swText).toContain('NavigationRoute');
      expect(swText).toContain('/api');
      expect(swText).toContain('/ws');
      expect(swText).not.toContain('/api/auth');
      expect(swText).not.toContain('/api/health');
      expect(swText).not.toContain('/api/ready');
      expect(swText).not.toContain('NetworkFirst');
      expect(swText).not.toContain('StaleWhileRevalidate');
    }
  });

  it('enforces no-store on auth routes and never serves index.html for /api or /ws', async () => {
    const app = await buildApp({
      logger: false,
      serveClient: true,
      clientDistDir: publicDir,
      checkReady: async () => true,
    });

    try {
      const authMe = await app.inject({ method: 'GET', url: '/api/auth/me' });
      expect(authMe.statusCode).toBe(503);
      expect(authMe.headers['cache-control']).toBe('no-store');

      const missingApi = await app.inject({ method: 'GET', url: '/api/nonexistent' });
      expect(missingApi.statusCode).toBe(404);
      expect(missingApi.headers['content-type']).toMatch(/^application\/json\b/);

      const wsHttp = await app.inject({ method: 'GET', url: '/ws' });
      expect(wsHttp.statusCode).toBe(404);
      expect(wsHttp.headers['content-type']).toMatch(/^application\/json\b/);

      const manifestRes = await app.inject({ method: 'GET', url: '/manifest.webmanifest' });
      expect(manifestRes.statusCode).toBe(200);
      expect(manifestRes.headers['cache-control']).toBe('no-cache');
    } finally {
      await app.close();
    }
  });

  it('only enables service worker registration in secure production contexts (or explicit dev flag)', () => {
    expect(
      isServiceWorkerSupportedAndEligible({
        isProd: false,
        enableInDev: false,
        isSecureContext: true,
        hasServiceWorker: true,
      }),
    ).toBe(false);

    expect(
      isServiceWorkerSupportedAndEligible({
        isProd: true,
        isSecureContext: false,
        hasServiceWorker: true,
      }),
    ).toBe(false);

    expect(
      isServiceWorkerSupportedAndEligible({
        isProd: true,
        isSecureContext: true,
        hasServiceWorker: false,
      }),
    ).toBe(false);

    expect(
      isServiceWorkerSupportedAndEligible({
        isProd: true,
        isSecureContext: true,
        hasServiceWorker: true,
      }),
    ).toBe(true);
  });

  it('detects iOS Safari accurately for manual install guidance', () => {
    expect(
      isIosSafariUserAgent(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      ),
    ).toBe(true);
    expect(
      isIosSafariUserAgent(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.0.0 Mobile/15E148 Safari/604.1',
      ),
    ).toBe(false);
    expect(
      isIosSafariUserAgent(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
      ),
    ).toBe(false);
  });

  it('9 & 10. does not reload on initial clients.claim() activation, and reloads once only after user accepts update', async () => {
    type Listener = () => void;
    const swListeners = new Map<string, Set<Listener>>();
    const docListeners = new Map<string, Set<Listener>>();
    const winListeners = new Map<string, Set<Listener>>();
    const postedMessages: unknown[] = [];

    const waitingWorker = {
      state: 'installed',
      postMessage: (msg: unknown) => {
        postedMessages.push(msg);
      },
    } as unknown as ServiceWorker;

    const fakeReg = {
      waiting: null as ServiceWorker | null,
      installing: null as ServiceWorker | null,
      addEventListener: () => {},
      removeEventListener: () => {},
      update: async () => {},
    } as unknown as ServiceWorkerRegistration;

    const fakeSw = {
      controller: null as ServiceWorker | null,
      register: async () => fakeReg,
      addEventListener: (event: string, fn: Listener) => {
        const set = swListeners.get(event) ?? new Set<Listener>();
        set.add(fn);
        swListeners.set(event, set);
      },
      removeEventListener: (event: string, fn: Listener) => {
        swListeners.get(event)?.delete(fn);
      },
    };

    const fakeWin = {
      isSecureContext: true,
      location: { reload: () => {} } as Location,
      addEventListener: (event: string, fn: Listener) => {
        const set = winListeners.get(event) ?? new Set<Listener>();
        set.add(fn);
        winListeners.set(event, set);
      },
      removeEventListener: (event: string, fn: Listener) => {
        winListeners.get(event)?.delete(fn);
      },
    };

    const fakeDoc = {
      readyState: 'complete' as DocumentReadyState,
      visibilityState: 'visible' as DocumentVisibilityState,
      addEventListener: (event: string, fn: Listener) => {
        const set = docListeners.get(event) ?? new Set<Listener>();
        set.add(fn);
        docListeners.set(event, set);
      },
      removeEventListener: (event: string, fn: Listener) => {
        docListeners.get(event)?.delete(fn);
      },
    };

    let reloadCount = 0;
    let needRefreshCount = 0;
    let capturedApplyUpdate: (() => void) | undefined;

    const handle = registerPwa({
      serviceWorker: fakeSw,
      win: fakeWin,
      doc: fakeDoc,
      isEligible: true,
      onNeedRefresh: (applyUpdate) => {
        needRefreshCount += 1;
        capturedApplyUpdate = applyUpdate;
      },
      onReload: () => {
        reloadCount += 1;
      },
    });

    await new Promise((r) => setTimeout(r, 10));
    expect(handle.registered).toBe(true);

    // Simulate first-visit clients.claim() firing controllerchange without user accepting an update.
    fakeSw.controller = waitingWorker;
    for (const fn of swListeners.get('controllerchange') ?? []) {
      fn();
    }
    expect(reloadCount).toBe(0);

    // Now simulate an updated SW waiting and user explicitly accepting refresh.
    (fakeReg as { waiting: ServiceWorker | null }).waiting = waitingWorker;
    const handle2 = registerPwa({
      serviceWorker: fakeSw,
      win: fakeWin,
      doc: fakeDoc,
      isEligible: true,
      onNeedRefresh: (applyUpdate) => {
        needRefreshCount += 1;
        capturedApplyUpdate = applyUpdate;
      },
      onReload: () => {
        reloadCount += 1;
      },
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(needRefreshCount).toBe(1);
    expect(capturedApplyUpdate).toBeDefined();

    // Before clicking Refresh, controllerchange still does not reload handle2.
    for (const fn of swListeners.get('controllerchange') ?? []) {
      fn();
    }
    expect(reloadCount).toBe(0);

    // User clicks Refresh app -> SKIP_WAITING posted, controllerchange triggers exactly ONE reload.
    if (capturedApplyUpdate) {
      capturedApplyUpdate();
    }
    expect(postedMessages).toEqual([{ type: 'SKIP_WAITING' }]);
    for (const fn of swListeners.get('controllerchange') ?? []) {
      fn();
    }
    for (const fn of swListeners.get('controllerchange') ?? []) {
      fn();
    }
    expect(reloadCount).toBe(1);

    handle.cleanup();
    handle2.cleanup();
    expect(swListeners.get('controllerchange')?.size ?? 0).toBe(0);
    expect(docListeners.get('visibilitychange')?.size ?? 0).toBe(0);
  });
});
