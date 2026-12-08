declare module 'soundtouchjs' {
  export class SoundTouch {
    pitchSemitones: number;
    tempo: number;
    rate: number;
  }

  export class SimpleFilter {
    constructor(sourceSound: unknown, pipe: SoundTouch, callback?: () => void);
    extract(target: Float32Array, numFrames?: number): number;
  }
}
