import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PersistedState, Song } from '../shared/types';
import { AudioEngine } from './AudioEngine';
import { activeLyricIndex, formatTime, parseLRC, type LyricLine } from './lyrics';

function filePathFor(song: Song, mode: PersistedState['sourceMode']): string {
  return mode === 'accompaniment' && song.accompanimentPath
    ? song.accompanimentPath
    : song.originalPath;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export default function App() {
  const [persisted, setPersisted] = useState<PersistedState | null>(null);
  const [songs, setSongs] = useState<Song[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [search, setSearch] = useState('');
  const [lyrics, setLyrics] = useState<LyricLine[]>([]);
  const [scanning, setScanning] = useState(false);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [notice, setNotice] = useState('');
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  const engineRef = useRef<AudioEngine | null>(null);
  const noticeTimer = useRef<number | null>(null);
  const initialized = useRef(false);
  const persistedRef = useRef<PersistedState | null>(null);
  const songsRef = useRef<Song[]>([]);
  const selectedRef = useRef<string | null>(null);
  const lyricRefs = useRef<Array<HTMLDivElement | null>>([]);

  const showNotice = useCallback((text: string) => {
    setNotice(text);
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(''), 2600);
  }, []);

  const updatePersisted = useCallback((patch: Partial<PersistedState>) => {
    setPersisted((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  useEffect(() => {
    persistedRef.current = persisted;
  }, [persisted]);
  useEffect(() => {
    songsRef.current = songs;
  }, [songs]);
  useEffect(() => {
    selectedRef.current = selectedId;
  }, [selectedId]);

  const refreshLibrary = useCallback(
    async (folders: string[]) => {
      if (folders.length === 0) {
        setSongs([]);
        return;
      }
      setScanning(true);
      try {
        const list = await window.karaokeAPI.scanLibrary(folders);
        setSongs(list);
      } catch (error) {
        showNotice(`扫描曲库失败：${error instanceof Error ? error.message : String(error)}`);
      } finally {
        setScanning(false);
      }
    },
    [showNotice],
  );

  // 初始化：读取本地设置 → 扫描曲库
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const state = await window.karaokeAPI.loadState();
      if (cancelled) return;
      setPersisted(state);
      setSelectedId(state.lastSongId ?? null);
      await refreshLibrary(state.libraryFolders);
      if (!cancelled) initialized.current = true;
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshLibrary]);

  // 状态变更写回本地
  useEffect(() => {
    if (!initialized.current || !persisted) return;
    void window.karaokeAPI.saveState(persisted);
  }, [persisted]);

  // 首次扫描完成后装载曲目（不自动播放）
  useEffect(() => {
    if (!initialized.current || songs.length === 0) return;
    const target = songs.find((song) => song.id === selectedId) ?? songs[0];
    if (!target || engineRef.current?.loadedPath || engineRef.current?.isLoading()) return;
    setSelectedId(target.id);
    const engine = engineRef.current;
    if (!engine) return;
    setLoadingAudio(true);
    void engine
      .load(
        filePathFor(target, persistedRef.current?.sourceMode ?? 'original'),
        persistedRef.current?.pitches[target.id] ?? 0,
      )
      .then(() => {
        setDuration(engine.getDuration());
        setCurrentTime(0);
      })
      .catch((error) => showNotice(`音频加载失败：${String(error)}`))
      .finally(() => setLoadingAudio(false));
  }, [songs, selectedId, showNotice]);

  // 音频引擎事件
  useEffect(() => {
    let engine: AudioEngine;
    try {
      engine = new AudioEngine();
    } catch {
      showNotice('无法初始化音频设备，请检查系统声音设置');
      return;
    }
    engineRef.current = engine;
    engine.onTime = (time, total) => {
      setCurrentTime(time);
      setDuration(total);
    };
    engine.onEnded = () => {
      setIsPlaying(false);
      const state = persistedRef.current;
      const list = songsRef.current;
      const current = selectedRef.current;
      if (state?.queue.length) {
        const nextId = state.queue[0].songId;
        updatePersisted({ queue: state.queue.slice(1) });
        const nextSong = list.find((song) => song.id === nextId);
        if (nextSong) void playSong(nextSong, true);
        return;
      }
      const index = list.findIndex((song) => song.id === current);
      const nextSong = list[index + 1];
      if (nextSong) void playSong(nextSong, true);
    };
    engine.onError = (message) => showNotice(message);
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentSong = useMemo(
    () => songs.find((song) => song.id === selectedId) ?? null,
    [songs, selectedId],
  );
  const sourceMode = persisted?.sourceMode ?? 'original';
  const pitch = currentSong ? (persisted?.pitches[currentSong.id] ?? 0) : 0;
  const volume = persisted?.volume ?? 0.8;
  const lyricOffset = currentSong ? (persisted?.lyricOffsets[currentSong.id] ?? 0) : 0;
  const queue = persisted?.queue ?? [];

  // 提前预热当前歌的另一个音源、下一首歌和队首歌曲，切换时无需再读盘解码
  const warmAround = useCallback((song: Song) => {
    const engine = engineRef.current;
    if (!engine) return;
    const state = persistedRef.current;
    const mode = state?.sourceMode ?? 'original';
    const songPitch = state?.pitches[song.id] ?? 0;
    if (song.accompanimentPath) {
      engine.prefetch(filePathFor(song, 'accompaniment'), songPitch);
      engine.prefetch(song.originalPath, songPitch);
    }

    const candidates: Song[] = [];
    const queuedSong = songsRef.current.find((item) => item.id === state?.queue[0]?.songId);
    if (queuedSong) candidates.push(queuedSong);
    const index = songsRef.current.findIndex((item) => item.id === song.id);
    const nextSong = songsRef.current[index + 1];
    if (nextSong) candidates.push(nextSong);
    for (const candidate of candidates) {
      engine.prefetch(
        filePathFor(candidate, mode),
        state?.pitches[candidate.id] ?? 0,
      );
    }
  }, []);

  const playSong = useCallback(
    async (song: Song, autoplay: boolean) => {
      const engine = engineRef.current;
      if (!engine) return;
      engine.unlock();
      setSelectedId(song.id);
      setFocusedId(song.id);
      updatePersisted({ lastSongId: song.id });
      setLoadingAudio(true);
      try {
        const loaded = await engine.load(
          filePathFor(song, persistedRef.current?.sourceMode ?? 'original'),
          persistedRef.current?.pitches[song.id] ?? 0,
          { play: autoplay, position: 0 },
        );
        if (!loaded) return; // 已有更新的加载请求在处理
        setDuration(engine.getDuration());
        setCurrentTime(0);
        setIsPlaying(autoplay);
        warmAround(song);
      } catch (error) {
        showNotice(`音频加载失败：${error instanceof Error ? error.message : String(error)}`);
      } finally {
        setLoadingAudio(false);
      }
    },
    [showNotice, updatePersisted, warmAround],
  );

  const togglePlay = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine || !currentSong || loadingAudio) return;
    engine.unlock();
    if (engine.isPlaying()) {
      engine.pause();
      setIsPlaying(false);
      return;
    }
    try {
      await engine.play();
      setIsPlaying(true);
    } catch (error) {
      showNotice(`播放失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }, [currentSong, loadingAudio, showNotice]);

  const switchSource = useCallback(
    async (mode: PersistedState['sourceMode']) => {
      if (mode === sourceMode) return;
      if (!currentSong) return;
      if (mode === 'accompaniment' && !currentSong.accompanimentPath) {
        showNotice('这首歌没有找到配套伴奏文件');
        return;
      }
      const engine = engineRef.current;
      if (!engine) return;
      engine.unlock();
      const position = engine.getPosition();
      const wasPlaying = engine.isPlaying();
      updatePersisted({ sourceMode: mode });
      setLoadingAudio(true);
      try {
        const loaded = await engine.load(filePathFor(currentSong, mode), pitch, {
          play: wasPlaying,
          position,
        });
        if (!loaded) return;
        setCurrentTime(engine.getPosition());
        warmAround(currentSong);
      } catch (error) {
        showNotice(`切换失败：${error instanceof Error ? error.message : String(error)}`);
      } finally {
        setLoadingAudio(false);
      }
    },
    [currentSong, pitch, showNotice, sourceMode, updatePersisted, warmAround],
  );

  const changePitch = useCallback(
    async (next: number) => {
      if (!currentSong) return;
      const value = clamp(next, -12, 12);
      const pitches = { ...(persistedRef.current?.pitches ?? {}), [currentSong.id]: value };
      updatePersisted({ pitches });
      const engine = engineRef.current;
      if (!engine || !engine.loadedPath) return;
      setLoadingAudio(true);
      try {
        await engine.setPitch(value);
      } catch (error) {
        showNotice(`变调失败：${error instanceof Error ? error.message : String(error)}`);
      } finally {
        setLoadingAudio(false);
      }
    },
    [currentSong, showNotice, updatePersisted],
  );

  const setLyricOffset = useCallback(
    (value: number) => {
      if (!currentSong) return;
      updatePersisted({
        lyricOffsets: {
          ...(persistedRef.current?.lyricOffsets ?? {}),
          [currentSong.id]: value,
        },
      });
    },
    [currentSong, updatePersisted],
  );

  const addFolder = useCallback(async () => {
    const folder = await window.karaokeAPI.selectFolder();
    if (!folder) return;
    const folders = [...new Set([...(persistedRef.current?.libraryFolders ?? []), folder])];
    updatePersisted({ libraryFolders: folders });
    await refreshLibrary(folders);
  }, [refreshLibrary, updatePersisted]);

  const removeFolder = useCallback(
    async (folder: string) => {
      const folders = (persistedRef.current?.libraryFolders ?? []).filter((f) => f !== folder);
      updatePersisted({ libraryFolders: folders });
      await refreshLibrary(folders);
    },
    [refreshLibrary, updatePersisted],
  );

  const addToQueue = useCallback(
    (song: Song) => {
      if (queue.some((item) => item.songId === song.id)) {
        showNotice('这首歌已经在待唱列表里了');
        return;
      }
      updatePersisted({
        queue: [...queue, { songId: song.id, addedAt: Date.now() }],
      });
      showNotice(`已点：${song.title}`);
    },
    [queue, showNotice, updatePersisted],
  );

  const removeFromQueue = useCallback(
    (index: number) => {
      updatePersisted({ queue: queue.filter((_, i) => i !== index) });
    },
    [queue, updatePersisted],
  );

  const pinToTop = useCallback(
    (index: number) => {
      if (index === 0) return;
      const next = [...queue];
      const [item] = next.splice(index, 1);
      next.unshift(item);
      updatePersisted({ queue: next });
    },
    [queue, updatePersisted],
  );

  const dropOnQueue = useCallback(
    (targetIndex: number) => {
      if (dragIndex === null || dragIndex === targetIndex) {
        setDragIndex(null);
        setDropIndex(null);
        return;
      }
      const next = [...queue];
      const [moved] = next.splice(dragIndex, 1);
      next.splice(targetIndex, 0, moved);
      updatePersisted({ queue: next });
      setDragIndex(null);
      setDropIndex(null);
    },
    [dragIndex, queue, updatePersisted],
  );

  const playNextFromQueue = useCallback(() => {
    if (!queue.length) {
      showNotice('待唱列表是空的');
      return;
    }
    const nextId = queue[0].songId;
    const nextSong = songs.find((song) => song.id === nextId);
    if (!nextSong) {
      showNotice('队列中的歌曲已不在曲库中');
      return;
    }
    updatePersisted({ queue: queue.slice(1) });
    void playSong(nextSong, true);
  }, [playSong, queue, showNotice, songs, updatePersisted]);

  // 歌词
  useEffect(() => {
    let cancelled = false;
    if (!currentSong?.lrcPath) {
      setLyrics([]);
      return;
    }
    void window.karaokeAPI
      .readText(currentSong.lrcPath)
      .then((raw) => {
        if (!cancelled) setLyrics(parseLRC(raw));
      })
      .catch(() => {
        if (!cancelled) setLyrics([]);
      });
    return () => {
      cancelled = true;
    };
  }, [currentSong?.lrcPath]);

  const lyricIndex = activeLyricIndex(lyrics, currentTime + lyricOffset);
  useEffect(() => {
    lyricRefs.current[lyricIndex]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [lyricIndex]);

  // 音量和进度
  useEffect(() => {
    engineRef.current?.setVolume(volume);
  }, [volume]);

  useEffect(() => {
    if (!initialized.current) return;
    const handler = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return;
      event.preventDefault();
      void togglePlay();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [togglePlay]);

  const filteredSongs = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return songs;
    return songs.filter(
      (song) =>
        song.title.toLowerCase().includes(keyword) ||
        song.artist.toLowerCase().includes(keyword) ||
        song.fileName.toLowerCase().includes(keyword),
    );
  }, [search, songs]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">♪</span>
          <div className="brand-title">本地 K 歌</div>
        </div>
        <div className={`now-playing-bar ${loadingAudio ? 'busy' : ''}`}>
          {currentSong ? (
            <>
              <div className="np-song">
                <span className="np-title" title={currentSong.title}>
                  {currentSong.title}
                </span>
                <span className="np-artist">
                  {currentSong.artist}
                  {currentSong.album ? ` · ${currentSong.album}` : ''}
                </span>
              </div>
              <div className="np-transport">
                <button
                  className="np-btn"
                  onClick={() => {
                    const index = songs.findIndex((song) => song.id === selectedId);
                    const previous = songs[index - 1];
                    if (previous) void playSong(previous, isPlaying);
                  }}
                  title="上一首"
                >
                  ⏮
                </button>
                <button
                  className={`np-play ${isPlaying ? 'playing' : ''}`}
                  onClick={() => void togglePlay()}
                  title={isPlaying ? '暂停（空格）' : '播放（空格）'}
                >
                  {isPlaying ? '❚❚' : '▶'}
                </button>
                <button className="np-btn" onClick={playNextFromQueue} title="下一首（待唱队列）">
                  ⏭
                </button>
              </div>
              <div className="np-progress">
                <span className="time">{formatTime(currentTime)}</span>
                <input
                  className="slider progress"
                  type="range"
                  min={0}
                  max={Math.max(duration, 0.1)}
                  step={0.1}
                  value={Math.min(currentTime, duration || 0)}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    engineRef.current?.seek(value);
                    setCurrentTime(value);
                  }}
                  aria-label="播放进度"
                />
                <span className="time">{formatTime(duration)}</span>
              </div>
              <div className="segment" role="group" aria-label="原音伴奏切换">
                <button
                  className={sourceMode === 'original' ? 'selected' : ''}
                  onClick={() => void switchSource('original')}
                >
                  原音
                </button>
                <button
                  className={sourceMode === 'accompaniment' ? 'selected' : ''}
                  onClick={() => void switchSource('accompaniment')}
                  disabled={!currentSong.accompanimentPath}
                  title={currentSong.accompanimentPath ? '切换到伴奏' : '未找到伴奏文件'}
                >
                  伴奏
                </button>
              </div>
              <div className="pitch-control">
                <span className="control-label">变调</span>
                <button onClick={() => void changePitch(pitch - 1)} title="降一个半音">
                  −
                </button>
                <span className={`pitch-value ${pitch !== 0 ? 'changed' : ''}`}>
                  {pitch > 0 ? `+${pitch}` : pitch}
                </span>
                <button onClick={() => void changePitch(pitch + 1)} title="升一个半音">
                  +
                </button>
                <button
                  className="pitch-reset"
                  onClick={() => void changePitch(0)}
                  disabled={pitch === 0}
                  title="恢复原调"
                >
                  还原
                </button>
              </div>
              <div className="volume-box">
                <input
                  className="slider volume"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={volume}
                  onChange={(event) => updatePersisted({ volume: Number(event.target.value) })}
                  aria-label="音量"
                />
                <span className="volume-value">{Math.round(volume * 100)}</span>
              </div>
              <button className="np-add" onClick={() => addToQueue(currentSong)} title="加入待唱列表">
                +
              </button>
            </>
          ) : (
            <span className="np-placeholder">双击左侧歌曲开始演唱</span>
          )}
          {loadingAudio && <span className="np-loading">音频处理中…</span>}
        </div>
      </header>

      <main className="layout">
        <section className="panel library-panel">
          <div className="panel-head library-head">
            <h2>
              曲库 <span className="muted">{filteredSongs.length} 首</span>
            </h2>
            <div className="library-actions">
              <button className="ghost-btn" onClick={() => void addFolder()}>
                + 添加
              </button>
              <button
                className="ghost-btn"
                onClick={() => void refreshLibrary(persisted?.libraryFolders ?? [])}
                disabled={scanning}
              >
                {scanning ? '扫描中…' : '刷新'}
              </button>
            </div>
          </div>
          <div className="folder-bar">
            {(persisted?.libraryFolders ?? []).map((folder) => (
              <span className="folder-chip" key={folder} title={folder}>
                <span>{folder.split(/[\\/]/).pop() || folder}</span>
                <button
                  className="chip-close"
                  onClick={() => void removeFolder(folder)}
                  title="移除曲库文件夹"
                >
                  ×
                </button>
              </span>
            ))}
            {(persisted?.libraryFolders ?? []).length === 0 && (
              <span className="folder-empty">未添加文件夹</span>
            )}
          </div>
          <div className="search-box">
            <span className="search-icon">⌕</span>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索歌名或歌手"
              aria-label="搜索歌曲"
            />
            {search && (
              <button className="clear-search" onClick={() => setSearch('')} title="清除搜索">
                ×
              </button>
            )}
          </div>
          <div className="song-list">
            {filteredSongs.length === 0 && (
              <div className="empty-state">
                <div className="empty-icon">♫</div>
                <p>{songs.length ? '没有匹配的歌曲' : '还没有歌曲'}</p>
                <small>{songs.length ? '换个关键词试试' : '点击曲库右上角「+ 添加」选择本地文件夹'}</small>
              </div>
            )}
            {filteredSongs.map((song) => (
              <div
                key={song.id}
                className={`song-row ${song.id === selectedId ? 'active' : ''} ${
                  song.id === focusedId ? 'focused' : ''
                }`}
                onClick={() => setFocusedId(song.id)}
                onDoubleClick={() => void playSong(song, true)}
                title="单击选中，双击或点 ▶ 播放"
              >
                <div className="song-main">
                  <span className="song-index">{song.id === selectedId && isPlaying ? '▶' : '♪'}</span>
                  <span className="song-info">
                    <span className="song-title">{song.title}</span>
                    <span className="song-artist">{song.artist}</span>
                  </span>
                </div>
                <div className="song-tags">
                  {song.accompanimentPath ? (
                    <span className="tag tag-ok" title="有伴奏">
                      伴
                    </span>
                  ) : (
                    <span className="tag tag-off" title="未找到伴奏文件">
                      无伴
                    </span>
                  )}
                  {song.lrcPath && (
                    <span className="tag tag-lyric" title="有 LRC 歌词">
                      词
                    </span>
                  )}
                </div>
                <div className="song-actions">
                  <button
                    className="row-play"
                    onClick={(event) => {
                      event.stopPropagation();
                      void playSong(song, true);
                    }}
                    title="播放这首歌"
                  >
                    ▶
                  </button>
                  <button
                    className="row-add"
                    onClick={(event) => {
                      event.stopPropagation();
                      addToQueue(song);
                    }}
                    title="加入待唱列表"
                  >
                    +
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="center-column">
          <div className="panel lyrics-panel">
            <div className="panel-head lyrics-head">
              <h2>歌词</h2>
              <span className="muted">{lyrics.length ? `${lyrics.length} 行` : '暂无歌词'}</span>
            </div>
            <div className="lyrics-toolbar">
              <span className="toolbar-label">进度</span>
              <div className="offset-buttons">
                {[-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5].map((value) => (
                  <button
                    key={value}
                    className={lyricOffset === value ? 'on' : ''}
                    onClick={() => setLyricOffset(value)}
                    title={`歌词时间 ${value > 0 ? '+' : ''}${value} 秒`}
                  >
                    {value > 0 ? `+${value}` : value}
                  </button>
                ))}
              </div>
              <span className="offset-hint">秒</span>
            </div>
            <div className="lyrics-scroll">
              {lyrics.length === 0 ? (
                <div className="empty-state small">
                  <p>没有找到同名 .lrc 歌词文件</p>
                  <small>把歌词放到曲库根目录的 lrc 文件夹即可自动读取</small>
                </div>
              ) : (
                lyrics.map((line, index) => (
                  <div
                    key={`${line.time}-${index}`}
                    ref={(element) => {
                      lyricRefs.current[index] = element;
                    }}
                    className={`lyric-line ${index === lyricIndex ? 'active' : ''} ${
                      index < lyricIndex ? 'past' : ''
                    }`}
                  >
                    {line.text}
                  </div>
                ))
              )}
            </div>
          </div>
        </section>

        <section className="panel queue-panel">
          <div className="panel-head">
            <h2>待唱列表</h2>
            <span className="queue-count">{queue.length}</span>
          </div>
          <div className="queue-list">
            {queue.length === 0 && (
              <div className="empty-state">
                <div className="empty-icon">☰</div>
                <p>还没有点歌</p>
                <small>点击曲库歌曲右侧的 + 加入</small>
              </div>
            )}
            {queue.map((item, index) => {
              const song = songs.find((candidate) => candidate.id === item.songId);
              if (!song) return null;
              return (
                <div
                  key={`${item.songId}-${item.addedAt}`}
                  className={`queue-row ${dragIndex === index ? 'dragging' : ''} ${
                    dropIndex === index ? 'drop-target' : ''
                  } ${song.id === selectedId ? 'current' : ''}`}
                  draggable
                  onDragStart={() => setDragIndex(index)}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDropIndex(index);
                  }}
                  onDragLeave={() => setDropIndex((current) => (current === index ? null : current))}
                  onDrop={(event) => {
                    event.preventDefault();
                    dropOnQueue(index);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setDropIndex(null);
                  }}
                >
                  <span className="drag-handle" title="拖拽排序">
                    ⠿
                  </span>
                  <span className="queue-number">{index + 1}</span>
                  <button className="queue-song" onClick={() => void playSong(song, true)}>
                    <span className="queue-title">{song.title}</span>
                    <span className="queue-artist">{song.artist}</span>
                  </button>
                  <div className="queue-actions">
                    <button onClick={() => pinToTop(index)} disabled={index === 0} title="置顶">
                      ▲
                    </button>
                    <button onClick={() => removeFromQueue(index)} title="删除">
                      ×
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="queue-footer">
            <button className="primary-btn" onClick={playNextFromQueue} disabled={queue.length === 0}>
              唱下一首
            </button>
            <button
              className="ghost-btn"
              onClick={() => updatePersisted({ queue: [] })}
              disabled={queue.length === 0}
            >
              清空
            </button>
          </div>
        </section>
      </main>

      {notice && <div className="toast">{notice}</div>}
    </div>
  );
}
