import type { VisionAdapter } from '../providers/types';
import type { QaCheckResult, QaCheckStatus, QaReport, RejectionNote } from '../schemas/qa';
import { projectFilePath, type ProjectStore } from '../storage';

export interface ImageQaOptions {
  stage?: string;
  assetId?: string;
  attempt?: number;
  mimeType?: 'image/png' | 'image/jpeg' | 'image/webp';
  signal?: AbortSignal;
}

export interface ImageQaOutcome {
  check: QaCheckResult;
  rejectionNote: RejectionNote | null;
}

export interface ClipQaDiagnostics {
  fileExists?: boolean;
  clipBytes?: Uint8Array;
  blackFrameCount?: number;
  freezeFrameCount?: number;
  durationSeconds?: number;
}

export interface ClipQaOptions {
  stage?: string;
  assetId?: string;
  attempt?: number;
  signal?: AbortSignal;
}

export interface ClipQaOutcome {
  checks: QaCheckResult[];
  rejectionNotes: RejectionNote[];
  overallStatus: QaCheckStatus;
}

/**
 * Aggregate check statuses conservatively:
 * - Any `fail` => `fail`
 * - Any `unknown` => `unknown` (never treated as `pass`)
 * - Any `warn` => `warn`
 * - All `pass` (non-empty) => `pass`
 */
export function computeOverallQaStatus(checks: readonly QaCheckResult[]): QaCheckStatus {
  if (checks.length === 0) {
    return 'unknown';
  }
  if (checks.some((c) => c.status === 'fail')) {
    return 'fail';
  }
  if (checks.some((c) => c.status === 'unknown')) {
    return 'unknown';
  }
  if (checks.some((c) => c.status === 'warn')) {
    return 'warn';
  }
  return 'pass';
}

/**
 * S3 / S4 image QA check using a VisionAdapter.
 * Never treats `unknown` as `pass`. Logs a `RejectionNote` with confidence on failure.
 */
export async function runImageQa(
  visionAdapter: VisionAdapter,
  imageBytes: Uint8Array,
  referenceBytes: readonly Uint8Array[],
  characterTokens: readonly string[],
  options: ImageQaOptions = {},
): Promise<ImageQaOutcome> {
  const stage = options.stage ?? 'S4';
  const assetId = options.assetId ?? 'image';
  const attempt = options.attempt ?? 1;
  const now = new Date().toISOString();

  if (imageBytes.byteLength === 0) {
    const reason = 'Generated image is empty (0 bytes).';
    return {
      check: {
        id: `${assetId}-vision`,
        name: `Image QA (${assetId})`,
        status: 'fail',
        message: reason,
        confidence: 1,
        details: { bytes: 0, referenceCount: referenceBytes.length },
      },
      rejectionNote: {
        timestamp: now,
        stage,
        assetId,
        reason,
        confidence: 1,
        attempt,
      },
    };
  }

  const rubric = [
    'Verify child-safe 3D storybook quality, zero visible text/watermarks/logos, and character consistency.',
    characterTokens.length > 0 ? `Characters: ${characterTokens.join(', ')}.` : '',
    `Reference count: ${referenceBytes.length}.`,
  ]
    .filter(Boolean)
    .join(' ');

  try {
    const result = await visionAdapter.evaluateMedia(
      {
        rubric,
        mediaBytes: imageBytes,
        mimeType: options.mimeType ?? 'image/png',
        contextPrompt:
          characterTokens.length > 0
            ? `Check consistency for tokens: ${characterTokens.join(', ')}`
            : undefined,
      },
      options.signal,
    );

    if (!Number.isFinite(result.confidence) || result.confidence < 0 || result.confidence > 1) {
      return {
        check: {
          id: `${assetId}-vision`,
          name: `Image QA (${assetId})`,
          status: 'unknown',
          message: 'Vision QA returned an invalid confidence score; manual review required.',
          details: { jobId: result.jobId },
        },
        rejectionNote: null,
      };
    }

    if (!result.pass) {
      const reason =
        result.issues.length > 0 ? result.issues.join('; ') : result.summary || 'Image QA failed.';
      return {
        check: {
          id: `${assetId}-vision`,
          name: `Image QA (${assetId})`,
          status: 'fail',
          message: reason,
          confidence: result.confidence,
          details: { score: result.score, jobId: result.jobId },
        },
        rejectionNote: {
          timestamp: now,
          stage,
          assetId,
          reason,
          confidence: result.confidence,
          attempt,
        },
      };
    }

    const status: QaCheckStatus = result.issues.length > 0 ? 'warn' : 'pass';
    return {
      check: {
        id: `${assetId}-vision`,
        name: `Image QA (${assetId})`,
        status,
        message:
          result.issues.length > 0
            ? `${result.summary} (warnings: ${result.issues.join('; ')})`
            : result.summary,
        confidence: result.confidence,
        details: { score: result.score, jobId: result.jobId },
      },
      rejectionNote: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      check: {
        id: `${assetId}-vision`,
        name: `Image QA (${assetId})`,
        status: 'unknown',
        message: `Vision QA unavailable: ${message}`,
      },
      rejectionNote: null,
    };
  }
}

