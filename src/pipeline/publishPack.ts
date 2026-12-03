import type {
  Beat,
  HumanContributionLog,
  ManifestEntry,
  Project,
  ProviderConfig,
  ProviderRightsRecord,
  RightsLedger,
} from '../schemas';
import { projectFilePath, type ProjectStore } from '../storage';

export interface CommercialRightsGateResult {
  readonly allowed: boolean;
  readonly blockedProviders: readonly string[];
  readonly betaWarnings: readonly string[];
  readonly blockingReasons: readonly string[];
}

const BETA_PREVIEW_MODEL_PATTERN = /(preview|beta|exp|experimental)/i;

/**
 * Enforces the Commercial Export / Publish Pack gate:
 * - Disables commercial export if any active (enabled, non-mock) provider has declared
 *   plan tier `free` or `unknown`.
 * - Flags any `-preview` / `beta` / `experimental` model IDs in manifest entries.
 */
export function checkCommercialRightsGate(
  providerConfigs: readonly ProviderConfig[],
  manifestEntries: readonly ManifestEntry[],
): CommercialRightsGateResult {
  const blockedProviders: string[] = [];
  const blockingReasons: string[] = [];
  const betaWarnings: string[] = [];

  for (const cfg of providerConfigs) {
    if (!cfg.enabled || cfg.provider === 'mock') {
      continue;
    }
    if (cfg.planTier === 'free' || cfg.planTier === 'unknown') {
      blockedProviders.push(cfg.provider);
      blockingReasons.push(
        `Provider "${cfg.provider}" has declared plan tier "${cfg.planTier}". Commercial export requires a declared "paid" plan tier in Settings.`,
      );
    }
  }

  for (const entry of manifestEntries) {
    if (entry.isBetaOrPreview || BETA_PREVIEW_MODEL_PATTERN.test(entry.model)) {
      betaWarnings.push(
        `Asset "${entry.path}" used beta/preview model "${entry.model}" (${entry.provider}). Verify provider commercial output terms before publishing.`,
      );
    }
  }

  return {
    allowed: blockedProviders.length === 0,
    blockedProviders,
    betaWarnings,
    blockingReasons,
  };
}

export interface OffPuttingFinding {
  readonly beatId: string;
  readonly category:
    | 'startling_sfx'
    | 'distress_cliffhanger'
    | 'scary_visual'
    | 'in_video_commerce';
  readonly message: string;
}

const STARTLING_SFX_PATTERN = /\b(scream|explosion|gunshot|jumpscare|loud bang|siren|horror)\b/i;
const DISTRESS_PATTERN =
  /\b(trapped forever|nobody will save|lost and crying|terrified|nightmare)\b/i;
const SCARY_VISUAL_PATTERN = /\b(scary face|creepy eyes|monster teeth|blood|gore|frightening)\b/i;
const COMMERCE_PATTERN =
  /\b(buy now|discount code|sponsored by|click the link|subscribe and buy|brand deal)\b/i;

/**
 * QA helper flagging off-putting content for Made-for-Kids episodes:
 * startling SFX cues, distress-baiting cliffhangers, scary visuals, or in-video commerce CTAs.
 */
export function checkOffPuttingContent(beats: readonly Beat[]): OffPuttingFinding[] {
  const findings: OffPuttingFinding[] = [];

  for (const beat of beats) {
    const sfxText = beat.sfxCue ?? '';
    if (STARTLING_SFX_PATTERN.test(sfxText)) {
      findings.push({
        beatId: beat.id,
        category: 'startling_sfx',
        message: `Beat ${beat.index} SFX cue "${sfxText}" may be startling for young viewers.`,
      });
    }
    if (DISTRESS_PATTERN.test(beat.narrationText)) {
      findings.push({
        beatId: beat.id,
        category: 'distress_cliffhanger',
        message: `Beat ${beat.index} narration contains distress-baiting phrasing.`,
      });
    }
    if (SCARY_VISUAL_PATTERN.test(beat.visualPromptEn)) {
      findings.push({
        beatId: beat.id,
        category: 'scary_visual',
        message: `Beat ${beat.index} visual prompt contains scary imagery terms.`,
      });
    }
    if (COMMERCE_PATTERN.test(beat.narrationText) || COMMERCE_PATTERN.test(beat.visualPromptEn)) {
      findings.push({
        beatId: beat.id,
        category: 'in_video_commerce',
        message: `Beat ${beat.index} contains in-video commerce/brand CTA language.`,
      });
    }
  }

  return findings;
}

export interface BuildPublishPackOptions {
  readonly creditsText?: string;
  readonly thirdPartyAssetCount?: number;
}

export interface PublishPackResult {
  readonly packDir: string;
  readonly filesWritten: readonly string[];
  readonly rightsLedger: RightsLedger;
}

/**
 * Build `exports/publish-pack/` with all platform-readiness artifacts:
 * - `metadata.md` (titles, descriptions, hashtags, blank parent-facing sponsor section, AI disclosure guide, Made-for-Kids note)
 * - `rights-ledger.json`
 * - `human-contribution.json`
 * - `credits.txt`
 * - Copies of final MP4 (+ opt-in captioned MP4 if present), `.srt`, and thumbnail
 */
