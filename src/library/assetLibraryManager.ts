import { checkLocalDenylist } from '../config/denylist.js';
import {
  AssetRecordSchema,
  type AssetKind,
  type AssetRecord,
  type AssetSource,
  type LicensePolicyConfig,
} from '../schemas/library.js';
import { sha256Hex, type StorageBackend } from '../storage/types.js';
import { DEFAULT_LICENSE_POLICY, evaluateLicense } from './licensePolicy.js';

export const SEARCH_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface LibrarySearchCandidate {
  readonly id: string;
  readonly source: AssetSource;
  readonly sourceUrl: string;
  readonly downloadUrl: string;
  readonly creator: string;
  readonly title: string;
  readonly tags: readonly string[];
  readonly licenseName: string;
  readonly licenseUrl: string | null;
  readonly attributionText: string;
  readonly kind: AssetKind;
  readonly fileExtension: string;
}

interface CacheEntry {
  readonly cachedAtMs: number;
  readonly results: readonly LibrarySearchCandidate[];
}

/**
 * Manages third-party Asset Library operations:
 * - Download-at-import (never hotlinks remote URLs)
 * - SHA-256 content hashing & license snapshot persistence
 * - 24-hour local search cache
 * - PromptGuard title/tag filtering
 */
export class AssetLibraryManager {
  private readonly backend: StorageBackend;
  private readonly policy: LicensePolicyConfig;
  private readonly fetchImpl: typeof fetch;
  private readonly searchCache = new Map<string, CacheEntry>();

  constructor(options: {
    backend: StorageBackend;
    policy?: LicensePolicyConfig;
    fetchImpl?: typeof fetch;
  }) {
    this.backend = options.backend;
    this.policy = options.policy ?? DEFAULT_LICENSE_POLICY;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /**
   * Filters search candidates locally using PromptGuard denylist on title & tags.
   */
  public filterSafeCandidates(
    candidates: readonly LibrarySearchCandidate[],
  ): LibrarySearchCandidate[] {
    return candidates.filter((c) => {
      const text = [c.title, ...c.tags].join(' ');
      return checkLocalDenylist(text).length === 0;
    });
  }

  public getCachedSearch(
    cacheKey: string,
    nowMs = Date.now(),
  ): readonly LibrarySearchCandidate[] | null {
    const entry = this.searchCache.get(cacheKey);
    if (!entry) return null;
    if (nowMs - entry.cachedAtMs > SEARCH_CACHE_TTL_MS) {
      this.searchCache.delete(cacheKey);
      return null;
    }
    return entry.results;
  }

  public setCachedSearch(
    cacheKey: string,
    results: readonly LibrarySearchCandidate[],
    nowMs = Date.now(),
  ): void {
    this.searchCache.set(cacheKey, {
      cachedAtMs: nowMs,
      results: this.filterSafeCandidates(results),
    });
  }

  /**
   * Downloads an asset into local workspace storage (never hotlinking),
   * computes its SHA-256 hash, validates its license against the policy,
   * and persists a license snapshot alongside the binary file.
   */
  public async importAsset(
    candidate: LibrarySearchCandidate,
    overrideReason?: string | null,
  ): Promise<AssetRecord> {
    const decision = evaluateLicense(
      {
        title: candidate.title,
        tags: [...candidate.tags],
        licenseName: candidate.licenseName,
        attributionText: candidate.attributionText,
        overrideReason: overrideReason ?? null,
      },
      this.policy,
      overrideReason,
    );

    if (!decision.allowed) {
      throw new Error(`Cannot import asset "${candidate.title}": ${decision.reasons.join(' ')}`);
    }

    const response = await this.fetchImpl(candidate.downloadUrl);
    if (!response.ok) {
      throw new Error(`Failed to download asset "${candidate.title}" (HTTP ${response.status})`);
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    const sha256 = await sha256Hex(bytes);
    const ext = candidate.fileExtension.replace(/^\./, '') || 'bin';
    const localPath = `library/${candidate.source}/${candidate.id}.${ext}`;
    const snapshotPath = `library/${candidate.source}/${candidate.id}.license.json`;

    await this.backend.writeBytes(localPath, bytes);

    const retrievedAt = new Date().toISOString();
    const licenseSnapshot = `${candidate.licenseName} | ${candidate.sourceUrl} | retrieved ${retrievedAt}`;

    const record = AssetRecordSchema.parse({
      id: candidate.id,
      source: candidate.source,
      sourceUrl: candidate.sourceUrl,
      creator: candidate.creator,
      title: candidate.title,
      tags: [...candidate.tags],
      licenseName: candidate.licenseName,
      licenseUrl: candidate.licenseUrl,
      attributionText: candidate.attributionText,
      retrievedAt,
      licenseSnapshot,
      sha256,
      modifiedByApp: false,
      kind: candidate.kind,
      localPath,
      overrideReason: decision.overrideReason,
    });

    await this.backend.writeText(snapshotPath, `${JSON.stringify(record, null, 2)}\n`);

    return record;
  }
}
