import { useState } from 'react';
import { checkLocalDenylist } from '../../config/denylist';
import { useWorkspaceStore } from '../../store';

type AssetTab = 'references' | 'keyframes' | 'clips' | 'audio' | 'cast-library' | 'asset-library';

export function AssetsScreen() {
  const projects = useWorkspaceStore((s) => s.projects);
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const castLibrary = useWorkspaceStore((s) => s.castLibrary);
  const addCustomCharacter = useWorkspaceStore((s) => s.addCustomCharacter);

  const [tab, setTab] = useState<AssetTab>('cast-library');
  const [charName, setCharName] = useState('');
  const [charDesc, setCharDesc] = useState('');
  const [charError, setCharError] = useState<string | null>(null);

  const project = projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;

  function handleAddCharacter(e: React.FormEvent): void {
    e.preventDefault();
    const combined = `${charName} ${charDesc}`;
    const matches = checkLocalDenylist(combined);
    if (matches.length > 0) {
      setCharError(`Blocked by PromptGuard: ${matches.map((m) => m.category).join(', ')}`);
      return;
    }
    const id = charName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_');
    if (!id) return;
    addCustomCharacter({
      id,
      token: id.toUpperCase(),
      name: charName.trim(),
      description: charDesc.trim(),
      canonicalReferencePath: null,
    });
    setCharName('');
    setCharDesc('');
    setCharError(null);
  }

  return (
    <div className="space-y-6" data-testid="screen-assets">
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['cast-library', 'Cast Library'],
            ['asset-library', 'Asset Library (Licensed)'],
            ['references', 'References'],
            ['keyframes', 'Keyframes'],
            ['clips', 'Clips'],
            ['audio', 'Audio / Music / SFX'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={
              tab === id
                ? 'rounded-lg bg-grove-700 px-3.5 py-2 text-xs font-semibold text-white'
                : 'rounded-lg border border-grove-200 bg-white px-3.5 py-2 text-xs font-medium text-grove-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200'
            }
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'asset-library' && (
        <section
          data-testid="asset-library-panel"
          className="space-y-4 rounded-2xl border border-grove-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
        >
          <h2 className="font-display text-lg font-semibold">Licensed Third-Party Asset Library</h2>
          <p className="text-xs text-grove-700 dark:text-zinc-400">
            License Policy: Auto-allows <strong>CC0, PDM, CC BY, Pixabay, Pexels</strong> (with
            attribution &amp; download-at-import). Blocks <strong>NC, ND, SA, unknown</strong>, and
            PromptGuard denylist matches.
          </p>
          <div className="grid gap-3 md:grid-cols-3">
            {[
              { name: 'Openverse', status: 'Enabled', note: 'CC0 / CC BY images & audio' },
              { name: 'Freesound', status: 'Enabled', note: 'Previews default; CC0 / CC BY SFX' },
              { name: 'Poly Pizza', status: 'Enabled', note: 'CC0 / CC BY 3D props' },
              { name: 'Pixabay', status: 'Off by default', note: '100 req/min, 24h cache' },
              { name: 'Pexels', status: 'Off by default', note: '200 req/hr, photographer credit' },
              {
                name: 'Local Pack Importer',
                status: 'Enabled',
                note: 'Kenney / Quaternius manual license form',
              },
            ].map((src) => (
              <div
                key={src.name}
                className="rounded-xl border border-grove-200 bg-cream-50 p-3 text-xs dark:border-zinc-700 dark:bg-zinc-800/60"
              >
                <div className="flex items-center justify-between font-semibold text-grove-900 dark:text-grove-200">
                  <span>{src.name}</span>
                  <span className="text-[11px] font-normal opacity-75">{src.status}</span>
                </div>
                <p className="mt-1 text-grove-700 dark:text-zinc-400">{src.note}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'cast-library' && (
        <section className="space-y-4 rounded-2xl border border-grove-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <h2 className="font-display text-lg font-semibold">
            Workspace Cast Library ({castLibrary.length})
          </h2>
          <div className="grid gap-3 md:grid-cols-3">
            {castLibrary.map((c) => (
              <div
                key={c.id}
                className="rounded-xl border border-grove-200 bg-cream-50 p-3 text-xs dark:border-zinc-700 dark:bg-zinc-800/60"
              >
                <p className="font-semibold text-grove-900 dark:text-grove-200">
                  {c.name} <span className="font-mono text-[11px] opacity-75">({c.token})</span>
                </p>
                <p className="mt-1 text-grove-700 dark:text-zinc-400">{c.description}</p>
                <p className="mt-1 text-[11px] opacity-70">
                  {c.isBuiltIn ? 'Built-in character' : 'Custom character'}
                </p>
              </div>
            ))}
          </div>

          <form
            onSubmit={handleAddCharacter}
            className="mt-4 space-y-3 border-t border-grove-200 pt-4 dark:border-zinc-800"
          >
            <h3 className="text-sm font-semibold">Add Custom Character (PromptGuard Checked)</h3>
            {charError && <p className="text-xs text-red-600">{charError}</p>}
            <div className="grid gap-3 md:grid-cols-2">
              <input
                type="text"
                required
                placeholder="Character name (e.g. Pip Pebble)"
                value={charName}
                onChange={(e) => setCharName(e.target.value)}
                className="rounded-lg border border-grove-300 bg-cream-50 px-3 py-2 text-xs dark:border-zinc-700 dark:bg-zinc-800"
              />
              <input
                type="text"
                required
                placeholder="Friendly visual description..."
                value={charDesc}
                onChange={(e) => setCharDesc(e.target.value)}
                className="rounded-lg border border-grove-300 bg-cream-50 px-3 py-2 text-xs dark:border-zinc-700 dark:bg-zinc-800"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg bg-grove-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-grove-800"
            >
              Add to Cast Library
            </button>
          </form>
        </section>
      )}

      {tab !== 'cast-library' && (
        <section className="rounded-2xl border border-grove-200 bg-white p-6 text-sm shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          {!project ? (
            <p className="text-grove-700 dark:text-zinc-400">Select or create a project first.</p>
          ) : tab === 'references' ? (
            <p>References generated: {project.references.length}</p>
          ) : tab === 'keyframes' ? (
            <p>Keyframes generated: {project.keyframes.length}</p>
          ) : tab === 'clips' ? (
            <p>Video clips generated: {project.clips.length}</p>
          ) : (
            <p>Audio / Music / SFX tracks: {project.audioTracks.length}</p>
          )}
        </section>
      )}
    </div>
  );
}