export async function buildPublishPack(
  projectStore: ProjectStore,
  project: Project,
  providerConfigs: readonly ProviderConfig[],
  options: BuildPublishPackOptions = {},
): Promise<PublishPackResult> {
  const gate = checkCommercialRightsGate(providerConfigs, project.manifest);
  if (!gate.allowed) {
    throw new Error(`Commercial Publish Pack blocked: ${gate.blockingReasons.join(' ')}`);
  }

  const now = new Date().toISOString();
  const packDir = projectFilePath(project.id, 'exports', 'publish-pack');
  const filesWritten: string[] = [];

  const providerRecords: ProviderRightsRecord[] = providerConfigs
    .filter((c) => c.enabled)
    .map((c) => ({
      provider: c.provider,
      planTier: c.planTier,
      declaredAt: c.declaredAt,
      hasBetaOrPreviewModels: project.manifest.some(
        (m) =>
          m.provider === c.provider &&
          (m.isBetaOrPreview || BETA_PREVIEW_MODEL_PATTERN.test(m.model)),
      ),
    }));

  const rightsLedger: RightsLedger = {
    projectId: project.id,
    generatedAt: now,
    commercialExportAllowed: gate.allowed,
    blockingReasons: [...gate.blockingReasons],
    providers: providerRecords,
    synthIdPresent: project.manifest.some((m) => Boolean(m.synthIdNote)),
    thirdPartyAssetCount: options.thirdPartyAssetCount ?? 0,
  };

  // 1. rights-ledger.json
  const ledgerPath = projectFilePath(project.id, 'exports', 'publish-pack', 'rights-ledger.json');
  await projectStore.backend.writeText(ledgerPath, `${JSON.stringify(rightsLedger, null, 2)}\n`);
  filesWritten.push(ledgerPath);

  // 2. human-contribution.json
  const humanLog: HumanContributionLog = project.humanContribution ?? {
    projectId: project.id,
    userPremise: project.input.prompt,
    directorsPassApproved: !project.input.draftMode,
    approvedAt: now,
    edits: [],
  };
  const humanPath = projectFilePath(
    project.id,
    'exports',
    'publish-pack',
    'human-contribution.json',
  );
  await projectStore.backend.writeText(humanPath, `${JSON.stringify(humanLog, null, 2)}\n`);
  filesWritten.push(humanPath);

  // 3. credits.txt
  const creditsPath = projectFilePath(project.id, 'exports', 'publish-pack', 'credits.txt');
  const creditsContent =
    options.creditsText ??
    `GroveStudio AI — Credits & Attribution (${project.input.title})\nGenerated: ${now}\nNo third-party stock assets used.\n`;
  await projectStore.backend.writeText(creditsPath, creditsContent);
  filesWritten.push(creditsPath);

  // 4. metadata.md
  const metadataMd = [
    `# Publish Pack Metadata — ${project.input.title}`,
    '',
    `- **Platform Preset:** ${project.input.platformPreset}`,
    `- **Aspect Ratio:** ${project.input.aspectRatio}`,
    `- **Language:** ${project.input.language}`,
    `- **Audience Flag:** ${project.input.audience}`,
    '',
    '## Suggested Title & Description',
    `**Title:** ${project.input.title}`,
    '',
    `**Description:** ${project.input.prompt}`,
    '',
    '**Hashtags:** #storybook #kidsanimation #bedtimestory #grovestudio',
    '',
    '## Parent-Facing Affiliate / Sponsor Disclosure (Blank — Edit If Applicable)',
    '_None declared. If you add affiliate links or sponsorships for parents, disclose them clearly here._',
    '',
    '## Platform AI Disclosure & Audience Checklist',
    '- **YouTube:** Review YouTube Studio "Altered or synthetic content" disclosure toggle if realistic media applies; set "Made for Kids" (`made_for_kids`) as appropriate (note: Made-for-Kids disables personalized ads and certain community features).',
    '- **TikTok:** Enable TikTok\'s "AI-generated content" label in post settings.',
    "- **Instagram Reels:** Apply Meta's AI info label if prompted.",
    ...(gate.betaWarnings.length > 0
      ? ['', '## Beta / Preview Model Warnings', ...gate.betaWarnings.map((w) => `- ${w}`)]
      : []),
    '',
  ].join('\n');

  const metadataPath = projectFilePath(project.id, 'exports', 'publish-pack', 'metadata.md');
  await projectStore.backend.writeText(metadataPath, metadataMd);
  filesWritten.push(metadataPath);

  // 5. Copy media artifacts if present
  const copyCandidates: Array<{ src: string; destName: string }> = [
    { src: projectFilePath(project.id, 'exports', 'final.mp4'), destName: 'final.mp4' },
    {
      src: projectFilePath(project.id, 'exports', 'final-captioned.mp4'),
      destName: 'final-captioned.mp4',
    },
    { src: projectFilePath(project.id, 'captions', 'subtitles.srt'), destName: 'subtitles.srt' },
    {
      src: projectFilePath(project.id, 'thumbnails', 'thumbnail.png'),
      destName: 'thumbnail.png',
    },
  ];

  for (const item of copyCandidates) {
    if (await projectStore.backend.exists(item.src)) {
      const bytes = await projectStore.backend.readBytes(item.src);
      const dest = projectFilePath(project.id, 'exports', 'publish-pack', item.destName);
      await projectStore.backend.writeBytes(dest, bytes);
      filesWritten.push(dest);
    }
  }

  return {
    packDir,
    filesWritten,
    rightsLedger,
  };
}
