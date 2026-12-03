import { describe, expect, it } from 'vitest';
import {
  computeOverallQaStatus,
  formatQaReportText,
  runClipQa,
  runImageQa,
  saveQaReports,
} from '../../src/pipeline/qaRunner';
import type { VisionAdapter, VisionEvaluateResult } from '../../src/providers/types';
import type { QaReport } from '../../src/schemas/qa';
import { MemoryStorageBackend, ProjectStore } from '../../src/storage';

function makeVisionStub(handler: () => Promise<VisionEvaluateResult>): VisionAdapter {
  return {
    id: 'mock-vision',
    displayName: 'Mock Vision',
    isMock: true,
    healthCheck: async () => ({
      status: 'ok',
      message: 'ok',
      checkedAt: new Date().toISOString(),
    }),
    evaluateMedia: async () => handler(),
  };
}

describe('qaRunner', () => {
  it('runImageQa handles pass, warn, fail (with RejectionNote), and unknown (never treated as pass)', async () => {
    const img = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

    const passAdapter = makeVisionStub(async () => ({
      jobId: 'v-pass',
      pass: true,
      score: 0.96,
      confidence: 0.92,
      summary: 'Clean storybook frame.',
      issues: [],
      model: 'mock-vision',
    }));
    const passRes = await runImageQa(passAdapter, img, [], ['LUMA_LEAF'], { assetId: 'kf-1' });
    expect(passRes.check.status).toBe('pass');
    expect(passRes.rejectionNote).toBeNull();

    const warnAdapter = makeVisionStub(async () => ({
      jobId: 'v-warn',
      pass: true,
      score: 0.8,
      confidence: 0.85,
      summary: 'Minor lighting shift.',
      issues: ['Slight warm tint'],
      model: 'mock-vision',
    }));
    const warnRes = await runImageQa(warnAdapter, img, [], ['LUMA_LEAF'], { assetId: 'kf-2' });
    expect(warnRes.check.status).toBe('warn');
    expect(warnRes.rejectionNote).toBeNull();

    const failAdapter = makeVisionStub(async () => ({
      jobId: 'v-fail',
      pass: false,
      score: 0.3,
      confidence: 0.88,
      summary: 'Text detected.',
      issues: ['Visible text watermark'],
      model: 'mock-vision',
    }));
    const failRes = await runImageQa(failAdapter, img, [], ['LUMA_LEAF'], {
      stage: 'S4',
      assetId: 'kf-3',
      attempt: 1,
    });
    expect(failRes.check.status).toBe('fail');
    expect(failRes.rejectionNote).not.toBeNull();
    expect(failRes.rejectionNote?.confidence).toBe(0.88);
    expect(failRes.rejectionNote?.reason).toContain('Visible text watermark');

    const errorAdapter = makeVisionStub(async () => {
      throw new Error('Vision timeout');
    });
    const unknownRes = await runImageQa(errorAdapter, img, [], ['LUMA_LEAF'], { assetId: 'kf-4' });
    expect(unknownRes.check.status).toBe('unknown');
    expect(computeOverallQaStatus([passRes.check, unknownRes.check])).toBe('unknown');
  });

  it('runClipQa detects missing files, black/freeze frames, and vision failures', async () => {
    const passAdapter = makeVisionStub(async () => ({
      jobId: 'v-clip-ok',
      pass: true,
      score: 0.95,
      confidence: 0.9,
      summary: 'Clip looks great.',
      issues: [],
      model: 'mock-vision',
    }));

    const missing = await runClipQa(passAdapter, 'clips/c1.mp4', [], ['LUMA_LEAF'], {
      fileExists: false,
    });
    expect(missing.overallStatus).toBe('fail');
    expect(missing.rejectionNotes).toHaveLength(1);

    const blackFrames = await runClipQa(passAdapter, 'clips/c2.mp4', [], ['LUMA_LEAF'], {
      fileExists: true,
      clipBytes: new Uint8Array([0, 0, 0, 1]),
      blackFrameCount: 2,
      freezeFrameCount: 0,
    });
    expect(blackFrames.overallStatus).toBe('fail');
    expect(blackFrames.rejectionNotes[0]?.reason).toContain('2 black segment');

    const clean = await runClipQa(passAdapter, 'clips/c3.mp4', [], ['LUMA_LEAF'], {
      fileExists: true,
      clipBytes: new Uint8Array([0, 0, 0, 1]),
      blackFrameCount: 0,
      freezeFrameCount: 0,
    });
    expect(clean.overallStatus).toBe('pass');
    expect(clean.rejectionNotes).toHaveLength(0);
  });

  it('formatQaReportText and saveQaReports write both qa-report.json and qa-report.txt', async () => {
    const mem = new MemoryStorageBackend();
    const store = new ProjectStore(mem);
    const report: QaReport = {
      stage: 'S9',
      evaluatedAt: '2026-12-03T13:00:00.000Z',
      overallStatus: 'fail',
      checks: [
        {
          id: 'c1-vision',
          name: 'Clip Vision QA (c1)',
          status: 'fail',
          message: 'Character drift detected',
          confidence: 0.85,
        },
      ],
      rejectionNotes: [
        {
          timestamp: '2026-12-03T13:00:00.000Z',
          stage: 'S9',
          assetId: 'c1',
          reason: 'Character drift detected',
          confidence: 0.85,
          attempt: 1,
        },
      ],
    };

    const { jsonPath, textPath } = await saveQaReports(store, 'ep-qa', report);
    expect(jsonPath).toBe('projects/ep-qa/qa-report.json');
    expect(textPath).toBe('projects/ep-qa/qa-report.txt');

    const savedJson = JSON.parse(await mem.readText(jsonPath)) as QaReport;
    expect(savedJson.overallStatus).toBe('fail');

    const savedText = await mem.readText(textPath);
    expect(savedText).toBe(formatQaReportText(report));
    expect(savedText).toContain('Overall Status: FAIL');
    expect(savedText).toContain('Character drift detected');
    expect(savedText).toContain('85%');
  });
});
