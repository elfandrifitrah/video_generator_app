import type { AssetKind, AssetSource } from '../../schemas/library';
import type { AdapterHealthResult } from '../types';

export interface LibrarySearchItem {
  readonly id: string;
  readonly source: AssetSource;
  readonly kind: AssetKind;
  readonly title: string;
  readonly creator: string;
  readonly sourceUrl: string;
  readonly downloadUrl: string;
  readonly licenseName: string;
  readonly licenseUrl: string | null;
  readonly attributionText: string;
  readonly tags: readonly string[];
}

export interface LibraryRateLimitInfo {
  readonly requestsPerMinute?: number;
  readonly requestsPerHour?: number;
  readonly cacheTtlHours: number;
  readonly noHotlinking: boolean;
}

export interface AssetLibraryAdapter {
  readonly source: AssetSource;
  readonly displayName: string;
  readonly enabledByDefault: boolean;
  readonly rateLimit: LibraryRateLimitInfo;
  healthCheck(signal?: AbortSignal): Promise<AdapterHealthResult>;
  search(query: string, signal?: AbortSignal): Promise<LibrarySearchItem[]>;
}
