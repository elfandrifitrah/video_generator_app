import type { AssetRecord, LicensePolicyConfig } from '../schemas/library.js';
import { DEFAULT_LICENSE_POLICY, evaluateLicense } from './licensePolicy.js';

export interface S13LicenseGateResult {
  readonly passed: boolean;
  readonly blockingIssues: readonly string[];
}

/**
 * Generates a human-readable `credits.txt` listing every imported third-party
 * asset's title, creator, license, source URL, and attribution text.
 */
export function generateCreditsTxt(assets: readonly AssetRecord[]): string {
  if (assets.length === 0) {
    return '# Third-Party Asset Credits\n\nNo third-party library assets used in this episode.\n';
  }

  const lines: string[] = ['# Third-Party Asset Credits', ''];
  for (const asset of assets) {
    const attr =
      asset.attributionText.trim() || `"${asset.title}" by ${asset.creator} (${asset.licenseName})`;
    lines.push(
      `- ${attr} | Source: ${asset.source} (${asset.sourceUrl}) | License: ${asset.licenseName}${asset.modifiedByApp ? ' [Modified]' : ''}`,
    );
  }
  lines.push('');
  return lines.join('\n');
}

/**
 * S13 License Export Gate:
 * Fails S13 if any timeline asset has a blocked/unknown/missing license
 * (without a typed override reason) or if required attribution is missing
 * from `credits.txt`.
 */
export function checkS13LicenseGate(
  assets: readonly AssetRecord[],
  creditsTxt: string,
  policy: LicensePolicyConfig = DEFAULT_LICENSE_POLICY,
): S13LicenseGateResult {
  const blockingIssues: string[] = [];

  for (const asset of assets) {
    const decision = evaluateLicense(asset, policy, asset.overrideReason);
    if (!decision.allowed) {
      blockingIssues.push(
        `Asset "${asset.title}" (${asset.id}) blocked: ${decision.reasons.join(' ')}`,
      );
      continue;
    }

    if (decision.requiresAttribution) {
      const expected = asset.attributionText.trim() || asset.creator.trim();
      if (!expected || !creditsTxt.includes(expected)) {
        blockingIssues.push(
          `Asset "${asset.title}" (${asset.id}) is missing required attribution in credits.txt.`,
        );
      }
    }
  }

  return {
    passed: blockingIssues.length === 0,
    blockingIssues,
  };
}
