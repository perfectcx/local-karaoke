import type { KaraokeAPI } from '../shared/types';

declare global {
  interface Window {
    karaokeAPI: KaraokeAPI;
  }
}

export {};
