# Optional Stateless CORS Proxy (`proxy/cloudflare-worker.ts`)

GroveStudio AI is a 100% static, browser-only application. Some provider APIs or video result CDNs (notably **Kling AI**) may not send browser `Access-Control-Allow-Origin` headers. When a direct browser request fails with a CORS error, you can route that provider through the included stateless Cloudflare Worker proxy.

---

## Security Model

- **Zero storage & zero logging:** The Worker never stores keys, never writes to KV/R2/D1, and never logs request headers or payloads.
- **Strict host allowlist:** Requests are forwarded **only** over `https://` to:
  - `generativelanguage.googleapis.com`
  - `api-singapore.klingai.com`
  - `api.klingai.com`
  - `*.klingai.com` (Kling result video CDNs)
  - `api.elevenlabs.io`
- **All other hosts, HTTP URLs, localhost/IP targets, and URLs with embedded credentials are rejected with `403 Forbidden`.**
- **Streaming downloads:** Video and audio downloads stream `upstreamResponse.body` directly through without buffering in Worker memory, and include `Cross-Origin-Resource-Policy: cross-origin` so they work cleanly under GroveStudio's `COEP: require-corp` headers.
- **Origin locking:** Set `ALLOWED_ORIGIN` in `proxy/wrangler.toml` to your exact GroveStudio origin before deploying to production.

---

## 1. Local Development on macOS (`wrangler dev`)

Run the proxy locally alongside `pnpm dev`:

```bash
npx wrangler dev --config proxy/wrangler.toml --port 8787
```

Your local proxy URL will be:

```text
http://127.0.0.1:8787
```

---

## 2. One-Time Cloudflare Workers Deploy

1. Authenticate with Cloudflare once:
   ```bash
   npx wrangler login
   ```
2. Edit `proxy/wrangler.toml` and set `ALLOWED_ORIGIN` to your deployed GroveStudio Pages URL (for example, `https://grovestudio.pages.dev`).
3. Deploy:
   ```bash
   npx wrangler deploy --config proxy/wrangler.toml
   ```
4. Copy the resulting `https://grovestudio-cors-proxy.<your-subdomain>.workers.dev` URL.

---

## 3. Configuring Proxy URLs in GroveStudio Settings

1. Open **Settings** in GroveStudio AI.
2. Under the provider that needs CORS assistance (e.g., **Kling**), paste your proxy base URL into **Optional Proxy URL** (e.g., `http://127.0.0.1:8787` or `https://grovestudio-cors-proxy.<subdomain>.workers.dev`).
3. Click **Test Connection** / run the **Smoke Test** to verify end-to-end connectivity.
4. GroveStudio's `SecureHttpClient` enforces that each provider's API key is sent **only** to that provider's official host or the proxy URL you explicitly configured for that provider.
