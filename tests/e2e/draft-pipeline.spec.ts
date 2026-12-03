import { expect, test } from '@playwright/test';

const LOCALHOST_HOSTS = new Set(['127.0.0.1', 'localhost']);

test.describe('M4 Draft Pipeline & Browser Resilience E2E', () => {
  test('runs offline Draft pipeline to a real playable FFmpeg.wasm MP4, SRT, thumbnail, and resumes idempotently after reload', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.error(`[browser console.error] ${msg.text()}`);
      }
    });
    page.on('pageerror', (err) => {
      console.error(`[browser pageerror] ${err.message}`);
    });
    const externalRequests: string[] = [];
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (
        url.protocol === 'blob:' ||
        url.protocol === 'data:' ||
        LOCALHOST_HOSTS.has(url.hostname)
      ) {
        return route.continue();
      }
      externalRequests.push(route.request().url());
      return route.abort();
    });

    await page.goto('/');
    await expect(page.getByTestId('isolation-badge')).toHaveText('Cross-Origin Isolated');

    // Run full offline Draft pipeline (S0–S14 + real FFmpeg.wasm in Chromium)
    await page.getByTestId('run-draft-btn').click();
    await expect(page.getByTestId('draft-status')).toContainText('Status: completed', {
      timeout: 45_000,
    });
    await expect(page.getByTestId('ffmpeg-health')).toContainText('ok');

    // Verify real FFmpeg.wasm-encoded MP4 output via blob URL + ISO-BMFF probe metadata
    const video = page.getByTestId('draft-video-player');
    await expect(video).toBeVisible();
    const src = await video.getAttribute('src');
    expect(src).toMatch(/^blob:/);

    const probeText = await page.getByTestId('mp4-probe-summary').textContent();
    expect(probeText).toContain('valid=true');
    expect(probeText).toContain('codec=avc1');
    expect(probeText).toContain('320x180');

    // Verify thumbnail & SRT generated
    await expect(page.getByTestId('draft-thumbnail')).toBeVisible();
    await expect(page.getByTestId('draft-srt')).toContainText('00:00:00,000 -->');

    // Reload page and verify idempotent resume without resubmitting video jobs
    await page.reload();
    await page.getByTestId('resume-draft-btn').click();
    await expect(page.getByTestId('draft-status')).toContainText('Status: completed', {
      timeout: 45_000,
    });
    await expect(page.getByTestId('provider-calls')).toHaveText('Video submissions: 0');

    expect(externalRequests).toEqual([]);
  });

  test('displays folder-permission-lost reconnect banner and unsupported-browser banner', async ({
    page,
  }) => {
    await page.goto('/?simulatePermissionLoss=1');
    await expect(page.getByTestId('permission-lost-banner')).toBeVisible();
    await page.getByTestId('reconnect-folder-btn').click();
    await expect(page.getByTestId('permission-lost-banner')).toBeHidden();

    await page.goto('/?simulateUnsupported=1');
    await expect(page.getByTestId('unsupported-browser-banner')).toBeVisible();
  });
});
