import { create } from 'zustand';
import { BUILT_IN_CHARACTERS } from '../config/presets.js';
import type { Character, Project } from '../schemas/project.js';
import {
  MemoryStorageBackend,
  ProjectStore,
  type ProjectEventLogEntry,
  type StorageBackend,
} from '../storage/index.js';

export type ThemeMode = 'light' | 'dark';

export type ScreenId =
  | 'dashboard'
  | 'new-video'
  | 'compose'
  | 'production-run'
  | 'assets'
  | 'preview'
  | 'settings'
  | 'logs';

export interface WorkspaceState {
  activeScreen: ScreenId;
  theme: ThemeMode;
  backend: StorageBackend;
  projectStore: ProjectStore;
  storageKind: StorageBackend['kind'];
  folderReconnectRequired: boolean;
  unsupportedBrowserWarning: string | null;
  projects: Project[];
  activeProjectId: string | null;
  castLibrary: Character[];
  logs: ProjectEventLogEntry[];

  setActiveScreen: (screen: ScreenId) => void;
  toggleTheme: () => void;
  setTheme: (theme: ThemeMode) => void;
  setBackend: (backend: StorageBackend) => void;
  setFolderReconnectRequired: (required: boolean) => void;
  setUnsupportedBrowserWarning: (message: string | null) => void;
  upsertProject: (project: Project) => void;
  setActiveProjectId: (projectId: string | null) => void;
  addCustomCharacter: (character: Omit<Character, 'isBuiltIn'>) => void;
  refreshLogs: (projectId: string) => Promise<void>;
}

const initialBackend = new MemoryStorageBackend();
const initialStore = new ProjectStore(initialBackend);

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  activeScreen: 'dashboard',
  theme: 'light',
  backend: initialBackend,
  projectStore: initialStore,
  storageKind: initialBackend.kind,
  folderReconnectRequired: false,
  unsupportedBrowserWarning: null,
  projects: [],
  activeProjectId: null,
  castLibrary: [...BUILT_IN_CHARACTERS],
  logs: [],

  setActiveScreen: (screen) => set({ activeScreen: screen }),

  toggleTheme: () => set((state) => ({ theme: state.theme === 'light' ? 'dark' : 'light' })),

  setTheme: (theme) => set({ theme }),

  setBackend: (backend) =>
    set({
      backend,
      projectStore: new ProjectStore(backend),
      storageKind: backend.kind,
      folderReconnectRequired: false,
    }),

  setFolderReconnectRequired: (required) => set({ folderReconnectRequired: required }),

  setUnsupportedBrowserWarning: (message) => set({ unsupportedBrowserWarning: message }),

  upsertProject: (project) =>
    set((state) => {
      const exists = state.projects.some((p) => p.id === project.id);
      const projects = exists
        ? state.projects.map((p) => (p.id === project.id ? project : p))
        : [project, ...state.projects];
      return { projects, activeProjectId: project.id };
    }),

  setActiveProjectId: (projectId) => set({ activeProjectId: projectId }),

  addCustomCharacter: (character) =>
    set((state) => ({
      castLibrary: [...state.castLibrary, { ...character, isBuiltIn: false }],
    })),

  refreshLogs: async (projectId) => {
    const { projectStore } = get();
    const entries = await projectStore.readEventLogs(projectId);
    set({ logs: entries });
  },
}));
