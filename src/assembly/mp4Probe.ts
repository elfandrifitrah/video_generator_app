export interface Mp4ProbeResult {
  readonly valid: boolean;
  readonly majorBrand: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly durationSeconds: number | null;
  readonly fps: number | null;
  readonly codec: string | null;
  readonly pixelFormat: string | null;
}

const CONTAINER_BOXES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);

function readFourCC(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

function readUint64AsNumber(view: DataView, offset: number): number {
  const high = view.getUint32(offset, false);
  const low = view.getUint32(offset + 4, false);
  return high * 4294967296 + low;
}

/**
 * Pure-TypeScript ISO-BMFF MP4 box parser (zero external dependencies, no ffprobe).
 * Walks `ftyp`, `moov` -> `mvhd`, `trak` -> `tkhd`, `mdia` -> `mdhd`,
 * `minf` -> `stbl` -> (`stsd`, `stts`) to extract video stream properties.
 */
export function probeMp4(bytes: Uint8Array): Mp4ProbeResult {
  if (bytes.byteLength < 8) {
    return {
      valid: false,
      majorBrand: null,
      width: null,
      height: null,
      durationSeconds: null,
      fps: null,
      codec: null,
      pixelFormat: null,
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let majorBrand: string | null = null;
  let hasFtyp = false;
  let hasMoov = false;
  let width: number | null = null;
  let height: number | null = null;
  let movieDurationSeconds: number | null = null;
  let trackTimescale: number | null = null;
  let trackDurationSeconds: number | null = null;
  let fps: number | null = null;
  let codec: string | null = null;
  let pixelFormat: string | null = null;

  function walkBoxes(start: number, end: number): void {
    let offset = start;
    while (offset + 8 <= end) {
      let size = view.getUint32(offset, false);
      const type = readFourCC(view, offset + 4);
      let headerSize = 8;

      if (size === 1) {
        if (offset + 16 > end) break;
        size = readUint64AsNumber(view, offset + 8);
        headerSize = 16;
      } else if (size === 0) {
        size = end - offset;
      }

      if (size < headerSize || offset + size > end) {
        break;
      }

      const payloadStart = offset + headerSize;
      const boxEnd = offset + size;

      if (type === 'ftyp') {
        hasFtyp = true;
        if (payloadStart + 4 <= boxEnd) {
          majorBrand = readFourCC(view, payloadStart);
        }
      } else if (type === 'mvhd') {
        const version = view.getUint8(payloadStart);
        if (version === 0 && payloadStart + 20 <= boxEnd) {
          const timescale = view.getUint32(payloadStart + 12, false);
          const duration = view.getUint32(payloadStart + 16, false);
          if (timescale > 0) {
            movieDurationSeconds = duration / timescale;
          }
        } else if (version === 1 && payloadStart + 32 <= boxEnd) {
          const timescale = view.getUint32(payloadStart + 20, false);
          const duration = readUint64AsNumber(view, payloadStart + 24);
          if (timescale > 0) {
            movieDurationSeconds = duration / timescale;
          }
        }
      } else if (type === 'tkhd') {
        const version = view.getUint8(payloadStart);
        const dimOffset = version === 1 ? payloadStart + 88 : payloadStart + 76;
        if (dimOffset + 8 <= boxEnd) {
          const w = view.getUint32(dimOffset, false) >>> 16;
          const h = view.getUint32(dimOffset + 4, false) >>> 16;
          if (w > 0 && h > 0) {
            width = w;
            height = h;
          }
        }
      } else if (type === 'mdhd') {
        const version = view.getUint8(payloadStart);
        if (version === 0 && payloadStart + 20 <= boxEnd) {
          const ts = view.getUint32(payloadStart + 12, false);
          const dur = view.getUint32(payloadStart + 16, false);
          if (ts > 0) {
            trackTimescale = ts;
            trackDurationSeconds = dur / ts;
          }
        } else if (version === 1 && payloadStart + 32 <= boxEnd) {
          const ts = view.getUint32(payloadStart + 20, false);
          const dur = readUint64AsNumber(view, payloadStart + 24);
          if (ts > 0) {
            trackTimescale = ts;
            trackDurationSeconds = dur / ts;
          }
        }
      } else if (type === 'stsd') {
        // FullBox: 4 bytes version/flags + 4 bytes entryCount + first SampleEntry
        if (payloadStart + 16 <= boxEnd) {
          const entryCodec = readFourCC(view, payloadStart + 12);
          if (
            entryCodec === 'avc1' ||
            entryCodec === 'avc3' ||
            entryCodec === 'hvc1' ||
            entryCodec === 'hev1' ||
            entryCodec === 'mp4v' ||
            entryCodec === 'vp09' ||
            entryCodec === 'av01'
          ) {
            codec = entryCodec;
            pixelFormat = 'yuv420p';
            // VideoSampleEntry has width/height at +32/+34 from entry start (payloadStart + 8)
            const entryStart = payloadStart + 8;
            if (entryStart + 36 <= boxEnd) {
              const sw = view.getUint16(entryStart + 32, false);
              const sh = view.getUint16(entryStart + 34, false);
              if (sw > 0 && sh > 0) {
                width = width ?? sw;
                height = height ?? sh;
              }
            }
          }
        }
      } else if (type === 'stts') {
        if (payloadStart + 16 <= boxEnd) {
          const entryCount = view.getUint32(payloadStart + 4, false);
          if (entryCount > 0) {
            const sampleDelta = view.getUint32(payloadStart + 12, false);
            if (sampleDelta > 0 && trackTimescale && trackTimescale > 0) {
              fps = Math.round((trackTimescale / sampleDelta) * 100) / 100;
            }
          }
        }
      } else if (CONTAINER_BOXES.has(type)) {
        if (type === 'moov') {
          hasMoov = true;
        }
        walkBoxes(payloadStart, boxEnd);
      }

      offset = boxEnd;
    }
  }

  walkBoxes(0, bytes.byteLength);

  const durationSeconds = movieDurationSeconds ?? trackDurationSeconds;

  return {
    valid: hasFtyp && hasMoov,
    majorBrand,
    width,
    height,
    durationSeconds: durationSeconds !== null ? Math.round(durationSeconds * 1000) / 1000 : null,
    fps,
    codec,
    pixelFormat,
  };
}
