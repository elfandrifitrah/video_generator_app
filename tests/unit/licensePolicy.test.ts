import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_LICENSE_POLICY, evaluateLicense } from '../../src/library/licensePolicy.js';
import { checkS13LicenseGate, generateCreditsTxt } from '../../src/library/credits.js';
import {
  AssetLibraryManager,
  SEARCH_CACHE_TTL_MS,
  type LibrarySearchCandidate,
} from '../../src/library/assetLibraryManager.js';
import { MemoryStorageBackend } from '../../src/storage/memoryBackend.js';
import type { AssetRecord } from '../../src/schemas/library.js';

const SAMPLE_SHA = 'b'.repeat(64);
const NOW_ISO = '2026-12-03T12:00:00.000Z';

function makeAsset(overrides: Partial<AssetRecord> = {}): AssetRecord {
  return {
    id: 'asset-1',
    source: 'freesound',
    sourceUrl: 'https://freesound.org/s/12345',
    creator: 'WoodlandFoley',
    title: 'Soft Leaf Rustle',
    tags: ['nature', 'leaves'],
    licenseName: 'CC0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attributionText: '',
    retrievedAt: NOW_ISO,
    licenseSnapshot: 'CC0 snapshot',
    sha256: SAMPLE_SHA,
    modifiedByApp: false,
    kind: 'sfx',
    localPath: 'library/freesound/asset-1.wav',
    overrideReason: null,
    ...overrides,
  };
}

describe('LicensePolicy Engine', () => {
  it('auto-allows CC0, PDM, CC BY (with attribution), Pixabay, and Pexels', () => {
    expect(evaluateLicense(makeAsset({ licenseName: 'CC0' })).allowed).toBe(true);
    expect(evaluateLicense(makeAsset({ licenseName: 'PDM 1.0' })).allowed).toBe(true);
    expect(
      evaluateLicense(
        makeAsset({
          licenseName: 'CC BY 4.0',
          attributionText: '"Soft Leaf Rustle" by WoodlandFoley (CC BY 4.0)',
        }),
      ).allowed,
    ).toBe(true);
    expect(evaluateLicense(makeAsset({ licenseName: 'Pixabay' })).allowed).toBe(true);
    expect(
      evaluateLicense(
        makeAsset({
          licenseName: 'Pexels',
          attributionText: 'Photo by WoodlandFoley on Pexels',
        }),
      ).allowed,
    ).toBe(true);
  });

  it('blocks NC, ND, SA, unknown licenses, and PromptGuard denylist hits', () => {
    expect(evaluateLicense(makeAsset({ licenseName: 'CC BY-NC 4.0' })).allowed).toBe(false);
    expect(evaluateLicense(makeAsset({ licenseName: 'CC BY-ND 4.0' })).allowed).toBe(false);
    expect(evaluateLicense(makeAsset({ licenseName: 'CC BY-SA 4.0' })).allowed).toBe(false);
    expect(evaluateLicense(makeAsset({ licenseName: 'Unknown' })).allowed).toBe(false);
    expect(
      evaluateLicense(makeAsset({ licenseName: 'CC0', title: 'Peppa Pig Sound' })).allowed,
    ).toBe(false);
  });

  it('allows blocked asset ONLY when a non-empty typed overrideReason is provided', () => {
    const blocked = makeAsset({ licenseName: 'CC BY-NC 4.0' });
    expect(evaluateLicense(blocked, DEFAULT_LICENSE_POLICY, '   ').allowed).toBe(false);
    const overridden = evaluateLicense(
      blocked,
      DEFAULT_LICENSE_POLICY,
      'Non-commercial internal school test only',
    );
    expect(overridden.allowed).toBe(true);
    expect(overridden.status).toBe('overridden');
    expect(overridden.overrideReason).toBe('Non-commercial internal school test only');
  });
});

describe('Credits Generator & S13 License Export Gate', () => {
  it('generates credits.txt and passes S13 gate when all attributions match', () => {
    const ccByAsset = makeAsset({
      id: 'asset-ccby',
      licenseName: 'CC BY 4.0',
      attributionText: '"Soft Leaf Rustle" by WoodlandFoley (CC BY 4.0)',
    });
    const credits = generateCreditsTxt([ccByAsset]);
    expect(credits).toContain('"Soft Leaf Rustle" by WoodlandFoley (CC BY 4.0)');

    const gatePass = checkS13LicenseGate([ccByAsset], credits);
    expect(gatePass.passed).toBe(true);

    const gateFailMissingCredit = checkS13LicenseGate([ccByAsset], '');
    expect(gateFailMissingCredit.passed).toBe(false);
    expect(gateFailMissingCredit.blockingIssues[0]).toContain('credits.txt');

    const gateFailBlocked = checkS13LicenseGate(
      [makeAsset({ licenseName: 'CC BY-NC 4.0' })],
      credits,
    );
    expect(gateFailBlocked.passed).toBe(false);
  });
});

describe('AssetLibraryManager (Download-at-Import, SHA-256, 24h Cache)', () => {
  it('downloads asset locally, computes SHA-256, writes license snapshot, and caches searches for 24h', async () => {
    const backend = new MemoryStorageBackend();
    const mockFetch = vi.fn<typeof fetch>(async () => {
      return new Response(new Uint8Array([10, 20, 30, 40]), { status: 200 });
    });

    const manager = new AssetLibraryManager({
      backend,
      fetchImpl: mockFetch,
    });

    const candidate: LibrarySearchCandidate = {
      id: 'ov-99',
      source: 'openverse',
      sourceUrl: 'https://openverse.org/image/ov-99',
      downloadUrl: 'https://cdn.openverse.org/ov-99.png',
      creator: 'ForestArtist',
      title: 'Mossy Stone',
      tags: ['moss', 'forest'],
      licenseName: 'CC0',
      licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
      attributionText: '',
      kind: 'image',
      fileExtension: 'png',
    };

    const unsafeCandidate: LibrarySearchCandidate = {
      ...candidate,
      id: 'ov-bad',
      title: 'Mickey Mouse Clubhouse',
    };

    const now = 1_700_000_000_000;
    manager.setCachedSearch('moss', [candidate, unsafeCandidate], now);
    const cached = manager.getCachedSearch('moss', now + 1000);
    expect(cached).toHaveLength(1);
    expect(cached?.[0]?.id).toBe('ov-99');

    // Expired after 24h
    expect(manager.getCachedSearch('moss', now + SEARCH_CACHE_TTL_MS + 1)).toBeNull();

    const record = await manager.importAsset(candidate);
    expect(record.localPath).toBe('library/openverse/ov-99.png');
    expect(record.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(await backend.exists('library/openverse/ov-99.png')).toBe(true);
    expect(await backend.exists('library/openverse/ov-99.license.json')).toBe(true);
  });
});
