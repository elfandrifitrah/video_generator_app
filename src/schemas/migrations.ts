import { ProjectSchema, type Project } from './project.js';

export const CURRENT_SCHEMA_VERSION = 1;

type RawRecord = Record<string, unknown>;
type MigrationFn = (raw: RawRecord) => RawRecord;

/**
 * Sequential schema migrations keyed by source version.
 * Version 0 -> 1 upgrades pre-versioned legacy payloads to schemaVersion 1.
 */
const MIGRATIONS: Readonly<Record<number, MigrationFn>> = {
  0: (raw) => ({
    ...raw,
    schemaVersion: 1,
    humanContribution: raw.humanContribution ?? null,
    varietyReport: raw.varietyReport ?? null,
    rightsLedger: raw.rightsLedger ?? null,
  }),
};

function isRecord(value: unknown): value is RawRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Migrates an arbitrary parsed `project.json` object to `CURRENT_SCHEMA_VERSION`
 * and validates it strictly with `ProjectSchema`.
 */
export function migrateProjectJson(raw: unknown): Project {
  if (!isRecord(raw)) {
    throw new Error('Invalid project.json: expected a JSON object at root');
  }

  const rawVersion = raw.schemaVersion;
  let version = 0;

  if (rawVersion === undefined) {
    version = 0;
  } else if (typeof rawVersion === 'number' && Number.isInteger(rawVersion) && rawVersion >= 0) {
    version = rawVersion;
  } else {
    throw new Error(`Invalid project.json: schemaVersion must be a non-negative integer`);
  }

  if (version > CURRENT_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported project.json schemaVersion ${version} (max supported: ${CURRENT_SCHEMA_VERSION})`,
    );
  }

  let current: RawRecord = { ...raw };
  while (version < CURRENT_SCHEMA_VERSION) {
    const migrate = MIGRATIONS[version];
    if (!migrate) {
      throw new Error(`Missing migration path from schemaVersion ${version}`);
    }
    current = migrate(current);
    version += 1;
  }

  return ProjectSchema.parse(current);
}
