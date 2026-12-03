import type { AssetKind } from '../../schemas/library';
import type { AdapterHealthResult } from '../types';
import type { AssetLibraryAdapter, LibrarySearchItem } from './types';

export interface FetchAdapterOptions {
  readonly apiKey?: string;
  readonly enabled?: boolean;
  readonly fetchImpl?: typeof fetch;
}

function getFetch(fetchImpl?: typeof fetch): typeof fetch {
  return fetchImpl ?? globalThis.fetch.bind(globalThis);
}

/** Openverse (CC0, PDM, CC BY images & audio). */
export class OpenverseAdapter implements AssetLibraryAdapter {
  readonly source = 'openverse' as const;
  readonly displayName = 'Openverse (CC0 / CC BY)';
  readonly enabledByDefault = true;
  readonly rateLimit = {
    requestsPerHour: 100,
    cacheTtlHours: 24,
    noHotlinking: true,
  };

  private readonly fetchImpl: typeof fetch;

  constructor(options: FetchAdapterOptions = {}) {
    this.fetchImpl = getFetch(options.fetchImpl);
  }

  async healthCheck(signal?: AbortSignal): Promise<AdapterHealthResult> {
    const checkedAt = new Date().toISOString();
    try {
      const res = await this.fetchImpl(
        'https://api.openverse.org/v1/images/?q=forest&page_size=1&license_type=commercial',
        { signal },
      );
      return {
        status: res.ok ? 'ok' : 'failed',
        checkedAt,
        message: res.ok ? 'Openverse API reachable.' : `HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        status: 'failed',
        checkedAt,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async search(query: string, signal?: AbortSignal): Promise<LibrarySearchItem[]> {
    const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&license_type=commercial&page_size=10`;
    const res = await this.fetchImpl(url, { signal });
    if (!res.ok) {
      throw new Error(`Openverse search failed: HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      results?: Array<{
        id: string;
        title?: string;
        creator?: string;
        foreign_landing_url?: string;
        url?: string;
        license?: string;
        license_url?: string;
        tags?: Array<{ name: string }>;
      }>;
    };
    return (data.results ?? []).map((r) => {
      const license = (r.license ?? 'unknown').toUpperCase();
      const creator = r.creator ?? 'Unknown Creator';
      const title = r.title ?? 'Untitled';
      return {
        id: `openverse-${r.id}`,
        source: 'openverse',
        kind: 'image',
        title,
        creator,
        sourceUrl: r.foreign_landing_url ?? r.url ?? 'https://openverse.org',
        downloadUrl: r.url ?? '',
        licenseName: license === 'BY' ? 'CC BY' : license,
        licenseUrl: r.license_url ?? null,
        attributionText: `"${title}" by ${creator} (${license}) via Openverse`,
        tags: (r.tags ?? []).map((t) => t.name),
      };
    });
  }
}

/** Freesound (previews default, OAuth2 originals optional; CC0 / CC BY). */
export class FreesoundAdapter implements AssetLibraryAdapter {
  readonly source = 'freesound' as const;
  readonly displayName = 'Freesound (SFX / Audio)';
  readonly enabledByDefault = true;
  readonly rateLimit = {
    requestsPerMinute: 60,
    cacheTtlHours: 24,
    noHotlinking: true,
  };

  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: FetchAdapterOptions = {}) {
    this.apiKey = options.apiKey ?? '';
    this.fetchImpl = getFetch(options.fetchImpl);
  }

  async healthCheck(signal?: AbortSignal): Promise<AdapterHealthResult> {
    const checkedAt = new Date().toISOString();
    if (!this.apiKey) {
      return { status: 'unverified', checkedAt, message: 'Freesound API token not configured.' };
    }
    try {
      const res = await this.fetchImpl(
        'https://freesound.org/apiv2/search/text/?query=birds&page_size=1',
        { headers: { Authorization: `Token ${this.apiKey}` }, signal },
      );
      return {
        status: res.ok ? 'ok' : 'failed',
        checkedAt,
        message: res.ok ? 'Freesound API reachable.' : `HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        status: 'failed',
        checkedAt,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async search(query: string, signal?: AbortSignal): Promise<LibrarySearchItem[]> {
    const url = `https://freesound.org/apiv2/search/text/?query=${encodeURIComponent(query)}&fields=id,name,username,url,license,previews,tags&page_size=10`;
    const res = await this.fetchImpl(url, {
      headers: this.apiKey ? { Authorization: `Token ${this.apiKey}` } : undefined,
      signal,
    });
    if (!res.ok) {
      throw new Error(`Freesound search failed: HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      results?: Array<{
        id: number;
        name: string;
        username: string;
        url: string;
        license: string;
        previews?: { 'preview-hq-mp3'?: string };
        tags?: string[];
      }>;
    };
    return (data.results ?? []).map((r) => ({
      id: `freesound-${r.id}`,
      source: 'freesound',
      kind: 'sfx',
      title: r.name,
      creator: r.username,
      sourceUrl: r.url,
      downloadUrl: r.previews?.['preview-hq-mp3'] ?? r.url,
      licenseName: r.license.includes('zero')
        ? 'CC0'
        : r.license.includes('by')
          ? 'CC BY'
          : r.license,
      licenseUrl: r.license.startsWith('http') ? r.license : null,
      attributionText: `"${r.name}" by ${r.username} via Freesound (${r.url})`,
      tags: r.tags ?? [],
    }));
  }
}

/** Poly Pizza (CC0 / CC BY 3D models via `x-auth-token`). */
export class PolyPizzaAdapter implements AssetLibraryAdapter {
  readonly source = 'polypizza' as const;
  readonly displayName = 'Poly Pizza (3D Models)';
  readonly enabledByDefault = true;
  readonly rateLimit = {
    requestsPerMinute: 60,
    cacheTtlHours: 24,
    noHotlinking: true,
  };

  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: FetchAdapterOptions = {}) {
    this.apiKey = options.apiKey ?? '';
    this.fetchImpl = getFetch(options.fetchImpl);
  }

  async healthCheck(signal?: AbortSignal): Promise<AdapterHealthResult> {
    const checkedAt = new Date().toISOString();
    if (!this.apiKey) {
      return { status: 'unverified', checkedAt, message: 'Poly Pizza API key not configured.' };
    }
    try {
      const res = await this.fetchImpl('https://api.poly.pizza/v1.1/search/tree', {
        headers: { 'x-auth-token': this.apiKey },
        signal,
      });
      return {
        status: res.ok ? 'ok' : 'failed',
        checkedAt,
        message: res.ok ? 'Poly Pizza API reachable.' : `HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        status: 'failed',
        checkedAt,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async search(query: string, signal?: AbortSignal): Promise<LibrarySearchItem[]> {
    const res = await this.fetchImpl(
      `https://api.poly.pizza/v1.1/search/${encodeURIComponent(query)}`,
      { headers: { 'x-auth-token': this.apiKey }, signal },
    );
    if (!res.ok) {
      throw new Error(`Poly Pizza search failed: HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      results?: Array<{
        ID: string;
        Title: string;
        Creator?: { Username?: string };
        License?: string;
        Download?: string;
      }>;
    };
    return (data.results ?? []).map((r) => {
      const creator = r.Creator?.Username ?? 'Poly Pizza Creator';
      const license = r.License ?? 'CC BY';
      return {
        id: `polypizza-${r.ID}`,
        source: 'polypizza',
        kind: 'model3d',
        title: r.Title,
        creator,
        sourceUrl: `https://poly.pizza/m/${r.ID}`,
        downloadUrl: r.Download ?? `https://poly.pizza/m/${r.ID}`,
        licenseName: license,
        licenseUrl: null,
        attributionText: `"${r.Title}" by ${creator} (${license}) via Poly Pizza`,
        tags: [],
      };
    });
  }
}

/** Pixabay (off by default, 100 req/min, 24h cache, no hotlinking). */
export class PixabayAdapter implements AssetLibraryAdapter {
  readonly source = 'pixabay' as const;
  readonly displayName = 'Pixabay (Opt-in)';
  readonly enabledByDefault = false;
  readonly rateLimit = {
    requestsPerMinute: 100,
    cacheTtlHours: 24,
    noHotlinking: true,
  };

  private readonly apiKey: string;
  private readonly enabled: boolean;
  private readonly fetchImpl: typeof fetch;

  constructor(options: FetchAdapterOptions = {}) {
    this.apiKey = options.apiKey ?? '';
    this.enabled = options.enabled ?? false;
    this.fetchImpl = getFetch(options.fetchImpl);
  }

  async healthCheck(signal?: AbortSignal): Promise<AdapterHealthResult> {
    const checkedAt = new Date().toISOString();
    if (!this.enabled || !this.apiKey) {
      return {
        status: 'unverified',
        checkedAt,
        message: 'Pixabay is disabled by default or missing API key.',
      };
    }
    try {
      const res = await this.fetchImpl(
        `https://pixabay.com/api/?key=${encodeURIComponent(this.apiKey)}&q=forest&per_page=3`,
        { signal },
      );
      return {
        status: res.ok ? 'ok' : 'failed',
        checkedAt,
        message: res.ok ? 'Pixabay API reachable.' : `HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        status: 'failed',
        checkedAt,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async search(query: string, signal?: AbortSignal): Promise<LibrarySearchItem[]> {
    if (!this.enabled) {
      throw new Error('PixabayAdapter is disabled by default. Enable it in Settings first.');
    }
    const url = `https://pixabay.com/api/?key=${encodeURIComponent(this.apiKey)}&q=${encodeURIComponent(query)}&safesearch=true&per_page=10`;
    const res = await this.fetchImpl(url, { signal });
    if (!res.ok) {
      throw new Error(`Pixabay search failed: HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      hits?: Array<{
        id: number;
        tags?: string;
        user?: string;
        pageURL: string;
        largeImageURL: string;
      }>;
    };
    return (data.hits ?? []).map((h) => ({
      id: `pixabay-${h.id}`,
      source: 'pixabay',
      kind: 'image',
      title: h.tags ?? `Pixabay #${h.id}`,
      creator: h.user ?? 'Pixabay Contributor',
      sourceUrl: h.pageURL,
      downloadUrl: h.largeImageURL,
      licenseName: 'Pixabay',
      licenseUrl: 'https://pixabay.com/service/license-summary/',
      attributionText: `Image by ${h.user ?? 'Pixabay Contributor'} via Pixabay (${h.pageURL})`,
      tags: (h.tags ?? '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    }));
  }
}

/** Pexels (off by default, 200 req/hr, prominent Pexels link + photographer credit). */
export class PexelsAdapter implements AssetLibraryAdapter {
  readonly source = 'pexels' as const;
  readonly displayName = 'Pexels (Opt-in)';
  readonly enabledByDefault = false;
  readonly rateLimit = {
    requestsPerHour: 200,
    cacheTtlHours: 24,
    noHotlinking: true,
  };

  private readonly apiKey: string;
  private readonly enabled: boolean;
  private readonly fetchImpl: typeof fetch;

  constructor(options: FetchAdapterOptions = {}) {
    this.apiKey = options.apiKey ?? '';
    this.enabled = options.enabled ?? false;
    this.fetchImpl = getFetch(options.fetchImpl);
  }

  async healthCheck(signal?: AbortSignal): Promise<AdapterHealthResult> {
    const checkedAt = new Date().toISOString();
    if (!this.enabled || !this.apiKey) {
      return {
        status: 'unverified',
        checkedAt,
        message: 'Pexels is disabled by default or missing API key.',
      };
    }
    try {
      const res = await this.fetchImpl('https://api.pexels.com/v1/search?query=forest&per_page=1', {
        headers: { Authorization: this.apiKey },
        signal,
      });
      return {
        status: res.ok ? 'ok' : 'failed',
        checkedAt,
        message: res.ok ? 'Pexels API reachable.' : `HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        status: 'failed',
        checkedAt,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async search(query: string, signal?: AbortSignal): Promise<LibrarySearchItem[]> {
    if (!this.enabled) {
      throw new Error('PexelsAdapter is disabled by default. Enable it in Settings first.');
    }
    const res = await this.fetchImpl(
      `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=10`,
      { headers: { Authorization: this.apiKey }, signal },
    );
    if (!res.ok) {
      throw new Error(`Pexels search failed: HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      photos?: Array<{
        id: number;
        alt?: string;
        photographer?: string;
        url: string;
        src?: { large?: string; original?: string };
      }>;
    };
    return (data.photos ?? []).map((p) => {
      const photographer = p.photographer ?? 'Pexels Photographer';
      return {
        id: `pexels-${p.id}`,
        source: 'pexels',
        kind: 'image',
        title: p.alt || `Pexels #${p.id}`,
        creator: photographer,
        sourceUrl: p.url,
        downloadUrl: p.src?.large ?? p.src?.original ?? p.url,
        licenseName: 'Pexels',
        licenseUrl: 'https://www.pexels.com/license/',
        attributionText: `Photo by ${photographer} on Pexels (${p.url})`,
        tags: [],
      };
    });
  }
}

export interface LocalPackFormInput {
  readonly packName: string;
  readonly title: string;
  readonly creator: string;
  readonly kind: AssetKind;
  readonly licenseName: string;
  readonly licenseUrl?: string | null;
  readonly sourceUrl?: string;
  readonly tags?: readonly string[];
}

/** Local Pack Importer (e.g., Kenney / Quaternius CC0 packs via manual license form). */
export class LocalPackImporter implements AssetLibraryAdapter {
  readonly source = 'local-pack' as const;
  readonly displayName = 'Local Pack Importer (Kenney / Quaternius)';
  readonly enabledByDefault = true;
  readonly rateLimit = {
    cacheTtlHours: 24,
    noHotlinking: true,
  };

  async healthCheck(): Promise<AdapterHealthResult> {
    return {
      status: 'ok',
      checkedAt: new Date().toISOString(),
      message: 'Local pack importer ready (offline).',
    };
  }

  async search(): Promise<LibrarySearchItem[]> {
    return [];
  }

  createItemFromForm(input: LocalPackFormInput): LibrarySearchItem {
    const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const sourceUrl = input.sourceUrl ?? 'https://kenney.nl/assets';
    return {
      id,
      source: 'local-pack',
      kind: input.kind,
      title: input.title,
      creator: input.creator,
      sourceUrl,
      downloadUrl: sourceUrl,
      licenseName: input.licenseName,
      licenseUrl: input.licenseUrl ?? null,
      attributionText: `"${input.title}" (${input.packName}) by ${input.creator} (${input.licenseName})`,
      tags: input.tags ?? [],
    };
  }
}
