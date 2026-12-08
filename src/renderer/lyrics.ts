export interface LyricLine {
  time: number;
  text: string;
}

export function parseLRC(raw: string): LyricLine[] {
  const result: LyricLine[] = [];
  const timeTag = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;

  for (const line of raw.split(/\r?\n/)) {
    const tags = [...line.matchAll(timeTag)];
    if (tags.length === 0) continue;
    const text = line.replace(/\[[^\]]*\]/g, '').trim();
    if (!text) continue;

    for (const tag of tags) {
      const minutes = Number(tag[1]);
      const seconds = Number(tag[2].replace(':', '.'));
      result.push({ time: minutes * 60 + seconds, text });
    }
  }

  return result.sort((a, b) => a.time - b.time);
}

export function activeLyricIndex(lines: LyricLine[], time: number): number {
  let index = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].time <= time + 0.15) index = i;
    else break;
  }
  return index;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}
