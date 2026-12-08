import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import { DEFAULT_STATE, type PersistedState } from '../shared/types';

const stateFile = path.join(app.getPath('userData'), 'karaoke-state.json');

function load(): PersistedState {
  try {
    const raw = fs.readFileSync(stateFile, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    return { ...DEFAULT_STATE, ...parsed };
  } catch {
    return { ...DEFAULT_STATE, queue: [], pitches: {} };
  }
}

let state = load();

export function getState(): PersistedState {
  return state;
}

export function patchState(patch: Partial<PersistedState>): PersistedState {
  state = { ...state, ...patch };
  try {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    const tmp = `${stateFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, stateFile);
  } catch (error) {
    console.error('保存状态失败:', error);
  }
  return state;
}
