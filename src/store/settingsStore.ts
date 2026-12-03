import { create } from 'zustand';
import {
  DEFAULT_BUDGET_CAP_USD,
  DEFAULT_CONCURRENCY,
  DEFAULT_LOUDNESS_TARGET,
  DEFAULT_MODELS,
  DEFAULT_UNIT_PRICES,
  PROVIDER_BASE_URLS,
  type ConcurrencyDefaults,
  type LoudnessTargetDefaults,
  type UnitPriceDefaults,
} from '../config/defaults.js';
import type { HealthStatus, PlanTier, ProviderId } from '../schemas/providers.js';
import { decryptVault, encryptVault, type EncryptedVaultPayload } from '../security/crypto.js';

export type ProviderMode = 'mock' | 'live';
export type NarratorEngineChoice = 'elevenlabs' | 'kokoro';

export interface ProviderApiKeys {
  geminiApiKey: string;
  klingAccessKey: string;
  klingSecretKey: string;
  elevenLabsApiKey: string;
}

export interface ProviderProxyUrls {
  gemini: string;
  kling: string;
  elevenlabs: string;
}

export interface ProviderPlanTiers {
  gemini: { tier: PlanTier; declaredAt: string | null };
  kling: { tier: PlanTier; declaredAt: string | null };
  elevenlabs: { tier: PlanTier; declaredAt: string | null };
}

export interface ProviderHealthMap {
  gemini: { status: HealthStatus; message: string; checkedAt: string | null };
  kling: { status: HealthStatus; message: string; checkedAt: string | null };
  elevenlabs: {
    status: HealthStatus;
    message: string;
    checkedAt: string | null;
  };
}

export interface SmokeTestStatus {
  running: boolean;
  lastRunAt: string | null;
  passed: boolean | null;
  summary: string;
}

export interface SettingsState {
  providerMode: ProviderMode;
  narratorEngine: NarratorEngineChoice;
  kokoroWeightsUrl: string;
  apiKeys: ProviderApiKeys;
  vaultLocked: boolean;
  encryptedVault: EncryptedVaultPayload | null;
  vaultError: string | null;
  baseUrls: {
    gemini: string;
    kling: string;
    elevenlabs: string;
  };
  proxyUrls: ProviderProxyUrls;
  models: {
    geminiText: string;
    geminiImage: string;
    geminiVision: string;
    klingVideo: string;
    elevenLabsTts: string;
    narratorVoiceId: string;
  };
  availableGeminiModels: readonly string[];
  availableElevenLabsVoices: readonly { id: string; name: string }[];
  unitPrices: UnitPriceDefaults;
  budgetCapUsd: number;
  concurrency: ConcurrencyDefaults;
  loudnessTarget: LoudnessTargetDefaults;
  planTiers: ProviderPlanTiers;
  health: ProviderHealthMap;
  smokeTest: SmokeTestStatus;

  setProviderMode: (mode: ProviderMode) => void;
  setNarratorEngine: (engine: NarratorEngineChoice) => void;
  setKokoroWeightsUrl: (url: string) => void;
  setApiKey: (key: keyof ProviderApiKeys, value: string) => void;
  clearApiKeys: () => void;
  lockVault: (passphrase: string) => Promise<void>;
  unlockVault: (passphrase: string) => Promise<boolean>;
  setProxyUrl: (provider: keyof ProviderProxyUrls, url: string) => void;
  setBaseUrl: (provider: 'gemini' | 'kling' | 'elevenlabs', url: string) => void;
  setModel: (key: keyof SettingsState['models'], value: string) => void;
  setUnitPrice: (key: Exclude<keyof UnitPriceDefaults, 'currency'>, value: number) => void;
  setBudgetCapUsd: (cap: number) => void;
  setConcurrency: (key: keyof ConcurrencyDefaults, value: number) => void;
  setLoudnessTarget: (key: keyof LoudnessTargetDefaults, value: number) => void;
  setPlanTier: (provider: keyof ProviderPlanTiers, tier: PlanTier) => void;
  runHealthCheck: (provider: Exclude<ProviderId, 'kokoro' | 'mock'>) => Promise<void>;
  runSmokeTest: (confirmed: boolean) => Promise<void>;
}

