import type { ReactNode } from 'react';
import { useSettingsStore, useWorkspaceStore, type ScreenId } from '../store';

export interface LayoutProps {
  children: ReactNode;
  onReconnectFolder?: () => void;
}

const NAV_ITEMS: ReadonlyArray<{ id: ScreenId; label: string }> = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'new-video', label: 'New Video' },
  { id: 'compose', label: 'Compose (No-AI)' },
  { id: 'production-run', label: 'Production Run' },
  { id: 'assets', label: 'Assets & Cast' },
  { id: 'preview', label: 'Preview' },
  { id: 'settings', label: 'Settings' },
  { id: 'logs', label: 'Logs' },
];

export function Layout({ children, onReconnectFolder }: LayoutProps) {
  const activeScreen = useWorkspaceStore((s) => s.activeScreen);
  const setActiveScreen = useWorkspaceStore((s) => s.setActiveScreen);
  const theme = useWorkspaceStore((s) => s.theme);
  const toggleTheme = useWorkspaceStore((s) => s.toggleTheme);
  const folderReconnectRequired = useWorkspaceStore((s) => s.folderReconnectRequired);
  const setFolderReconnectRequired = useWorkspaceStore((s) => s.setFolderReconnectRequired);
  const unsupportedBrowserWarning = useWorkspaceStore((s) => s.unsupportedBrowserWarning);
  const providerMode = useSettingsStore((s) => s.providerMode);

  const isIsolated = typeof window !== 'undefined' && window.crossOriginIsolated === true;

  return (
    <div className={theme === 'dark' ? 'dark' : ''}>
      <div className="min-h-screen bg-cream-50 text-grove-900 transition-colors dark:bg-zinc-950 dark:text-zinc-100">
        <header className="border-b border-grove-200 bg-cream-100/90 px-6 py-4 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-grove-800 dark:text-grove-300">
                  GroveStudio AI
                </h1>
                <p className="text-xs text-grove-700 dark:text-zinc-400">
                  Local-first browser storybook video studio
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="provider-mode-badge"
                className={
                  providerMode === 'live'
                    ? 'rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-900/40 dark:text-amber-200'
                    : 'rounded-full bg-grove-100 px-3 py-1 text-xs font-semibold text-grove-800 dark:bg-zinc-800 dark:text-grove-300'
                }
              >
                {providerMode === 'live' ? 'Live Provider Mode (Billed)' : 'Offline Mock Mode'}
              </span>

              <span
                data-testid="isolation-badge"
                className="rounded-full bg-grove-100 px-3 py-1 text-xs font-medium text-grove-800 dark:bg-zinc-800 dark:text-grove-300"
              >
                {isIsolated ? 'Cross-Origin Isolated' : 'Standard Mode'}
              </span>

              <button
                type="button"
                data-testid="theme-toggle-btn"
                onClick={toggleTheme}
                aria-label="Toggle light and dark theme"
                className="rounded-lg border border-grove-300 bg-white px-3 py-1.5 text-xs font-medium text-grove-800 hover:bg-grove-50 focus:outline-none focus:ring-2 focus:ring-grove-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                {theme === 'dark' ? 'Light Theme' : 'Dark Studio'}
              </button>
            </div>
          </div>

          <nav
            aria-label="Primary studio navigation"
            className="mx-auto mt-4 flex max-w-6xl flex-wrap gap-1.5"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activeScreen === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`nav-${item.id}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => setActiveScreen(item.id)}
                  className={
                    isActive
                      ? 'rounded-lg bg-grove-700 px-3.5 py-2 text-sm font-medium text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-grove-500 dark:bg-grove-600'
                      : 'rounded-lg px-3.5 py-2 text-sm font-medium text-grove-800 hover:bg-grove-100 focus:outline-none focus:ring-2 focus:ring-grove-500 dark:text-zinc-300 dark:hover:bg-zinc-800'
                  }
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        </header>

        <div className="mx-auto max-w-6xl px-6 pt-4">
          {unsupportedBrowserWarning && (
            <div
              role="alert"
              data-testid="unsupported-browser-banner"
              className="mb-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/60 dark:text-red-200"
            >
              <strong>Browser Compatibility Notice:</strong> {unsupportedBrowserWarning}
            </div>
          )}

          {folderReconnectRequired && (
            <div
              role="alert"
              data-testid="permission-lost-banner"
              className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
            >
              <span>
                Workspace folder permission was lost. Reconnect your local folder to resume saving
                assets.
              </span>
              <button
                type="button"
                data-testid="reconnect-folder-btn"
                onClick={() => {
                  setFolderReconnectRequired(false);
                  onReconnectFolder?.();
                }}
                className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                Reconnect Folder
              </button>
            </div>
          )}
        </div>

        <main className="mx-auto max-w-6xl px-6 py-6">{children}</main>
      </div>
    </div>
  );
}