/**
 * S9 clip QA check covering file presence, black/freeze frame diagnostics, and vision drift/text/safety.
 */
export async function runClipQa(
  visionAdapter: VisionAdapter,
  clipPath: string,
  referenceBytes: readonly Uint8Array[],
  characterTokens: readonly string[],
  diagnostics: ClipQaDiagnostics = {},
  options: ClipQaOptions = {},
): Promise<ClipQaOutcome> {
  const stage = options.stage ?? 'S9';
  const assetId = options.assetId ?? clipPath;
  const attempt = options.attempt ?? 1;
  const now = new Date().toISOString();

  const checks: QaCheckResult[] = [];
  const rejectionNotes: RejectionNote[] = [];

  // 1. Missing or empty file check
  const fileMissing =
    diagnostics.fileExists === false ||
    (diagnostics.clipBytes !== undefined && diagnostics.clipBytes.byteLength === 0);

  if (fileMissing) {
    const reason = `Clip file missing or empty: ${clipPath}`;
    checks.push({
      id: `${assetId}-file`,
      name: `Clip File Presence (${assetId})`,
      status: 'fail',
      message: reason,
      confidence: 1,
    });
    rejectionNotes.push({
      timestamp: now,
      stage,
      assetId,
      reason,
      confidence: 1,
      attempt,
    });
    return {
      checks,
      rejectionNotes,
      overallStatus: computeOverallQaStatus(checks),
    };
  }

  checks.push({
    id: `${assetId}-file`,
    name: `Clip File Presence (${assetId})`,
    status: diagnostics.fileExists === true || diagnostics.clipBytes ? 'pass' : 'unknown',
    message:
      diagnostics.fileExists === true || diagnostics.clipBytes
        ? `Clip file present (${diagnostics.clipBytes?.byteLength ?? 0} bytes).`
        : 'Clip file presence not verified.',
  });

  // 2. Black & freeze frame diagnostics
  if (diagnostics.blackFrameCount !== undefined || diagnostics.freezeFrameCount !== undefined) {
    const blackCount = diagnostics.blackFrameCount ?? 0;
    const freezeCount = diagnostics.freezeFrameCount ?? 0;
    if (blackCount > 0 || freezeCount > 0) {
      const reason = `Detected ${blackCount} black segment(s) and ${freezeCount} frozen segment(s).`;
      checks.push({
        id: `${assetId}-frames`,
        name: `Black/Freeze Frame Check (${assetId})`,
        status: 'fail',
        message: reason,
        details: { blackFrameCount: blackCount, freezeFrameCount: freezeCount },
      });
      rejectionNotes.push({
        timestamp: now,
        stage,
        assetId,
        reason,
        confidence: 1,
        attempt,
      });
    } else {
      checks.push({
        id: `${assetId}-frames`,
        name: `Black/Freeze Frame Check (${assetId})`,
        status: 'pass',
        message: 'Zero black or frozen frame segments detected.',
        details: { blackFrameCount: 0, freezeFrameCount: 0 },
      });
    }
  } else {
    checks.push({
      id: `${assetId}-frames`,
      name: `Black/Freeze Frame Check (${assetId})`,
      status: 'unknown',
      message: 'Black/freeze frame diagnostics were not run yet.',
    });
  }

  // 3. Vision drift / text / safety check
  if (diagnostics.clipBytes && diagnostics.clipBytes.byteLength > 0) {
    try {
      const result = await visionAdapter.evaluateMedia(
        {
          rubric: `Check video clip for character drift (${characterTokens.join(', ') || 'cast'}), unwanted text/watermarks, and child safety. References: ${referenceBytes.length}.`,
          mediaBytes: diagnostics.clipBytes,
          mimeType: 'video/mp4',
        },
        options.signal,
      );

      if (!result.pass) {
        const reason =
          result.issues.length > 0 ? result.issues.join('; ') : result.summary || 'Clip QA failed.';
        checks.push({
          id: `${assetId}-vision`,
          name: `Clip Vision QA (${assetId})`,
          status: 'fail',
          message: reason,
          confidence: result.confidence,
          details: { score: result.score, jobId: result.jobId },
        });
        rejectionNotes.push({
          timestamp: now,
          stage,
          assetId,
          reason,
          confidence: result.confidence,
          attempt,
        });
      } else {
        checks.push({
          id: `${assetId}-vision`,
          name: `Clip Vision QA (${assetId})`,
          status: result.issues.length > 0 ? 'warn' : 'pass',
          message: result.summary,
          confidence: result.confidence,
          details: { score: result.score, jobId: result.jobId },
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      checks.push({
        id: `${assetId}-vision`,
        name: `Clip Vision QA (${assetId})`,
        status: 'unknown',
        message: `Clip Vision QA unavailable: ${message}`,
      });
    }
  } else {
    checks.push({
      id: `${assetId}-vision`,
      name: `Clip Vision QA (${assetId})`,
      status: 'unknown',
      message: 'Clip bytes not provided for Vision QA.',
    });
  }

  return {
    checks,
    rejectionNotes,
    overallStatus: computeOverallQaStatus(checks),
  };
}

/**
 * Format a `QaReport` into a human-readable plain-text report (`qa-report.txt`).
 */
export function formatQaReportText(report: QaReport): string {
  const lines: string[] = [
    `GroveStudio AI — QA Report (${report.stage})`,
    `Evaluated At: ${report.evaluatedAt}`,
    `Overall Status: ${report.overallStatus.toUpperCase()}`,
    '',
    'Checks:',
  ];

  for (const check of report.checks) {
    const conf =
      check.confidence !== undefined
        ? ` [confidence: ${(check.confidence * 100).toFixed(0)}%]`
        : '';
    lines.push(`- [${check.status.toUpperCase()}] ${check.name}${conf}: ${check.message}`);
  }

  if (report.rejectionNotes.length > 0) {
    lines.push('', 'Rejection Notes:');
    for (const note of report.rejectionNotes) {
      const conf =
        note.confidence !== undefined
          ? ` (confidence: ${(note.confidence * 100).toFixed(0)}%)`
          : '';
      lines.push(
        `- [${note.stage}] ${note.assetId} attempt #${note.attempt}${conf}: ${note.reason}`,
      );
    }
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Persist both `qa-report.json` and `qa-report.txt` into the project directory.
 */
export async function saveQaReports(
  projectStore: ProjectStore,
  projectId: string,
  report: QaReport,
): Promise<{ jsonPath: string; textPath: string }> {
  const jsonPath = projectFilePath(projectId, 'qa-report.json');
  const textPath = projectFilePath(projectId, 'qa-report.txt');

  await projectStore.backend.writeText(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  await projectStore.backend.writeText(textPath, formatQaReportText(report));

  return { jsonPath, textPath };
}
