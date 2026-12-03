import { expect, test } from '@playwright/test';

const ALLOWED_HOSTS = new Set(['127.0.0.1', 'localhost']);

test('serves dist/ with COOP/COEP isolation, reachable self-hosted FFmpeg assets, and zero external requests', async ({
  page,
}) => {
  const blockedUrls: string[] = [];

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (!ALLOWED_HOSTS.has(url.hostname)) {
      blockedUrls.push(url.toString());
      await route.abort('blockedbyclient');
      return;
    }
    await route.continue();
  });

  const response = await page.goto('/');
  expect(response).not.toBeNull();
  expect(response?.status()).toBe(200);

  const headers = response?.headers() ?? {};
  expect(headers['cross-origin-opener-policy']).toBe('same-origin');
  expect(headers['cross-origin-embedder-policy']).toBe('require-corp');

  const isIsolated = await page.evaluate(() => window.crossOriginIsolated);
  expect(isIsolated).toBe(true);

  await expect(page.getByRole('heading', { name: 'GroveStudio AI' })).toBeVisible();
  await expect(page.getByTestId('isolation-badge')).toHaveText('Cross-Origin Isolated');

  const assetPaths = [
    '/ffmpeg/mt/ffmpeg-core.js',
    '/ffmpeg/mt/ffmpeg-core.wasm',
    '/ffmpeg/mt/ffmpeg-core.worker.js',
    '/ffmpeg/st/ffmpeg-core.js',
    '/ffmpeg/st/ffmpeg-core.wasm',
    '/coi-serviceworker.js',
  ];

  for (const assetPath of assetPaths) {
    const assetStatus = await page.evaluate(async (path) => {
      const res = await fetch(path, { method: 'HEAD' });
      return res.status;
    }, assetPath);
    expect(assetStatus, `Expected ${assetPath} to be reachable`).toBe(200);
  }

  expect(blockedUrls, 'No external network requests are permitted').toEqual([]);
});
