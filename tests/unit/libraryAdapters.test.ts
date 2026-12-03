import { describe, expect, it } from 'vitest';
import {
  isKokoroWeightsUrlAllowed,
  KokoroLocalTtsAdapter,
  measureWavDurationSeconds,
} from '../../src/providers/kokoroLocalTts';
import {
  FreesoundAdapter,
  LocalPackImporter,
  OpenverseAdapter,
  PexelsAdapter,
  PixabayAdapter,
  PolyPizzaAdapter,
} from '../../src/providers/library';

describe('M7 Asset Library Adapters & KokoroLocalTtsAdapter', () => {
  it('Openverse, Freesound, PolyPizza, Pixabay, Pexels, and LocalPackImporter return normalized items', async () => {
    const openverse = new OpenverseAdapter({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            results: [
              {
                id: 'ov1',
                title: 'Mossy Path',
                creator: 'Alice',
                foreign_landing_url: 'https://openverse.org/image/ov1',
                url: 'https://cdn.example.com/ov1.png',
                license: 'cc0',
                tags: [{ name: 'forest' }],
              },
            ],
          }),
          { status: 200 },
        ),
    });
    const ovItems = await openverse.search('forest');
    expect(ovItems).toHaveLength(1);
    expect(ovItems[0]?.licenseName).toBe('CC0');

    const freesound = new FreesoundAdapter({
      apiKey: 'fs-key',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            results: [
              {
                id: 42,
                name: 'Gentle Brook',
                username: 'nature_sfx',
                url: 'https://freesound.org/s/42/',
                license: 'https://creativecommons.org/publicdomain/zero/1.0/',
                previews: { 'preview-hq-mp3': 'https://cdn.freesound.org/42.mp3' },
              },
            ],
          }),
          { status: 200 },
        ),
    });
    const fsItems = await freesound.search('brook');
    expect(fsItems[0]?.licenseName).toBe('CC0');

    const poly = new PolyPizzaAdapter({
      apiKey: 'pp-key',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            results: [
              {
                ID: 'tree1',
                Title: 'Oak Tree',
                Creator: { Username: 'Quaternius' },
                License: 'CC0',
              },
            ],
          }),
          { status: 200 },
        ),
    });
    const polyItems = await poly.search('tree');
    expect(polyItems[0]?.kind).toBe('model3d');

    // Pixabay & Pexels are disabled by default
    const disabledPixabay = new PixabayAdapter();
    expect(disabledPixabay.enabledByDefault).toBe(false);
    await expect(disabledPixabay.search('forest')).rejects.toThrow(/disabled by default/);

    const enabledPixabay = new PixabayAdapter({
      apiKey: 'px-key',
      enabled: true,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            hits: [
              {
                id: 7,
                tags: 'sun, meadow',
                user: 'Bob',
                pageURL: 'https://pixabay.com/p/7',
                largeImageURL: 'https://cdn.pixabay.com/7.jpg',
              },
            ],
          }),
          { status: 200 },
        ),
    });
    expect((await enabledPixabay.search('meadow'))[0]?.licenseName).toBe('Pixabay');

    const enabledPexels = new PexelsAdapter({
      apiKey: 'pex-key',
      enabled: true,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            photos: [
              {
                id: 9,
                alt: 'Morning Dew',
                photographer: 'Jane',
                url: 'https://pexels.com/photo/9',
                src: { large: 'https://images.pexels.com/9.jpg' },
              },
            ],
          }),
          { status: 200 },
        ),
    });
    const pexItems = await enabledPexels.search('dew');
    expect(pexItems[0]?.attributionText).toContain('Jane');
    expect(pexItems[0]?.attributionText).toContain('Pexels');

    const localImporter = new LocalPackImporter();
    expect((await localImporter.healthCheck()).status).toBe('ok');
    const localItem = localImporter.createItemFromForm({
      packName: 'Kenney Nature Kit',
      title: 'Pine Tree',
      creator: 'Kenney',
      kind: 'model3d',
      licenseName: 'CC0',
    });
    expect(localItem.source).toBe('local-pack');
    expect(localItem.licenseName).toBe('CC0');
  });

  it('KokoroLocalTtsAdapter measures beat audio duration from WAV bytes and validates allowlisted hosts', async () => {
    expect(
      isKokoroWeightsUrlAllowed('https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX'),
    ).toBe(true);
    expect(isKokoroWeightsUrlAllowed('https://evil.example.com/weights.onnx')).toBe(false);

    const adapter = new KokoroLocalTtsAdapter();
    const health = await adapter.healthCheck();
    expect(['ok', 'unverified']).toContain(health.status);
    expect(health.details?.hasWasm).toBe(true);

    const tts = await adapter.generateTts({
      text: 'Luma Leaf smiled at the rolling seed on the sunny path.',
      voiceId: 'af_heart',
      language: 'en-US',
    });
    expect(tts.mimeType).toBe('audio/wav');
    expect(tts.durationSeconds).toBeGreaterThan(0);
    expect(tts.durationSeconds).toBe(measureWavDurationSeconds(tts.bytes));
    expect(tts.characterTimestamps).toEqual([]);
  });
});
