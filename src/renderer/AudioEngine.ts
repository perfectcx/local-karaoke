import { SimpleFilter, SoundTouch } from 'soundtouchjs';

const MAX_CACHE_BYTES = 320 * 1024 * 1024;
const CROSSFADE = 0.09;

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * SimpleFilter 按立体声交错格式读取，这里补齐越界读取，避免尾部出现 NaN。
 */
class SafeBufferSource {
  constructor(private readonly buffer: AudioBuffer) {}

  get dualChannel(): boolean {
    return this.buffer.numberOfChannels > 1;
  }

  extract(target: Float32Array, numFrames = 0, position = 0): number {
    const left = this.buffer.getChannelData(0);
    const right = this.dualChannel ? this.buffer.getChannelData(1) : left;
    const available = Math.max(0, Math.min(numFrames, left.length - Math.max(0, position)));
    const start = Math.max(0, position);

    for (let i = 0; i < numFrames; i += 1) {
      target[i * 2] = i < available ? left[start + i] : 0;
      target[i * 2 + 1] = i < available ? right[start + i] : 0;
    }
    return available;
  }
}

async function shiftPitch(
  context: AudioContext,
  input: AudioBuffer,
  semitones: number,
): Promise<AudioBuffer> {
  if (semitones === 0) return input;

  const soundTouch = new SoundTouch();
  soundTouch.pitchSemitones = semitones;
  const filter = new SimpleFilter(new SafeBufferSource(input), soundTouch);

  const maxFrames = Math.ceil(input.length * 1.03) + 8192;
  const interleaved = new Float32Array(maxFrames * 2);
  const block = new Float32Array(8192 * 2);
  let written = 0;
  let blocks = 0;

  while (written < maxFrames) {
    const request = Math.min(8192, maxFrames - written);
    const produced = filter.extract(block, request);
    if (produced <= 0) break;
    interleaved.set(block.subarray(0, produced * 2), written * 2);
    written += produced;
    blocks += 1;
    // 长歌曲处理分批让出主线程，避免界面冻结
    if (blocks % 12 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  // SoundTouch 处理会损失少量尾部帧，补零到原始时长，保证进度与播放结束一致。
  const outputFrames = Math.max(written, input.length, 1);
  const output = context.createBuffer(2, outputFrames, input.sampleRate);
  const left = new Float32Array(outputFrames);
  const right = new Float32Array(outputFrames);
  for (let i = 0; i < written; i += 1) {
    left[i] = interleaved[i * 2];
    right[i] = interleaved[i * 2 + 1];
  }
  output.copyToChannel(left, 0);
  output.copyToChannel(right, 1);
  return output;
}

interface Voice {
  source: AudioBufferSourceNode;
  gain: GainNode;
  token: number;
}

interface LoadOptions {
  play?: boolean;
  position?: number;
}

export class AudioEngine {
  private readonly context: AudioContext;
  private readonly master: GainNode;
  private readonly cache = new Map<string, AudioBuffer>();
  private readonly inflight = new Map<string, Promise<AudioBuffer>>();
  private cacheBytes = 0;
  private voice: Voice | null = null;
  private currentBuffer: AudioBuffer | null = null;
  private currentPath: string | null = null;
  private tickTimer: number | null = null;
  private playToken = 0;
  private loadVersion = 0;
  private startedAt = 0;
  private offset = 0;
  private pitch = 0;
  private playing = false;
  private loading = false;
  private sourceDuration = 0;

  loadedPath: string | null = null;
  onTime: ((time: number, duration: number) => void) | null = null;
  onEnded: (() => void) | null = null;
  onError: ((message: string) => void) | null = null;

  constructor() {
    this.context = new AudioContext();
    this.master = this.context.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(this.context.destination);
  }

  /** 在用户手势中同步调用，解锁 AudioContext。 */
  unlock(): void {
    if (this.context.state !== 'running') void this.context.resume();
  }

  isLoading(): boolean {
    return this.loading;
  }

  /**
   * 先在后台准备好新音频，期间不打断当前播放；就绪后交叉淡入淡出切换。
   * 返回 false 表示这次加载已被更新的请求取代。
   */
  async load(filePath: string, semitones: number, options: LoadOptions = {}): Promise<boolean> {
    const version = ++this.loadVersion;
    this.loading = true;
    try {
      const buffer = await this.prepare(filePath, semitones);
      if (version !== this.loadVersion) return false;

      const shouldPlay = options.play ?? this.playing;
      const position = Math.max(0, Math.min(options.position ?? 0, buffer.duration));
      const previous = this.voice;

      this.currentBuffer = buffer;
      this.currentPath = filePath;
      this.loadedPath = filePath;
      this.sourceDuration = buffer.duration;
      this.pitch = semitones;
      this.offset = position;

      if (shouldPlay) {
        this.unlock();
        if (previous) this.fadeOut(previous, CROSSFADE);
        this.startVoice(buffer, position, previous ? CROSSFADE : 0.02);
        this.playing = true;
      } else {
        if (previous) this.fadeOut(previous, 0.04);
        this.voice = null;
        this.playing = false;
        this.clearTick();
      }

      this.emitTime();
      return true;
    } finally {
      if (version === this.loadVersion) this.loading = false;
    }
  }

  /** 后台预热指定歌曲/音源，不影响当前播放。 */
  prefetch(filePath: string, semitones: number): void {
    const key = this.cacheKey(filePath, semitones);
    if (this.cache.has(key) || this.inflight.has(key)) return;
    window.setTimeout(() => {
      void this.prepare(filePath, semitones).catch(() => undefined);
    }, 220);
  }

  async setPitch(semitones: number): Promise<void> {
    if (!this.currentPath || semitones === this.pitch) return;
    await this.load(this.currentPath, semitones, {
      position: this.getPosition(),
      play: this.playing,
    });
  }

  async play(): Promise<void> {
    if (!this.currentBuffer) throw new Error('请先加载音频');
    if (this.playing) return;
    this.unlock();
    if (this.offset >= this.sourceDuration - 0.05) this.offset = 0;
    this.startVoice(this.currentBuffer, this.offset, 0.03);
    this.playing = true;
  }

  pause(): void {
    if (!this.playing) return;
    this.offset = this.getPosition();
    if (this.voice) this.fadeOut(this.voice, 0.035);
    this.voice = null;
    this.playing = false;
    this.clearTick();
  }

  seek(time: number): void {
    this.offset = Math.max(0, Math.min(time, this.sourceDuration));
    if (this.playing && this.currentBuffer) {
      const previous = this.voice;
      if (previous) this.fadeOut(previous, 0.035);
      this.startVoice(this.currentBuffer, this.offset, previous ? 0.035 : 0.02);
    }
    this.emitTime();
  }

  setVolume(volume: number): void {
    this.master.gain.setTargetAtTime(volume, this.context.currentTime, 0.02);
  }

  getPosition(): number {
    if (!this.playing || !this.voice) return this.offset;
    const elapsed = this.context.currentTime - this.startedAt;
    return Math.max(0, Math.min(this.sourceDuration, this.offset + elapsed));
  }

  getDuration(): number {
    return this.sourceDuration;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  dispose(): void {
    this.loadVersion += 1;
    if (this.voice) this.stopNow(this.voice);
    this.voice = null;
    this.clearTick();
    this.cache.clear();
    this.inflight.clear();
    void this.context.close();
  }

  private cacheKey(filePath: string, semitones: number): string {
    return `${filePath.toLowerCase()}|${semitones}`;
  }

  private async prepare(filePath: string, semitones: number): Promise<AudioBuffer> {
    const rawKey = `raw:${filePath.toLowerCase()}`;
    const key = this.cacheKey(filePath, semitones);

    const cached = this.cache.get(key);
    if (cached) {
      this.touch(key);
      return cached;
    }

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const task = (async () => {
      let raw = this.cache.get(rawKey);
      if (raw) {
        this.touch(rawKey);
      } else {
        const bytes = await window.karaokeAPI.readAudio(filePath);
        raw = await this.context.decodeAudioData(toArrayBuffer(bytes));
        this.put(rawKey, raw);
      }
      const shifted = await shiftPitch(this.context, raw, semitones);
      this.put(key, shifted);
      return shifted;
    })();

    this.inflight.set(key, task);
    try {
      return await task;
    } finally {
      this.inflight.delete(key);
    }
  }

  private put(key: string, buffer: AudioBuffer): void {
    const existing = this.cache.get(key);
    if (existing) {
      this.cacheBytes -= this.sizeOf(existing);
      this.cache.delete(key);
    }
    this.cache.set(key, buffer);
    this.cacheBytes += this.sizeOf(buffer);

    while (this.cacheBytes > MAX_CACHE_BYTES && this.cache.size > 1) {
      const oldest = this.cache.keys().next().value as string | undefined;
      if (!oldest) break;
      this.cacheBytes -= this.sizeOf(this.cache.get(oldest)!);
      this.cache.delete(oldest);
    }
  }

  private touch(key: string): void {
    const buffer = this.cache.get(key);
    if (!buffer) return;
    this.cache.delete(key);
    this.cache.set(key, buffer);
  }

  private sizeOf(buffer: AudioBuffer): number {
    return buffer.length * buffer.numberOfChannels * 4;
  }

  private startVoice(buffer: AudioBuffer, offset: number, fadeIn: number): void {
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    const gain = this.context.createGain();
    gain.gain.value = fadeIn > 0 ? 0 : 1;
    source.connect(gain);
    gain.connect(this.master);

    const token = ++this.playToken;
    const voice: Voice = { source, gain, token };
    source.onended = () => {
      if (this.voice?.token !== token) return;
      this.voice = null;
      this.playing = false;
      this.offset = this.sourceDuration;
      this.clearTick();
      this.emitTime();
      this.onEnded?.();
    };

    const startAt = Math.min(offset, Math.max(0, buffer.duration - 0.01));
    source.start(0, startAt);
    if (fadeIn > 0) {
      gain.gain.linearRampToValueAtTime(1, this.context.currentTime + fadeIn);
    }
    this.voice = voice;
    this.startedAt = this.context.currentTime;
    this.offset = startAt;
    this.startTick();
  }

  private fadeOut(voice: Voice, seconds: number): void {
    const now = this.context.currentTime;
    voice.source.onended = null;
    voice.gain.gain.cancelScheduledValues(now);
    const current = voice.gain.gain.value;
    voice.gain.gain.setValueAtTime(current, now);
    voice.gain.gain.linearRampToValueAtTime(0, now + seconds);
    window.setTimeout(() => this.stopNow(voice), (seconds + 0.06) * 1000);
  }

  private stopNow(voice: Voice): void {
    try {
      voice.source.stop();
    } catch {
      // 已结束
    }
    voice.source.onended = null;
    voice.source.disconnect();
    voice.gain.disconnect();
  }

  private startTick(): void {
    this.clearTick();
    this.tickTimer = window.setInterval(() => this.emitTime(), 120);
    this.emitTime();
  }

  private clearTick(): void {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private emitTime(): void {
    this.onTime?.(this.getPosition(), this.sourceDuration);
  }
}
