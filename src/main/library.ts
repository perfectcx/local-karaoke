import fs from 'fs/promises';
import path from 'path';
import { createHash } from 'crypto';
import { loadMusicMetadata } from 'music-metadata';
import type { Song } from '../shared/types';

const ACCOMPANIMENT_SUFFIXES = [
  '(伴奏)',
  '（伴奏）',
  '-伴奏',
  '_伴奏',
  '(伴唱)',
  '（伴唱）',
];

function normalize(p: string): string {
  return path.resolve(p).toLowerCase();
}

function isAccompaniment(base: string): boolean {
  const lower = base.toLowerCase();
  return ACCOMPANIMENT_SUFFIXES.some((suffix) => lower.endsWith(suffix.toLowerCase()));
}

function accompanimentCandidates(base: string): string[] {
  return ACCOMPANIMENT_SUFFIXES.map((suffix) => `${base}${suffix}`);
}

function stripAccompanimentSuffix(base: string): string {
  const lower = base.toLowerCase();
  for (const suffix of ACCOMPANIMENT_SUFFIXES) {
    if (lower.endsWith(suffix.toLowerCase())) return base.slice(0, -suffix.length);
  }
  return base;
}

async function walk(
  dir: string,
  root: string,
  mp3Files: string[],
  lrcFiles: string[],
  roots: Map<string, string>,
  depth = 0,
): Promise<void> {
  if (depth > 12) return;
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, root, mp3Files, lrcFiles, roots, depth + 1);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (ext === '.mp3') {
        mp3Files.push(full);
        roots.set(normalize(full), root);
      } else if (ext === '.lrc') {
        lrcFiles.push(full);
        roots.set(normalize(full), root);
      }
    }
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

function makeId(filePath: string): string {
  return createHash('sha256').update(normalize(filePath)).digest('hex').slice(0, 16);
}

export async function scanLibrary(folders: string[]): Promise<Song[]> {
  const metadata = await loadMusicMetadata();
  const mp3Files: string[] = [];
  const lrcFiles: string[] = [];
  const roots = new Map<string, string>();
  for (const folder of folders) {
    if (folder) await walk(folder, folder, mp3Files, lrcFiles, roots);
  }

  const mp3ByLower = new Map<string, string>();
  const accompanimentByName = new Map<string, string>();
  for (const file of mp3Files) {
    mp3ByLower.set(normalize(file), file);
    const base = path.basename(file, path.extname(file));
    if (isAccompaniment(base)) {
      accompanimentByName.set(stripAccompanimentSuffix(base).toLowerCase(), file);
    }
  }

  const lrcByLower = new Map<string, string>();
  const lrcByName = new Map<string, string>();
  for (const file of lrcFiles) {
    lrcByLower.set(normalize(file), file);
    lrcByName.set(path.basename(file, path.extname(file)).toLowerCase(), file);
  }

  const originals = mp3Files.filter((file) => {
    const base = path.basename(file, path.extname(file));
    return !isAccompaniment(base);
  });

  const songs = await mapWithConcurrency(originals, 8, async (originalPath): Promise<Song | null> => {
    const dir = path.dirname(originalPath);
    const root = roots.get(normalize(originalPath)) ?? dir;
    const ext = path.extname(originalPath);
    const base = path.basename(originalPath, ext);

    let accompanimentPath: string | null = null;
    const candidates = accompanimentCandidates(base);
    // 新布局：曲库根目录下的 music 文件夹
    for (const candidateBase of candidates) {
      const found = mp3ByLower.get(normalize(path.join(root, 'music', `${candidateBase}${ext}`)));
      if (found) {
        accompanimentPath = found;
        break;
      }
    }
    // 兼容旧布局：与原唱同目录
    if (!accompanimentPath) {
      for (const candidateBase of candidates) {
        const found = mp3ByLower.get(normalize(path.join(dir, `${candidateBase}${ext}`)));
        if (found) {
          accompanimentPath = found;
          break;
        }
      }
    }
    // 兼容文件名只在 music 目录中、但后缀样式不同的情况
    if (!accompanimentPath) {
      accompanimentPath = accompanimentByName.get(base.toLowerCase()) ?? null;
    }

    const findLrc = (name: string): string | null => {
      const inLrcDir = lrcByLower.get(normalize(path.join(root, 'lrc', `${name}.lrc`)));
      if (inLrcDir) return inLrcDir;
      const sameDir = lrcByLower.get(normalize(path.join(dir, `${name}.lrc`)));
      if (sameDir) return sameDir;
      return lrcByName.get(name.toLowerCase()) ?? null;
    };

    let lrcPath = findLrc(base);
    if (!lrcPath && accompanimentPath) {
      const accBase = path.basename(accompanimentPath, path.extname(accompanimentPath));
      lrcPath = findLrc(stripAccompanimentSuffix(accBase));
    }

    let title = base;
    let artist = '未知歌手';
    let album = '';
    let duration = 0;
    try {
      const info = await metadata.parseFile(originalPath, {
        duration: true,
        skipCovers: true,
      });
      title = info.common.title?.trim() || base;
      artist = info.common.artist?.trim() || '未知歌手';
      album = info.common.album?.trim() || '';
      duration = info.format.duration ?? 0;
    } catch {
      // 元数据损坏时退回文件名
    }

    return {
      id: makeId(originalPath),
      title,
      artist,
      album,
      duration,
      originalPath,
      accompanimentPath,
      lrcPath,
      folder: dir,
      fileName: path.basename(originalPath),
    };
  });

  return songs
    .filter((song): song is Song => song !== null)
    .sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
}
