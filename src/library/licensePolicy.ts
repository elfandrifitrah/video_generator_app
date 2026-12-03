import { checkLocalDenylist } from '../config/denylist.js';
import type { AssetRecord, LicenseDecision, LicensePolicyConfig } from '../schemas/library.js';

export const DEFAULT_LICENSE_POLICY: LicensePolicyConfig = {
  allowedLicenses: ['CC0', 'PDM', 'CC BY', 'PIXABAY', 'PEXELS'],
  blockedLicenseTokens: ['NC', 'ND', 'SA', 'UNKNOWN', 'ALL RIGHTS RESERVED'],
  requireAttributionForCcBy: true,
  requirePromptGuardClean: true,
};

function normalizeLicense(name: string): string {
  return name.trim().toUpperCase().replace(/[-_]+/g, ' ');
}

function hasBlockedToken(
  normalizedLicense: string,
  blockedTokens: readonly string[],
): string | null {
  const words = normalizedLicense.split(/[\s/]+/).filter(Boolean);
  for (const token of blockedTokens) {
    const upper = token.trim().toUpperCase();
    if (!upper) continue;
    if (upper.includes(' ')) {
      if (normalizedLicense.includes(upper)) return upper;
    } else if (words.includes(upper)) {
      return upper;
    }
  }
  return null;
}

function matchesAllowedLicense(
  normalizedLicense: string,
  allowedLicenses: readonly string[],
): boolean {
  for (const allowed of allowedLicenses) {
    const upper = normalizeLicense(allowed);
    if (normalizedLicense === upper || normalizedLicense.startsWith(`${upper} `)) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates a third-party asset against the editable LicensePolicy:
 * - Auto-allows CC0, PDM, CC BY, Pixabay, Pexels (with attribution noted)
 * - Blocks NC, ND, SA, unknown/missing licenses, and PromptGuard denylist hits
 * - Permits override ONLY when a non-empty typed `overrideReason` is provided
 */
export function evaluateLicense(
  asset: Pick<AssetRecord, 'title' | 'tags' | 'licenseName' | 'attributionText' | 'overrideReason'>,
  policy: LicensePolicyConfig = DEFAULT_LICENSE_POLICY,
  overrideReason?: string | null,
): LicenseDecision {
  const reasons: string[] = [];
  const normalized = normalizeLicense(asset.licenseName || '');
  const requiresAttribution = normalized.startsWith('CC BY') || normalized.startsWith('PEXELS');

  if (!normalized) {
    reasons.push('Missing license name.');
  } else {
    const blocked = hasBlockedToken(normalized, policy.blockedLicenseTokens);
    if (blocked) {
      reasons.push(`License "${asset.licenseName}" contains blocked clause "${blocked}".`);
    } else if (!matchesAllowedLicense(normalized, policy.allowedLicenses)) {
      reasons.push(`License "${asset.licenseName}" is not on the allowlist.`);
    }
  }

  if (
    policy.requireAttributionForCcBy &&
    requiresAttribution &&
    asset.attributionText.trim().length === 0
  ) {
    reasons.push('Required attribution text is missing for this license.');
  }

  if (policy.requirePromptGuardClean) {
    const textToCheck = [asset.title, ...(asset.tags ?? [])].join(' ');
    const denylistHits = checkLocalDenylist(textToCheck);
    if (denylistHits.length > 0) {
      reasons.push(
        `Asset title/tags matched PromptGuard denylist (${denylistHits.map((m) => m.category).join(', ')}).`,
      );
    }
  }

  if (reasons.length === 0) {
    return {
      status: 'allowed',
      allowed: true,
      reasons: [],
      requiresAttribution,
      overrideReason: null,
    };
  }

  const effectiveOverride = (overrideReason ?? asset.overrideReason ?? '').trim();
  if (effectiveOverride.length > 0) {
    return {
      status: 'overridden',
      allowed: true,
      reasons,
      requiresAttribution,
      overrideReason: effectiveOverride,
    };
  }

  return {
    status: 'blocked',
    allowed: false,
    reasons,
    requiresAttribution,
    overrideReason: null,
  };
}