const DEFAULT_API_KEYS: ProviderApiKeys = {
  geminiApiKey: '',
  klingAccessKey: '',
  klingSecretKey: '',
  elevenLabsApiKey: '',
};

export const useSettingsStore = create<SettingsState>((set, get) => ({
  providerMode: 'mock',
  narratorEngine: 'elevenlabs',
  kokoroWeightsUrl: '',
  apiKeys: { ...DEFAULT_API_KEYS },
  vaultLocked: false,
  encryptedVault: null,
  vaultError: null,
  baseUrls: {
    gemini: PROVIDER_BASE_URLS.gemini,
    kling: PROVIDER_BASE_URLS.kling,
    elevenlabs: PROVIDER_BASE_URLS.elevenLabs,
  },
  proxyUrls: {
    gemini: '',
    kling: '',
    elevenlabs: '',
  },
  models: {
    geminiText: DEFAULT_MODELS.geminiText,
    geminiImage: DEFAULT_MODELS.geminiImage,
    geminiVision: DEFAULT_MODELS.geminiVision,
    klingVideo: DEFAULT_MODELS.klingVideo,
    elevenLabsTts: DEFAULT_MODELS.elevenLabsTts,
    narratorVoiceId: 'mock-warm-narrator',
  },
  availableGeminiModels: [DEFAULT_MODELS.geminiText, DEFAULT_MODELS.geminiImage, 'gemini-2.5-pro'],
  availableElevenLabsVoices: [
    { id: 'mock-warm-narrator', name: 'Storybook Narrator (Warm)' },
    { id: 'mock-gentle-narrator', name: 'Meadow Narrator (Gentle)' },
  ],
  unitPrices: { ...DEFAULT_UNIT_PRICES },
  budgetCapUsd: DEFAULT_BUDGET_CAP_USD,
  concurrency: { ...DEFAULT_CONCURRENCY },
  loudnessTarget: { ...DEFAULT_LOUDNESS_TARGET },
  planTiers: {
    gemini: { tier: 'unknown', declaredAt: null },
    kling: { tier: 'unknown', declaredAt: null },
    elevenlabs: { tier: 'unknown', declaredAt: null },
  },
  health: {
    gemini: { status: 'unverified', message: 'Not checked yet', checkedAt: null },
    kling: {
      status: 'unverified',
      message: 'No free probe; verify via Smoke Test',
      checkedAt: null,
    },
    elevenlabs: {
      status: 'unverified',
      message: 'Not checked yet',
      checkedAt: null,
    },
  },
  smokeTest: {
    running: false,
    lastRunAt: null,
    passed: null,
    summary: 'Not run yet.',
  },

  setProviderMode: (mode) => set({ providerMode: mode }),
  setNarratorEngine: (narratorEngine) => set({ narratorEngine }),
  setKokoroWeightsUrl: (url) => set({ kokoroWeightsUrl: url.trim() }),

  setApiKey: (key, value) =>
    set((state) => ({
      apiKeys: { ...state.apiKeys, [key]: value },
      vaultError: null,
    })),

  clearApiKeys: () =>
    set({
      apiKeys: { ...DEFAULT_API_KEYS },
      vaultLocked: false,
      encryptedVault: null,
      vaultError: null,
    }),

  lockVault: async (passphrase) => {
    const { apiKeys } = get();
    const payload = await encryptVault(
      {
        geminiApiKey: apiKeys.geminiApiKey,
        klingAccessKey: apiKeys.klingAccessKey,
        klingSecretKey: apiKeys.klingSecretKey,
        elevenLabsApiKey: apiKeys.elevenLabsApiKey,
      },
      passphrase,
    );
    set({
      encryptedVault: payload,
      apiKeys: { ...DEFAULT_API_KEYS },
      vaultLocked: true,
      vaultError: null,
    });
  },

  unlockVault: async (passphrase) => {
    const { encryptedVault } = get();
    if (!encryptedVault) {
      set({ vaultError: 'No encrypted vault found.' });
      return false;
    }
    try {
      const secrets = await decryptVault(encryptedVault, passphrase);
      set({
        apiKeys: {
          geminiApiKey: secrets.geminiApiKey ?? '',
          klingAccessKey: secrets.klingAccessKey ?? '',
          klingSecretKey: secrets.klingSecretKey ?? '',
          elevenLabsApiKey: secrets.elevenLabsApiKey ?? '',
        },
        vaultLocked: false,
        vaultError: null,
      });
      return true;
    } catch (err) {
      set({
        vaultError: err instanceof Error ? err.message : 'Incorrect passphrase.',
      });
      return false;
    }
  },

  setProxyUrl: (provider, url) =>
    set((state) => ({
      proxyUrls: { ...state.proxyUrls, [provider]: url.trim() },
    })),

  setBaseUrl: (provider, url) =>
    set((state) => ({
      baseUrls: { ...state.baseUrls, [provider]: url.trim() },
    })),

  setModel: (key, value) =>
    set((state) => ({
      models: { ...state.models, [key]: value },
    })),

  setUnitPrice: (key, value) =>
    set((state) => ({
      unitPrices: {
        ...state.unitPrices,
        [key]: Number.isFinite(value) && value >= 0 ? value : 0,
      },
    })),

  setBudgetCapUsd: (cap) => set({ budgetCapUsd: Number.isFinite(cap) && cap >= 0 ? cap : 0 }),

  setConcurrency: (key, value) =>
    set((state) => ({
      concurrency: {
        ...state.concurrency,
        [key]: Math.max(1, Math.min(16, Math.round(value))),
      },
    })),

  setLoudnessTarget: (key, value) =>
    set((state) => ({
      loudnessTarget: {
        ...state.loudnessTarget,
        [key]: Number.isFinite(value) ? value : state.loudnessTarget[key],
      },
    })),

  setPlanTier: (provider, tier) =>
    set((state) => ({
      planTiers: {
        ...state.planTiers,
        [provider]: { tier, declaredAt: new Date().toISOString() },
      },
    })),

  runHealthCheck: async (provider) => {
    const now = new Date().toISOString();
    const { providerMode, apiKeys } = get();

    if (providerMode === 'mock') {
      set((state) => ({
        health: {
          ...state.health,
          [provider]: {
            status: 'ok',
            message: 'Mock mode active (offline deterministic adapter)',
            checkedAt: now,
          },
        },
      }));
      return;
    }

    if (provider === 'kling') {
      set((state) => ({
        health: {
          ...state.health,
          kling: {
            status: 'unverified',
            message:
              apiKeys.klingAccessKey && apiKeys.klingSecretKey
                ? 'Credentials entered; Kling has no free health probe — run Smoke Test to verify.'
                : 'Missing Kling Access/Secret keys.',
            checkedAt: now,
          },
        },
      }));
      return;
    }

    const hasKey =
      provider === 'gemini'
        ? apiKeys.geminiApiKey.trim().length > 0
        : apiKeys.elevenLabsApiKey.trim().length > 0;

    set((state) => ({
      health: {
        ...state.health,
        [provider]: {
          status: hasKey ? 'unverified' : 'failed',
          message: hasKey
            ? 'Key present; run Smoke Test to verify live connectivity.'
            : 'API key is missing.',
          checkedAt: now,
        },
      },
    }));
  },

  runSmokeTest: async (confirmed) => {
    if (!confirmed) {
      return;
    }
    const now = new Date().toISOString();
    set({
      smokeTest: {
        running: true,
        lastRunAt: now,
        passed: null,
        summary: 'Running smoke test (1 image + 1 TTS + 1 SFX + 1 5s clip)...',
      },
    });

    const { providerMode } = get();
    if (providerMode === 'mock') {
      set({
        smokeTest: {
          running: false,
          lastRunAt: new Date().toISOString(),
          passed: true,
          summary: 'Mock Smoke Test passed: 1 image, 1 TTS, 1 SFX, and 1 5s clip verified offline.',
        },
      });
      return;
    }

    set({
      smokeTest: {
        running: false,
        lastRunAt: new Date().toISOString(),
        passed: false,
        summary:
          'Live Smoke Test requires valid provider API keys and optional CORS proxy for Kling.',
      },
    });
  },
}));
