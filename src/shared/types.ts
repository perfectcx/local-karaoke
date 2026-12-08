export interface Song {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  originalPath: string;
  accompanimentPath: string | null;
  lrcPath: string | null;
  folder: string;
  fileName: string;
}

export interface QueueItem {
  songId: string;
  addedAt: number;
}

export interface PersistedState {
  libraryFolders: string[];
  queue: QueueItem[];
  pitches: Record<string, number>;
  lastSongId: string | null;
  volume: number;
  sourceMode: 'original' | 'accompaniment';
  lyricOffsets: Record<string, number>;
}

export interface KaraokeAPI {
  selectFolder: () => Promise<string | null>;
  scanLibrary: (folders: string[]) => Promise<Song[]>;
  loadState: () => Promise<PersistedState>;
  saveState: (patch: Partial<PersistedState>) => Promise<PersistedState>;
  readAudio: (filePath: string) => Promise<Uint8Array>;
  readText: (filePath: string) => Promise<string>;
  showInFolder: (filePath: string) => Promise<void>;
}

export const DEFAULT_STATE: PersistedState = {
  libraryFolders: [],
  queue: [],
  pitches: {},
  lastSongId: null,
  volume: 0.8,
  sourceMode: 'original',
  lyricOffsets: {},
};
