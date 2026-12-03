import type {
  ComposeBackgroundPreset,
  ComposeCameraMove,
  ComposeCharacterPlacement,
  ComposeScene,
} from '../schemas/compose';
import type { ParsedGlbMesh } from './gltfMiniParser';

export interface CameraTransform {
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

export interface ComposeRenderAssets {
  readonly backgroundImage?: CanvasImageSource | null;
  readonly glbMesh?: ParsedGlbMesh | null;
}

const BG_PALETTES: Readonly<
  Record<Exclude<ComposeBackgroundPreset, 'custom-image'>, [string, string, string]>
> = {
  'sunny-grove': ['#cde9c2', '#eef7dc', '#6b9a54'],
  'sunset-meadow': ['#f7c59f', '#fde4cf', '#7f9c5d'],
  'starry-night': ['#1e2749', '#30343f', '#2d4739'],
  'wonder-ruins': ['#b8d8d8', '#eef5db', '#7a9e7e'],
};

const CHARACTER_COLORS: Readonly<Record<string, { body: string; accent: string }>> = {
  'luma-leaf': { body: '#6fa853', accent: '#a8d672' },
  luma_leaf: { body: '#6fa853', accent: '#a8d672' },
  'bibo-berry': { body: '#c84b6e', accent: '#f28ca6' },
  bibo_berry: { body: '#c84b6e', accent: '#f28ca6' },
  'piko-pinecone': { body: '#9a6b47', accent: '#c9976d' },
  piko_pinecone: { body: '#9a6b47', accent: '#c9976d' },
  'dodo-droplet': { body: '#58a4d6', accent: '#9fd3f5' },
  dodo_droplet: { body: '#58a4d6', accent: '#9fd3f5' },
  'mimi-mushroom': { body: '#d9534f', accent: '#f7efe3' },
  mimi_mushroom: { body: '#d9534f', accent: '#f7efe3' },
  'koko-carrot': { body: '#e67e22', accent: '#58a65c' },
  koko_carrot: { body: '#e67e22', accent: '#58a65c' },
};

/** Smoothly interpolate camera scale and pan offsets for progress in [0, 1]. */
export function computeCameraTransform(move: ComposeCameraMove, progress: number): CameraTransform {
  const t = Math.max(0, Math.min(1, progress));
  const ease = t * t * (3 - 2 * t);
  switch (move) {
    case 'slow-push-in':
      return { scale: 1 + 0.12 * ease, offsetX: 0, offsetY: 0 };
    case 'gentle-zoom-out':
      return { scale: 1.12 - 0.12 * ease, offsetX: 0, offsetY: 0 };
    case 'pan-left':
      return { scale: 1.08, offsetX: 0.04 - 0.08 * ease, offsetY: 0 };
    case 'pan-right':
      return { scale: 1.08, offsetX: -0.04 + 0.08 * ease, offsetY: 0 };
    case 'static':
    default:
      return { scale: 1, offsetX: 0, offsetY: 0 };
  }
}

function drawClayCharacter(
  ctx: CanvasRenderingContext2D,
  placement: ComposeCharacterPlacement,
  timeSeconds: number,
  width: number,
  height: number,
): void {
  const palette = CHARACTER_COLORS[placement.characterId.toLowerCase()] ?? {
    body: '#7ca965',
    accent: '#b7db9e',
  };
  const bob = Math.sin(timeSeconds * 3 + placement.x * 6) * height * 0.012;
  const cx = placement.x * width;
  const cy = placement.y * height + bob;
  const radius = Math.min(width, height) * 0.085 * placement.scale;

  ctx.save();
  // Ground shadow
  ctx.fillStyle = 'rgba(30, 40, 25, 0.22)';
  ctx.beginPath();
  ctx.ellipse(
    cx,
    placement.y * height + radius * 0.95,
    radius * 0.85,
    radius * 0.25,
    0,
    0,
    Math.PI * 2,
  );
  ctx.fill();

  // Soft-3D clay body with radial highlight
  const grad = ctx.createRadialGradient(
    cx - radius * 0.3,
    cy - radius * 0.35,
    radius * 0.1,
    cx,
    cy,
    radius,
  );
  grad.addColorStop(0, palette.accent);
  grad.addColorStop(1, palette.body);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();

  // Eyes (gentle periodic blink)
  const isBlinking = Math.sin(timeSeconds * 1.4 + placement.x * 10) > 0.96;
  ctx.fillStyle = '#242921';
  const eyeY = cy - radius * 0.12;
  const eyeDx = radius * 0.28;
  const eyeR = radius * 0.1;
  if (isBlinking) {
    ctx.fillRect(cx - eyeDx - eyeR, eyeY, eyeR * 2, Math.max(2, radius * 0.05));
    ctx.fillRect(cx + eyeDx - eyeR, eyeY, eyeR * 2, Math.max(2, radius * 0.05));
  } else {
    ctx.beginPath();
    ctx.arc(cx - eyeDx, eyeY, eyeR, 0, Math.PI * 2);
    ctx.arc(cx + eyeDx, eyeY, eyeR, 0, Math.PI * 2);
    ctx.fill();
  }

  // Expression mouth
  ctx.strokeStyle = '#242921';
  ctx.lineWidth = Math.max(2, radius * 0.06);
  ctx.beginPath();
  if (placement.expression === 'happy') {
    ctx.arc(cx, cy + radius * 0.12, radius * 0.2, 0.15 * Math.PI, 0.85 * Math.PI);
  } else if (placement.expression === 'curious') {
    ctx.arc(cx, cy + radius * 0.22, radius * 0.08, 0, Math.PI * 2);
  } else {
    ctx.moveTo(cx - radius * 0.14, cy + radius * 0.2);
    ctx.lineTo(cx + radius * 0.14, cy + radius * 0.2);
  }
  ctx.stroke();
  ctx.restore();
}

function drawProjectedGlbMesh(
  ctx: CanvasRenderingContext2D,
  mesh: ParsedGlbMesh,
  timeSeconds: number,
  width: number,
  height: number,
): void {
  if (!mesh.valid || mesh.triangleCount === 0) return;

  const angle = timeSeconds * 0.6;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const scale = Math.min(width, height) * 0.22;
  const cx = width * 0.5;
  const cy = height * 0.52;

  const tris: Array<{ depth: number; pts: [number, number][]; shade: number }> = [];
  for (let i = 0; i < mesh.triangleCount; i += 1) {
    const i0 = mesh.indices[i * 3]! * 3;
    const i1 = mesh.indices[i * 3 + 1]! * 3;
    const i2 = mesh.indices[i * 3 + 2]! * 3;
    const verts = [i0, i1, i2].map((idx) => {
      const x = mesh.positions[idx] ?? 0;
      const y = mesh.positions[idx + 1] ?? 0;
      const z = mesh.positions[idx + 2] ?? 0;
      const rx = x * cosA - z * sinA;
      const rz = x * sinA + z * cosA + 3.2;
      const persp = 2.4 / Math.max(0.5, rz);
      return { px: cx + rx * scale * persp, py: cy - y * scale * persp, z: rz };
    });
    const avgZ = (verts[0]!.z + verts[1]!.z + verts[2]!.z) / 3;
    const shade = Math.max(0.35, Math.min(1, 1.15 - avgZ * 0.18));
    tris.push({
      depth: avgZ,
      pts: [
        [verts[0]!.px, verts[0]!.py],
        [verts[1]!.px, verts[1]!.py],
        [verts[2]!.px, verts[2]!.py],
      ],
      shade,
    });
  }

  // Painter's algorithm (back-to-front)
  tris.sort((a, b) => b.depth - a.depth);
  ctx.save();
  for (const tri of tris) {
    const g = Math.round(165 * tri.shade);
    const r = Math.round(135 * tri.shade);
    const b = Math.round(115 * tri.shade);
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.beginPath();
    ctx.moveTo(tri.pts[0]![0], tri.pts[0]![1]);
    ctx.lineTo(tri.pts[1]![0], tri.pts[1]![1]);
    ctx.lineTo(tri.pts[2]![0], tri.pts[2]![1]);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Pure Canvas2D soft-3D clay storybook renderer.
 */
export function renderComposeFrame(
  ctx: CanvasRenderingContext2D,
  scene: ComposeScene,
  timeSeconds: number,
  width: number,
  height: number,
  assets?: ComposeRenderAssets,
): void {
  const progress = scene.durationSeconds > 0 ? timeSeconds / scene.durationSeconds : 0;
  const cam = computeCameraTransform(scene.cameraMove, progress);

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // Apply camera zoom & pan around canvas center
  ctx.translate(width / 2 + cam.offsetX * width, height / 2 + cam.offsetY * height);
  ctx.scale(cam.scale, cam.scale);
  ctx.translate(-width / 2, -height / 2);

  // 1. Background
  if (scene.backgroundPreset === 'custom-image' && assets?.backgroundImage) {
    ctx.drawImage(assets.backgroundImage, 0, 0, width, height);
  } else {
    const presetKey =
      scene.backgroundPreset === 'custom-image' ? 'sunny-grove' : scene.backgroundPreset;
    const [top, mid, ground] = BG_PALETTES[presetKey];
    const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
    skyGrad.addColorStop(0, top);
    skyGrad.addColorStop(0.68, mid);
    skyGrad.addColorStop(1, ground);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, width, height);

    // Rolling storybook hill
    ctx.fillStyle = ground;
    ctx.beginPath();
    ctx.ellipse(width * 0.5, height * 0.98, width * 0.75, height * 0.34, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Optional 3D GLB prop mesh
  if (assets?.glbMesh) {
    drawProjectedGlbMesh(ctx, assets.glbMesh, timeSeconds, width, height);
  }

  // 3. Soft-3D clay characters
  for (const placement of scene.characters) {
    drawClayCharacter(ctx, placement, timeSeconds, width, height);
  }

  ctx.restore();
}
