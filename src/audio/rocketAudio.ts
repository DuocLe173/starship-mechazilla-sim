import type { SimSnapshot } from '../sim/types';

/**
 * Pure Web Audio API procedural rocket synthesizer.
 * Zero external audio assets, zero autoplay errors (lazy-unlocked on user gesture).
 *
 * Voices:
 *  1. Deep Raptor engine roar (low-pass noise 70..260 Hz + 45 Hz sub-bass rumble + supersonic crackle 900..1800 Hz)
 *  2. Atmospheric re-entry & supersonic wind rush (band-pass noise driven by plasma heat & atmospheric speed)
 *  3. Cold-gas RCS vent hiss (high-pass noise at 2200 Hz driven by rcsVentIntensity)
 */
class RocketAudioEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private initialized = false;

  private masterGain: GainNode | null = null;

  // Voice 1: Raptor engine roar + sub-bass + supersonic crackle
  private roarFilter: BiquadFilterNode | null = null;
  private roarGain: GainNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private subGain: GainNode | null = null;
  private crackleFilter: BiquadFilterNode | null = null;
  private crackleModGain: GainNode | null = null;
  private crackleGain: GainNode | null = null;

  // Voice 2: Atmospheric re-entry / supersonic wind rush
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  // Voice 3: Cold-gas RCS vent hiss
  private rcsFilter: BiquadFilterNode | null = null;
  private rcsGain: GainNode | null = null;

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(enabled ? 0.82 : 0, now, 0.06);
    }
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
      }

      if (!this.initialized && this.ctx) {
        this.buildGraph(this.ctx);
        this.initialized = true;
      }

      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }

      if (this.ctx && this.masterGain) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.setTargetAtTime(this.enabled ? 0.82 : 0, now, 0.08);
      }
    } catch {
      // Ignore audio initialization failures in restricted environments
    }
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    // Subtle pink-tilted noise for warmer, less harsh aerospace texture
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.35) * 0.65));
    }
    return buffer;
  }

  private createCrackleBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    // Impulse-rich stochastic noise for authentic supersonic rocket crackle
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      const burst = Math.random() > 0.965 ? (Math.random() * 2 - 1) * 1.45 : 0;
      data[i] = Math.max(-1, Math.min(1, white * 0.45 + burst));
    }
    return buffer;
  }

  private buildGraph(ctx: AudioContext): void {
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 18;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.006;
    compressor.release.value = 0.14;

    const masterGain = ctx.createGain();
    masterGain.gain.value = this.enabled ? 0.82 : 0;
    masterGain.connect(compressor);
    compressor.connect(ctx.destination);
    this.masterGain = masterGain;

    const noiseBuffer = this.createNoiseBuffer(ctx, 4.0);
    const crackleBuffer = this.createCrackleBuffer(ctx, 3.0);

    // ---- 1A. Deep Raptor Roar (low-pass noise 70..260 Hz) ----
    const roarSrc = ctx.createBufferSource();
    roarSrc.buffer = noiseBuffer;
    roarSrc.loop = true;

    const roarFilter = ctx.createBiquadFilter();
    roarFilter.type = 'lowpass';
    roarFilter.frequency.value = 110;
    roarFilter.Q.value = 1.35;

    const roarGain = ctx.createGain();
    roarGain.gain.value = 0;

    roarSrc.connect(roarFilter);
    roarFilter.connect(roarGain);
    roarGain.connect(masterGain);
    roarSrc.start();

    this.roarFilter = roarFilter;
    this.roarGain = roarGain;

    // ---- 1B. Sub-Bass Rumble (45 Hz triangle with subtle LFO flutter) ----
    const subOsc = ctx.createOscillator();
    subOsc.type = 'triangle';
    subOsc.frequency.value = 45;

    const subLfo = ctx.createOscillator();
    subLfo.type = 'sine';
    subLfo.frequency.value = 5.4;

    const subLfoDepth = ctx.createGain();
    subLfoDepth.gain.value = 5.5;
    subLfo.connect(subLfoDepth);
    subLfoDepth.connect(subOsc.frequency);

    const subFilter = ctx.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.frequency.value = 95;

    const subGain = ctx.createGain();
    subGain.gain.value = 0;

    subOsc.connect(subFilter);
    subFilter.connect(subGain);
    subGain.connect(masterGain);
    subOsc.start();
    subLfo.start();

    this.subOsc = subOsc;
    this.subGain = subGain;

    // ---- 1C. Supersonic Rocket Crackle (bandpass 900..1800 Hz + crackle modulation) ----
    const crackleSrc = ctx.createBufferSource();
    crackleSrc.buffer = crackleBuffer;
    crackleSrc.loop = true;

    const crackleFilter = ctx.createBiquadFilter();
    crackleFilter.type = 'bandpass';
    crackleFilter.frequency.value = 1250;
    crackleFilter.Q.value = 1.45;

    const crackleModGain = ctx.createGain();
    crackleModGain.gain.value = 0.72;

    const crackleLfo = ctx.createOscillator();
    crackleLfo.type = 'sawtooth';
    crackleLfo.frequency.value = 23.5;

    const crackleLfoDepth = ctx.createGain();
    crackleLfoDepth.gain.value = 0.28;
    crackleLfo.connect(crackleLfoDepth);
    crackleLfoDepth.connect(crackleModGain.gain);

    const crackleGain = ctx.createGain();
    crackleGain.gain.value = 0;

    crackleSrc.connect(crackleFilter);
    crackleFilter.connect(crackleModGain);
    crackleModGain.connect(crackleGain);
    crackleGain.connect(masterGain);
    crackleSrc.start();
    crackleLfo.start();

    this.crackleFilter = crackleFilter;
    this.crackleModGain = crackleModGain;
    this.crackleGain = crackleGain;

    // ---- 2. Atmospheric Re-entry & Supersonic Wind Rush ----
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuffer;
    windSrc.loop = true;
    windSrc.playbackRate.value = 1.15;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 620;
    windFilter.Q.value = 1.05;

    const windGain = ctx.createGain();
    windGain.gain.value = 0;

    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(masterGain);
    windSrc.start();

    this.windFilter = windFilter;
    this.windGain = windGain;

    // ---- 3. Cold-Gas RCS Vent Hiss (high-pass 2200 Hz) ----
    const rcsSrc = ctx.createBufferSource();
    rcsSrc.buffer = noiseBuffer;
    rcsSrc.loop = true;
    rcsSrc.playbackRate.value = 1.35;

    const rcsFilter = ctx.createBiquadFilter();
    rcsFilter.type = 'highpass';
    rcsFilter.frequency.value = 2200;
    rcsFilter.Q.value = 0.75;

    const rcsGain = ctx.createGain();
    rcsGain.gain.value = 0;

    rcsSrc.connect(rcsFilter);
    rcsFilter.connect(rcsGain);
    rcsGain.connect(masterGain);
    rcsSrc.start();

    this.rcsFilter = rcsFilter;
    this.rcsGain = rcsGain;
  }

  public update(snap: SimSnapshot): void {
    if (!this.ctx || !this.initialized || this.ctx.state !== 'running') {
      return;
    }

    const now = this.ctx.currentTime;
    const boosterThrottle =
      snap.booster.visible && snap.booster.activeEngines > 0
        ? snap.booster.throttle
        : 0;
    const shipThrottle =
      snap.ship.visible && snap.ship.activeEngines > 0 ? snap.ship.throttle : 0;

    const hasActiveEngines = boosterThrottle > 0.01 || shipThrottle > 0.01;
    const hasVent = snap.rcsVentIntensity > 0.01 || snap.waterDelugeIntensity > 0.02;

    const shouldSilence =
      !this.enabled ||
      !snap.isRunning ||
      !snap.hasLaunched ||
      (snap.phase === 'MISSION_COMPLETE' && !hasActiveEngines && !hasVent);

    if (shouldSilence) {
      this.roarGain?.gain.setTargetAtTime(0, now, 0.09);
      this.subGain?.gain.setTargetAtTime(0, now, 0.09);
      this.crackleGain?.gain.setTargetAtTime(0, now, 0.07);
      this.windGain?.gain.setTargetAtTime(0, now, 0.1);
      this.rcsGain?.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    // Weight engine intensity by active Raptor count (33-engine liftoff vs 3-engine catch)
    const boosterWeight =
      snap.booster.activeEngines >= 20
        ? 1.0
        : snap.booster.activeEngines >= 10
          ? 0.76
          : snap.booster.activeEngines > 0
            ? 0.56
            : 0;
    const shipWeight =
      snap.ship.activeEngines >= 4
        ? 0.68
        : snap.ship.activeEngines > 0
          ? 0.48
          : 0;

    const combinedThrust = Math.min(
      1,
      Math.max(boosterThrottle * boosterWeight, shipThrottle * shipWeight),
    );
    const atmo = Math.max(0, Math.min(1, snap.atmosphereFactor));
    // Sound becomes deeper/more muffled in upper atmosphere & space
    const atmoPresence = 0.32 + 0.68 * atmo;

    // 1. Deep Raptor roar + sub-bass + crackle
    const targetRoarGain = combinedThrust * 0.58 * atmoPresence;
    const targetRoarFreq = 70 + combinedThrust * 190 * (0.45 + 0.55 * atmo);
    const targetSubGain = combinedThrust * 0.28 * (0.55 + 0.45 * atmo);
    const targetSubFreq = 40 + combinedThrust * 12;
    const targetCrackleGain =
      combinedThrust * combinedThrust * 0.24 * atmo * (snap.booster.activeEngines >= 10 ? 1.0 : 0.65);
    const targetCrackleFreq = 900 + combinedThrust * 900;

    this.roarGain?.gain.setTargetAtTime(targetRoarGain, now, 0.07);
    this.roarFilter?.frequency.setTargetAtTime(targetRoarFreq, now, 0.08);
    this.subGain?.gain.setTargetAtTime(targetSubGain, now, 0.08);
    this.subOsc?.frequency.setTargetAtTime(targetSubFreq, now, 0.12);
    this.crackleGain?.gain.setTargetAtTime(targetCrackleGain, now, 0.06);
    this.crackleFilter?.frequency.setTargetAtTime(targetCrackleFreq, now, 0.09);
    this.crackleModGain?.gain.setTargetAtTime(0.65 + combinedThrust * 0.25, now, 0.08);

    // 2. Atmospheric re-entry & supersonic wind rush
    const reentryHeat = Math.max(0, Math.min(1, snap.ship.plasmaIntensity));
    const speedFactor = Math.max(0, Math.min(1, snap.displaySpeedKmh / 4200));
    const aeroWind =
      Math.max(
        reentryHeat * 0.95,
        speedFactor * atmo * 0.55,
        snap.phase === 'SHIP_BELLYFLOP_FLIP' ? 0.34 : 0,
      );
    const targetWindGain = aeroWind * 0.26;
    const targetWindFreq = 340 + reentryHeat * 920 + speedFactor * 420 * atmo;

    this.windGain?.gain.setTargetAtTime(targetWindGain, now, 0.11);
    this.windFilter?.frequency.setTargetAtTime(targetWindFreq, now, 0.12);

    // 3. Cold-gas RCS vent hiss (+ subtle water deluge steam hiss on pad)
    const ventLevel = Math.max(
      snap.rcsVentIntensity,
      snap.waterDelugeIntensity * 0.38,
    );
    const targetRcsGain = Math.max(0, Math.min(1, ventLevel)) * 0.17;
    const targetRcsFreq = snap.rcsVentIntensity > 0.05 ? 2200 : 1650;

    this.rcsGain?.gain.setTargetAtTime(targetRcsGain, now, 0.06);
    this.rcsFilter?.frequency.setTargetAtTime(targetRcsFreq, now, 0.08);
  }
}

export const rocketAudio = new RocketAudioEngine();
