import { useState } from 'react';
import type { PlanTier } from '../../schemas/providers';
import { useSettingsStore } from '../../store';

export function SettingsScreen() {
  const settings = useSettingsStore();
  const [passphrase, setPassphrase] = useState('');
  const [smokeConfirm, setSmokeConfirm] = useState(false);

  return (
    <div className="space-y-6" data-testid="screen-settings">
      <div>
        <h2 className="text-2xl font-semibold text-grove-900 dark:text-zinc-100">
          Settings &amp; Provider Keys
        </h2>
        <p className="text-sm text-grove-700 dark:text-zinc-400">
          Keys stay in memory by default or can be locked in a PBKDF2/AES-GCM encrypted vault.
          Credentials are only sent to their allowlisted provider host or your configured proxy.
        </p>
      </div>

      {/* Provider Mode & Narrator Engine */}
      <section className="rounded-2xl border border-grove-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <h3 className="text-base font-semibold text-grove-900 dark:text-zinc-100">
          Provider Mode &amp; Narrator Engine
        </h3>
        <div className="mt-3 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => settings.setProviderMode('mock')}
            className={`rounded-lg px-4 py-2 text-sm font-medium ${
              settings.providerMode === 'mock'
                ? 'bg-grove-700 text-white'
                : 'border border-grove-300 text-grove-800 dark:border-zinc-700 dark:text-zinc-200'
            }`}
          >
            Mock Offline Mode ($0)
          </button>
          <button
            type="button"
            onClick={() => settings.setProviderMode('live')}
            className={`rounded-lg px-4 py-2 text-sm font-medium ${
              settings.providerMode === 'live'
                ? 'bg-amber-600 text-white'
                : 'border border-grove-300 text-grove-800 dark:border-zinc-700 dark:text-zinc-200'
            }`}
          >
            Live Provider Mode (BYOK)
          </button>
        </div>

        <div className="mt-4 grid gap-4 border-t border-grove-100 pt-4 md:grid-cols-2 dark:border-zinc-800">
          <div>
            <label
              htmlFor="narrator-engine"
              className="block text-xs font-medium text-grove-700 dark:text-zinc-400"
            >
              Narrator Engine
            </label>
            <select
              id="narrator-engine"
              data-testid="narrator-engine-select"
              value={settings.narratorEngine}
              onChange={(e) =>
                settings.setNarratorEngine(e.target.value as 'elevenlabs' | 'kokoro')
              }
              className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800"
            >
              <option value="elevenlabs">ElevenLabs (Cloud Multilingual TTS)</option>
              <option value="kokoro">Kokoro-82M Local (WebGPU/WASM, $0 credits, English)</option>
            </select>
          </div>
          {settings.narratorEngine === 'kokoro' && (
            <div>
              <label
                htmlFor="kokoro-weights-url"
                className="block text-xs font-medium text-grove-700 dark:text-zinc-400"
              >
                Optional Self-Hosted Kokoro Weights URL
              </label>
              <input
                id="kokoro-weights-url"
                type="url"
                value={settings.kokoroWeightsUrl}
                onChange={(e) => settings.setKokoroWeightsUrl(e.target.value)}
                placeholder="Defaults to allowlisted HuggingFace CDN"
                className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800"
              />
            </div>
          )}
        </div>
      </section>

      {/* Masked API Keys & Vault */}
      <section className="rounded-2xl border border-grove-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <h3 className="text-base font-semibold text-grove-900 dark:text-zinc-100">
          API Keys &amp; Encrypted Vault
        </h3>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <label
              htmlFor="key-gemini"
              className="block text-xs font-medium text-grove-700 dark:text-zinc-400"
            >
              Google Gemini API Key
            </label>
            <input
              id="key-gemini"
              type="password"
              autoComplete="off"
              value={settings.apiKeys.geminiApiKey}
              onChange={(e) => settings.setApiKey('geminiApiKey', e.target.value)}
              placeholder="AIza..."
              className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800"
            />
          </div>

          <div>
            <label
              htmlFor="key-elevenlabs"
              className="block text-xs font-medium text-grove-700 dark:text-zinc-400"
            >
              ElevenLabs API Key
            </label>
            <input
              id="key-elevenlabs"
              type="password"
              autoComplete="off"
              value={settings.apiKeys.elevenLabsApiKey}
              onChange={(e) => settings.setApiKey('elevenLabsApiKey', e.target.value)}
              placeholder="sk_..."
              className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800"
            />
          </div>

          <div>
            <label
              htmlFor="key-kling-ak"
              className="block text-xs font-medium text-grove-700 dark:text-zinc-400"
            >
              Kling Access Key
            </label>
            <input
              id="key-kling-ak"
              type="password"
              autoComplete="off"
              value={settings.apiKeys.klingAccessKey}
              onChange={(e) => settings.setApiKey('klingAccessKey', e.target.value)}
              className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800"
            />
          </div>

          <div>
            <label
              htmlFor="key-kling-sk"
              className="block text-xs font-medium text-grove-700 dark:text-zinc-400"
            >
              Kling Secret Key
            </label>
            <input
              id="key-kling-sk"
              type="password"
              autoComplete="off"
              value={settings.apiKeys.klingSecretKey}
              onChange={(e) => settings.setApiKey('klingSecretKey', e.target.value)}
              className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800"
            />
          </div>
        </div>

        {/* Vault lock / unlock */}
        <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-grove-100 pt-4 dark:border-zinc-800">
          <div className="min-w-[220px] flex-1">
            <label
              htmlFor="vault-passphrase"
              className="block text-xs font-medium text-grove-700 dark:text-zinc-400"
            >
              Vault Passphrase (never stored)
            </label>
            <input
              id="vault-passphrase"
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Enter passphrase to lock or unlock..."
              className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-800"
            />
          </div>
          {!settings.vaultLocked ? (
            <button
              type="button"
              disabled={!passphrase}
              onClick={() => void settings.lockVault(passphrase)}
              className="rounded-lg bg-grove-700 px-3 py-2 text-xs font-medium text-white hover:bg-grove-800 disabled:opacity-50"
            >
              Lock Vault
            </button>
          ) : (
            <button
              type="button"
              disabled={!passphrase}
              onClick={() => void settings.unlockVault(passphrase)}
              className="rounded-lg bg-grove-700 px-3 py-2 text-xs font-medium text-white hover:bg-grove-800 disabled:opacity-50"
            >
              Unlock Vault
            </button>
          )}
          <button
            type="button"
            onClick={() => settings.clearApiKeys()}
            className="rounded-lg border border-grove-300 px-3 py-2 text-xs font-medium text-grove-800 dark:border-zinc-700 dark:text-zinc-200"
          >
            Clear Keys
          </button>
        </div>
        {settings.vaultError && (
          <p className="mt-2 text-xs text-red-700 dark:text-red-400">{settings.vaultError}</p>
        )}
      </section>

      {/* Proxy URLs, Plan Tiers & Health Checks */}
      <section className="rounded-2xl border border-grove-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <h3 className="text-base font-semibold text-grove-900 dark:text-zinc-100">
          Proxy URLs, Plan Tiers &amp; Health Checks
        </h3>
        <div className="mt-4 space-y-4">
          {(['gemini', 'kling', 'elevenlabs'] as const).map((provider) => (
            <div
              key={provider}
              className="grid gap-3 rounded-xl bg-cream-50 p-3 md:grid-cols-4 dark:bg-zinc-800/60"
            >
              <div>
                <p className="text-sm font-semibold capitalize text-grove-900 dark:text-zinc-100">
                  {provider}
                </p>
                <p className="text-xs text-grove-700 dark:text-zinc-400">
                  Health:{' '}
                  <span className="font-semibold uppercase">
                    {settings.health[provider].status}
                  </span>
                </p>
              </div>
              <div>
                <label
                  htmlFor={`proxy-${provider}`}
                  className="block text-xs text-grove-700 dark:text-zinc-400"
                >
                  Optional Proxy URL
                </label>
                <input
                  id={`proxy-${provider}`}
                  type="url"
                  value={settings.proxyUrls[provider]}
                  onChange={(e) => settings.setProxyUrl(provider, e.target.value)}
                  placeholder="https://your-worker.workers.dev"
                  className="mt-1 w-full rounded border border-grove-200 bg-white px-2 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-900"
                />
              </div>
              <div>
                <label
                  htmlFor={`tier-${provider}`}
                  className="block text-xs text-grove-700 dark:text-zinc-400"
                >
                  Declared Plan Tier
                </label>
                <select
                  id={`tier-${provider}`}
                  value={settings.planTiers[provider].tier}
                  onChange={(e) => settings.setPlanTier(provider, e.target.value as PlanTier)}
                  className="mt-1 w-full rounded border border-grove-200 bg-white px-2 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-900"
                >
                  <option value="unknown">Unknown</option>
                  <option value="free">Free (Non-commercial)</option>
                  <option value="paid">Paid (Commercial)</option>
                </select>
              </div>
              <div className="flex items-end justify-end">
                <button
                  type="button"
                  onClick={() => void settings.runHealthCheck(provider)}
                  className="rounded-lg border border-grove-300 bg-white px-3 py-1.5 text-xs font-medium text-grove-800 hover:bg-cream-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  Run Health Check
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Budget Cap, Concurrency & Smoke Test */}
      <section className="rounded-2xl border border-grove-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <h3 className="text-base font-semibold text-grove-900 dark:text-zinc-100">
          Budget Cap, Loudness &amp; In-App Smoke Test
        </h3>
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          <div>
            <label
              htmlFor="budget-cap"
              className="block text-xs font-medium text-grove-700 dark:text-zinc-400"
            >
              Budget Cap (USD)
            </label>
            <input
              id="budget-cap"
              type="number"
              min={0}
              step={0.5}
              value={settings.budgetCapUsd}
              onChange={(e) => settings.setBudgetCapUsd(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-800"
            />
          </div>
          <div>
            <label
              htmlFor="kling-concurrency"
              className="block text-xs font-medium text-grove-700 dark:text-zinc-400"
            >
              Kling Concurrency
            </label>
            <input
              id="kling-concurrency"
              type="number"
              min={1}
              max={8}
              value={settings.concurrency.kling}
              onChange={(e) => settings.setConcurrency('kling', Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-800"
            />
          </div>
          <div>
            <label
              htmlFor="loudness-lufs"
              className="block text-xs font-medium text-grove-700 dark:text-zinc-400"
            >
              Loudness Target (LUFS)
            </label>
            <input
              id="loudness-lufs"
              type="number"
              step={1}
              value={settings.loudnessTarget.integratedLufs}
              onChange={(e) => settings.setLoudnessTarget('integratedLufs', Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-grove-200 bg-cream-50 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-800"
            />
          </div>
        </div>

        <div className="mt-4 border-t border-grove-100 pt-4 dark:border-zinc-800">
          <label className="flex items-center gap-2 text-xs text-grove-800 dark:text-zinc-200">
            <input
              type="checkbox"
              checked={smokeConfirm}
              onChange={(e) => setSmokeConfirm(e.target.checked)}
            />
            I confirm running a Smoke Test (1 image + 1 TTS + 1 SFX + 1 5s clip; billable in Live
            mode)
          </label>
          <div className="mt-2 flex items-center gap-3">
            <button
              type="button"
              disabled={!smokeConfirm || settings.smokeTest.running}
              onClick={() => void settings.runSmokeTest(smokeConfirm)}
              className="rounded-lg bg-grove-700 px-4 py-2 text-xs font-medium text-white hover:bg-grove-800 disabled:opacity-50"
            >
              Run Smoke Test
            </button>
            <span className="text-xs text-grove-700 dark:text-zinc-400">
              {settings.smokeTest.summary}
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
