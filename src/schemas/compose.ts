import { z } from 'zod';

export const ComposeCameraMoveSchema = z.enum([
  'slow-push-in',
  'pan-left',
  'pan-right',
  'gentle-zoom-out',
  'static',
]);
export type ComposeCameraMove = z.infer<typeof ComposeCameraMoveSchema>;

export const ComposeBackgroundPresetSchema = z.enum([
  'sunny-grove',
  'sunset-meadow',
  'starry-night',
  'wonder-ruins',
  'custom-image',
]);
export type ComposeBackgroundPreset = z.infer<typeof ComposeBackgroundPresetSchema>;

export const ComposeExpressionSchema = z.enum(['happy', 'curious', 'calm', 'shy']);
export type ComposeExpression = z.infer<typeof ComposeExpressionSchema>;

export const ComposeCharacterPlacementSchema = z.object({
  characterId: z.string().min(1),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  scale: z.number().positive(),
  expression: ComposeExpressionSchema,
});
export type ComposeCharacterPlacement = z.infer<typeof ComposeCharacterPlacementSchema>;

export const ComposeSceneSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  narration: z.string().min(1),
  durationSeconds: z.number().positive(),
  cameraMove: ComposeCameraMoveSchema,
  backgroundPreset: ComposeBackgroundPresetSchema,
  backgroundImagePath: z.string().nullable().optional(),
  glbModelPath: z.string().nullable().optional(),
  characters: z.array(ComposeCharacterPlacementSchema),
  sfxCue: z.string().nullable().optional(),
});
export type ComposeScene = z.infer<typeof ComposeSceneSchema>;

export const ComposeTimelineSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  aspectRatio: z.enum(['16:9', '9:16']),
  fps: z.number().int().positive().default(30),
  scenes: z.array(ComposeSceneSchema).min(1),
  musicPath: z.string().nullable().optional(),
  narratorEngine: z.enum(['kokoro', 'mock']).default('kokoro'),
});
export type ComposeTimeline = z.infer<typeof ComposeTimelineSchema>;

export function createDefaultComposeTimeline(): ComposeTimeline {
  return ComposeTimelineSchema.parse({
    id: `compose-${Date.now()}`,
    title: 'Luma Leaf in the Sunny Grove (Local Compose)',
    aspectRatio: '16:9',
    fps: 30,
    narratorEngine: 'mock',
    musicPath: null,
    scenes: [
      {
        id: 'scene-1',
        title: 'Morning Clearing',
        narration: 'Good morning, Little Grove! Luma Leaf stretched under the warm golden sun.',
        durationSeconds: 5,
        cameraMove: 'slow-push-in',
        backgroundPreset: 'sunny-grove',
        backgroundImagePath: null,
        glbModelPath: null,
        characters: [
          {
            characterId: 'luma-leaf',
            x: 0.38,
            y: 0.68,
            scale: 1,
            expression: 'happy',
          },
          {
            characterId: 'bibo-berry',
            x: 0.64,
            y: 0.72,
            scale: 0.95,
            expression: 'curious',
          },
        ],
        sfxCue: 'gentle morning birds',
      },
      {
        id: 'scene-2',
        title: 'Sunset Meadow',
        narration: 'Together they rolled a tiny dandelion seed toward a soft sunny patch of moss.',
        durationSeconds: 5,
        cameraMove: 'pan-right',
        backgroundPreset: 'sunset-meadow',
        backgroundImagePath: null,
        glbModelPath: null,
        characters: [
          {
            characterId: 'luma-leaf',
            x: 0.32,
            y: 0.7,
            scale: 1,
            expression: 'calm',
          },
          {
            characterId: 'piko-pinecone',
            x: 0.66,
            y: 0.68,
            scale: 1,
            expression: 'happy',
          },
        ],
        sfxCue: null,
      },
    ],
  });
}
