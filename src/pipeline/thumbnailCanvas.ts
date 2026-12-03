export type ThumbnailTitlePosition = 'top' | 'center' | 'bottom';

export type ThumbnailColorPresetId = 'storybook-gold' | 'forest-cream' | 'sky-bright';

export interface ThumbnailColorPreset {
  readonly id: ThumbnailColorPresetId;
  readonly label: string;
  readonly fillColor: string;
  readonly strokeColor: string;
  readonly shadowColor: string;
}

export const THUMBNAIL_COLOR_PRESETS: Readonly<
  Record<ThumbnailColorPresetId, ThumbnailColorPreset>
> = {
  'storybook-gold': {
    id: 'storybook-gold',
    label: 'Storybook Gold',
    fillColor: '#FFF3B0',
    strokeColor: '#3B2818',
    shadowColor: 'rgba(28, 18, 10, 0.55)',
  },
  'forest-cream': {
    id: 'forest-cream',
    label: 'Forest Cream',
    fillColor: '#FAF6EB',
    strokeColor: '#1E402B',
    shadowColor: 'rgba(14, 34, 20, 0.55)',
  },
  'sky-bright': {
    id: 'sky-bright',
    label: 'Sky Bright',
    fillColor: '#FFFFFF',
    strokeColor: '#1D3557',
    shadowColor: 'rgba(15, 28, 48, 0.55)',
  },
} as const;

export interface ThumbnailOverlayOptions {
  /** Default OFF: primary thumbnail stays clean unless explicitly enabled. */
  readonly enabled: boolean;
  readonly title: string;
  readonly position: ThumbnailTitlePosition;
  readonly colorPreset: ThumbnailColorPresetId;
  readonly fontFamily?: string;
}

export const DEFAULT_THUMBNAIL_OVERLAY_OPTIONS: ThumbnailOverlayOptions = {
  enabled: false,
  title: '',
  position: 'bottom',
  colorPreset: 'storybook-gold',
  fontFamily: 'Fredoka, sans-serif',
};

export interface ThumbnailTextLayout {
  readonly lines: readonly string[];
  readonly fontSizePx: number;
  readonly centerX: number;
  readonly startY: number;
  readonly lineHeightPx: number;
}

/**
 * Pure layout calculation for thumbnail title overlay (testable without DOM).
 */
export function computeThumbnailTextLayout(
  width: number,
  height: number,
  title: string,
  position: ThumbnailTitlePosition,
): ThumbnailTextLayout {
  const words = title.trim().split(/\s+/).filter(Boolean);
  const fontSizePx = Math.max(36, Math.round(Math.min(width, height) * 0.085));
  const maxCharsPerLine = width >= height ? 22 : 14;

  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && candidate.length > maxCharsPerLine) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) {
    lines.push(current);
  }

  const lineHeightPx = Math.round(fontSizePx * 1.18);
  const totalHeight = lines.length * lineHeightPx;

  let startY: number;
  if (position === 'top') {
    startY = Math.round(height * 0.14) + fontSizePx;
  } else if (position === 'center') {
    startY = Math.round((height - totalHeight) / 2) + fontSizePx;
  } else {
    startY = Math.round(height * 0.86) - totalHeight + fontSizePx;
  }

  return {
    lines,
    fontSizePx,
    centerX: Math.round(width / 2),
    startY,
    lineHeightPx,
  };
}

/**
 * Draws the optional rounded-font title overlay onto a 2D canvas context.
 */
export function drawThumbnailOverlayOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: ThumbnailOverlayOptions,
): void {
  if (!options.enabled || options.title.trim().length === 0) {
    return;
  }

  const preset = THUMBNAIL_COLOR_PRESETS[options.colorPreset];
  const layout = computeThumbnailTextLayout(width, height, options.title, options.position);
  const fontFamily = options.fontFamily ?? 'Fredoka, sans-serif';

  ctx.save();
  ctx.font = `700 ${layout.fontSizePx}px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(6, Math.round(layout.fontSizePx * 0.14));
  ctx.strokeStyle = preset.strokeColor;
  ctx.fillStyle = preset.fillColor;
  ctx.shadowColor = preset.shadowColor;
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;

  layout.lines.forEach((line, idx) => {
    const y = layout.startY + idx * layout.lineHeightPx;
    ctx.strokeText(line, layout.centerX, y);
    ctx.fillText(line, layout.centerX, y);
  });

  ctx.restore();
}
