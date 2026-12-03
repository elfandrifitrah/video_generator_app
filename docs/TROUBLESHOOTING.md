# Troubleshooting

## 1. Kling AI CORS Error in Browser

- **Symptom:** `ProviderHttpError` mentioning CORS or network failure when calling `api-singapore.klingai.com` or downloading a finished clip from `*.klingai.com`.
- **Fix:** Start the local stateless proxy (`npx wrangler dev --config proxy/wrangler.toml --port 8787`) or deploy it to Cloudflare Workers, then paste the proxy URL into **Settings → Kling Proxy URL**. See [docs/PROXY.md](PROXY.md).

## 2. `crossOriginIsolated` is `false`

- **Symptom:** FFmpeg runs slowly in single-threaded mode or warns about missing `SharedArrayBuffer`.
- **Fix:** Ensure your host serves `public/_headers` (COOP `same-origin` + COEP `require-corp`), or allow `coi-serviceworker.js` to reload the page once.

## 3. Folder Permission Lost After Reload

- **Symptom:** Reconnect Folder banner appears after restarting the browser.
- **Fix:** Click **Reconnect Folder** to re-grant read/write permission. All prior assets and `project.json` remain intact on disk.

## 4. FFmpeg.wasm Out-of-Memory (OOM) During Assembly

- **Symptom:** Stage S10 fails with an OOM or worker termination error on long 1080p episodes.
- **Fix:** Zero generated assets are lost. Open `projects/<id>/exports/` and run the generated native `render.sh` (macOS/Linux) or `render.bat` (Windows) with desktop `ffmpeg`.

## 5. Commercial Export / Publish Pack Disabled

- **Symptom:** The **Export Publish Pack (Commercial)** button is disabled in Preview.
- **Fix:** Open **Settings → Provider Plan Tiers** and declare your actual paid plan tier for every active provider. Free or unknown tiers cannot be exported as commercial Publish Packs.
