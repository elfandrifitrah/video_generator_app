import { describe, expect, it, vi } from 'vitest';
import { handleProxyRequest, isAllowedTargetUrl } from '../../proxy/cloudflare-worker.js';

describe('Cloudflare Worker CORS Proxy', () => {
  it('allowlists only official HTTPS provider API and Kling CDN hosts', () => {
    expect(isAllowedTargetUrl('https://generativelanguage.googleapis.com/v1beta/models')).toBe(
      true,
    );
    expect(isAllowedTargetUrl('https://api-singapore.klingai.com/v1/videos/image2video')).toBe(
      true,
    );
    expect(isAllowedTargetUrl('https://api.klingai.com/v1/videos/image2video')).toBe(true);
    expect(isAllowedTargetUrl('https://cdn.klingai.com/results/clip-1.mp4')).toBe(true);
    expect(isAllowedTargetUrl('https://api.elevenlabs.io/v1/voices')).toBe(true);

    // Non-allowlisted / bypass attempts
    expect(isAllowedTargetUrl('http://api-singapore.klingai.com/v1/videos')).toBe(false);
    expect(isAllowedTargetUrl('https://evil-klingai.com/v1/videos')).toBe(false);
    expect(isAllowedTargetUrl('https://klingai.com.evil.example/v1')).toBe(false);
    expect(isAllowedTargetUrl('https://127.0.0.1:8080/internal')).toBe(false);
    expect(isAllowedTargetUrl('https://user:pass@api.klingai.com/v1')).toBe(false);
    expect(isAllowedTargetUrl('not-a-url')).toBe(false);
  });

  it('handles OPTIONS CORS preflight with configured ALLOWED_ORIGIN', async () => {
    const req = new Request('https://proxy.example.workers.dev/', {
      method: 'OPTIONS',
      headers: { Origin: 'https://grovestudio.pages.dev' },
    });

    const res = await handleProxyRequest(req, {
      ALLOWED_ORIGIN: 'https://grovestudio.pages.dev',
    });

    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://grovestudio.pages.dev');
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('x-goog-api-key');
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('xi-api-key');
    expect(res.headers.get('Cross-Origin-Resource-Policy')).toBe('cross-origin');
  });

  it('rejects non-allowlisted hosts with 403 Forbidden without calling upstream fetch', async () => {
    const mockFetch = vi.fn<typeof fetch>();
    const req = new Request(
      'https://proxy.example.workers.dev/?target=https%3A%2F%2Fexample.com%2Fsecret',
      { method: 'GET' },
    );

    const res = await handleProxyRequest(req, {}, mockFetch);

    expect(res.status).toBe(403);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('forwards allowlisted requests and streams response body without buffering', async () => {
    const chunks = [new Uint8Array([0, 1, 2, 3]), new Uint8Array([4, 5, 6, 7])];
    const upstreamStream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(chunk);
        }
        controller.close();
      },
    });

    const mockFetch = vi.fn<typeof fetch>(async () => {
      return new Response(upstreamStream, {
        status: 200,
        headers: { 'Content-Type': 'video/mp4' },
      });
    });

    const target = 'https://cdn.klingai.com/results/clip-1.mp4';
    const req = new Request(
      `https://proxy.example.workers.dev/?target=${encodeURIComponent(target)}`,
      {
        method: 'GET',
        headers: { Authorization: 'Bearer test-jwt' },
      },
    );

    const res = await handleProxyRequest(req, { ALLOWED_ORIGIN: '*' }, mockFetch);

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('video/mp4');
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0]?.[0]).toBe(target);

    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(bytes)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
});
