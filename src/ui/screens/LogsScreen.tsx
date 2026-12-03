import { useState } from 'react';
import { redactString } from '../../security/redaction';
import { useWorkspaceStore } from '../../store';

export function LogsScreen() {
  const logs = useWorkspaceStore((s) => s.logs);
  const [levelFilter, setLevelFilter] = useState<'all' | 'info' | 'warn' | 'error'>('all');
  const [stageFilter, setStageFilter] = useState('');
  const [copied, setCopied] = useState(false);

  const filtered = logs.filter((entry) => {
    if (levelFilter !== 'all' && entry.level !== levelFilter) return false;
    if (
      stageFilter.trim() &&
      !(entry.stage ?? '').toLowerCase().includes(stageFilter.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const redactedLines = filtered.map((entry) => redactString(JSON.stringify(entry))).join('\n');

  async function handleCopy(): Promise<void> {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(redactedLines);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="space-y-4" data-testid="screen-logs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold text-grove-900 dark:text-zinc-100">
            Redacted Event Logs
          </h2>
          <p className="text-sm text-grove-700 dark:text-zinc-400">
            Append-only <code>events.ndjson</code> diagnostics with automatic secret redaction.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleCopy()}
          className="rounded-lg border border-grove-300 bg-white px-3 py-1.5 text-xs font-medium text-grove-800 hover:bg-cream-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
        >
          {copied ? 'Copied!' : 'Copy Diagnostics'}
        </button>
      </div>

      <div className="flex flex-wrap gap-3">
        <select
          aria-label="Filter logs by level"
          value={levelFilter}
          onChange={(e) => setLevelFilter(e.target.value as 'all' | 'info' | 'warn' | 'error')}
          className="rounded-lg border border-grove-200 bg-white px-3 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-900"
        >
          <option value="all">All Levels</option>
          <option value="info">Info</option>
          <option value="warn">Warn</option>
          <option value="error">Error</option>
        </select>

        <input
          type="text"
          aria-label="Filter logs by stage"
          value={stageFilter}
          onChange={(e) => setStageFilter(e.target.value)}
          placeholder="Filter by stage (e.g. S6, S14)..."
          className="rounded-lg border border-grove-200 bg-white px-3 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-900"
        />
      </div>

      <section className="rounded-2xl border border-grove-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        {filtered.length === 0 ? (
          <p className="text-sm text-grove-700 dark:text-zinc-400">
            No log events match the current filter.
          </p>
        ) : (
          <pre className="max-h-[480px] overflow-auto rounded-lg bg-cream-50 p-3 text-xs text-grove-900 dark:bg-zinc-950 dark:text-zinc-200">
            {redactedLines}
          </pre>
        )}
      </section>
    </div>
  );
}
