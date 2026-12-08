// Mutable audio bus — a render-loop-safe channel between the Web Audio
// analysers (mic input / TTS playback) and the 3D core's useFrame loop.
// Writing here does NOT trigger React re-renderers; the 3D scene polls it.

export interface AudioBus {
  /** Normalized 0..1 loudness of the active audio source. */
  level: number;
  /** 24 normalized frequency bins for waveform visualizations. */
  wave: number[];
  /** Which source currently owns the bus. */
  source: "none" | "mic" | "tts";
}

const WAVE_BINS = 24;

export const audioBus: AudioBus = {
  level: 0,
  wave: new Array<number>(WAVE_BINS).fill(0),
  source: "none",
};

export function resetAudioBus() {
  audioBus.level = 0;
  audioBus.wave.fill(0);
  audioBus.source = "none";
}

export { WAVE_BINS };
