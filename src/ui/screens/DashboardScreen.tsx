import { usePipelineStore, useWorkspaceStore } from '../../store';

export function DashboardScreen() {
  const projects = useWorkspaceStore((s) => s.projects);
  const castLibrary = useWorkspaceStore((s) => s.castLibrary);
  const storageKind = useWorkspaceStore((s) => s.storageKind);
  const backendLabel = useWorkspaceStore((s) => s.backend.label);
  const setActiveProjectId = useWorkspaceStore((s) => s.setActiveProjectId);
  const setActiveScreen = useWorkspaceStore((s) => s.setActiveScreen);
  const createVerticalTeaser = usePipelineStore((s) => s.createVerticalTeaser);

  return (
    <div className="space-y-6" data-testid="screen-dashboard">
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-grove-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div>
          <h2 className="font-display text-xl font-semibold text-grove-900 dark:text-grove-200">
            Studio Dashboard
          </h2>
          <p className="mt-1 text-sm text-grove-700 dark:text-zinc-400">
            Storage backend: <strong className="font-semibold">{backendLabel}</strong> (
            {storageKind}) · Cast Library:{' '}
            <strong className="font-semibold">{castLibrary.length}</strong> characters
          </p>
        </div>
        <button
          type="button"
          data-testid="dashboard-new-video-btn"
          onClick={() => setActiveScreen('new-video')}
          className="rounded-xl bg-grove-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-grove-800 focus:outline-none focus:ring-2 focus:ring-grove-500"
        >
          + New Video Episode
        </button>
      </section>

      <section className="rounded-2xl border border-grove-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <h3 className="font-display text-lg font-semibold text-grove-900 dark:text-grove-200">
          Projects ({projects.length})
        </h3>
        {projects.length === 0 ? (
          <p className="mt-3 text-sm text-grove-700 dark:text-zinc-400">
            No episodes yet. Start a new Draft or Full episode from the New Video screen.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-grove-100 dark:divide-zinc-800">
            {projects.map((project) => {
              const isCompleted16x9 =
                project.input.aspectRatio === '16:9' && project.steps.S14?.status === 'succeeded';
              return (
                <li
                  key={project.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div>
                    <p className="font-medium text-grove-900 dark:text-zinc-100">
                      {project.input.title}
                    </p>
                    <p className="text-xs text-grove-700 dark:text-zinc-400">
                      {project.input.aspectRatio} · {project.input.targetDurationSeconds}s ·{' '}
                      {project.input.language} · {project.input.draftMode ? 'Draft' : 'Full'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveProjectId(project.id);
                        setActiveScreen('production-run');
                      }}
                      className="rounded-lg border border-grove-300 px-3 py-1.5 text-xs font-medium text-grove-800 hover:bg-grove-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      Open Run
                    </button>
                    {isCompleted16x9 && (
                      <button
                        type="button"
                        data-testid={`create-teaser-${project.id}`}
                        onClick={async () => {
                          const beatIds = project.beats.slice(0, 3).map((b) => b.id);
                          const teaser = await createVerticalTeaser(project.id, beatIds, 30);
                          if (teaser) {
                            setActiveProjectId(teaser.id);
                            setActiveScreen('production-run');
                          }
                        }}
                        className="rounded-lg bg-grove-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-grove-700"
                      >
                        Create 9:16 Teaser
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
