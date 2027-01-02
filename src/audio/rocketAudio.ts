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
  private noiseBuffer: AudioBuffer | null = null;
  private lastBoomAtMs = 0;

  // Voice 1: Raptor engine roar + sub-bass + supersonic crackle (routed through physical speed-of-sound delay)
  private engineDelay: DelayNode | null = null;
  private engineDistanceGain: GainNode | null = null;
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

  // Voice 4: Storm weather heavy rain bed & distant thunder rumble
  private rainFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private stormActive = false;
  private nextThunderAtMs = 0;
  private lastThunderAtMs = 0;

  public setStormWeather(active: boolean): void {
    this.stormActive = active;
    if (!active && this.ctx && this.rainGain) {
      this.rainGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.22);
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(enabled ? 1.35 : 0, now, 0.06);
    }
  }

  private ensureUiReady(): { ctx: AudioContext; master: GainNode } | null {
    if (!this.enabled) return null;
    if (!this.ctx || !this.initialized) {
      this.unlock();
    }
    if (!this.ctx || !this.masterGain) return null;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return { ctx: this.ctx, master: this.masterGain };
  }

  /**
   * Crisp subtle mechanical switch click (short filtered impulse + 1800 Hz tick, 28ms).
   */
  public playUiClick(): void {
    const ready = this.ensureUiReady();
    if (!ready) return;
    const { ctx, master } = ready;
    const t0 = ctx.currentTime + 0.002;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1800, t0);
    osc.frequency.exponentialRampToValueAtTime(1150, t0 + 0.028);

    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(0.0001, t0);
    oscGain.gain.linearRampToValueAtTime(0.14, t0 + 0.003);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.028);

    osc.connect(oscGain);
    oscGain.connect(master);
    osc.onended = () => {
      osc.disconnect();
      oscGain.disconnect();
    };
    osc.start(t0);
    osc.stop(t0 + 0.03);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400, t0);
      bp.Q.value = 2.0;

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, t0);
      nGain.gain.linearRampToValueAtTime(0.18, t0 + 0.002);
      nGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.022);

      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(master);
      src.onended = () => {
        src.disconnect();
        bp.disconnect();
        nGain.disconnect();
      };
      src.start(t0, Math.random() * 1.5, 0.026);
    }
  }

  /**
   * Clean dual-tone avionics confirmation beep (880 Hz -> 1320 Hz, 65ms).
   */
  public playUiConfirm(): void {
    const ready = this.ensureUiReady();
    if (!ready) return;
    const { ctx, master } = ready;
    const t0 = ctx.currentTime + 0.002;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, t0);
    osc.frequency.setValueAtTime(1320, t0 + 0.032);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(0.14, t0 + 0.005);
    gain.gain.setValueAtTime(0.13, t0 + 0.048);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.065);

    osc.connect(gain);
    gain.connect(master);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
    osc.start(t0);
    osc.stop(t0 + 0.068);
  }

  /**
   * Soft silky bandpass air-whoosh (240 Hz -> 780 Hz, 140ms) for drawers & inspector.
   */
  public playUiWhoosh(): void {
    const ready = this.ensureUiReady();
    if (!ready || !this.noiseBuffer) return;
    const { ctx, master } = ready;
    const t0 = ctx.currentTime + 0.002;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(240, t0);
    bp.frequency.exponentialRampToValueAtTime(780, t0 + 0.14);
    bp.Q.value = 1.6;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(0.12, t0 + 0.045);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(master);
    src.onended = () => {
      src.disconnect();
      bp.disconnect();
      gain.disconnect();
    };
    src.start(t0, Math.random() * 1.5, 0.15);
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
        this.masterGain.gain.setTargetAtTime(this.enabled ? 1.35 : 0, now, 0.08);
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
    compressor.threshold.value = -6;
    compressor.knee.value = 12;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.14;

    const masterGain = ctx.createGain();
    masterGain.gain.value = this.enabled ? 1.35 : 0;
    masterGain.connect(compressor);
    compressor.connect(ctx.destination);
    this.masterGain = masterGain;

    const noiseBuffer = this.createNoiseBuffer(ctx, 4.0);
    const crackleBuffer = this.createCrackleBuffer(ctx, 3.0);
    this.noiseBuffer = noiseBuffer;

    // Physical speed-of-sound propagation delay + distance attenuation bus for Raptor engines
    const engineDelay = ctx.createDelay(5.0);
    engineDelay.delayTime.value = 0.35;

    const engineDistanceGain = ctx.createGain();
    engineDistanceGain.gain.value = 1.0;

    engineDelay.connect(engineDistanceGain);
    engineDistanceGain.connect(masterGain);

    this.engineDelay = engineDelay;
    this.engineDistanceGain = engineDistanceGain;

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
    roarGain.connect(engineDelay);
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
    subGain.connect(engineDelay);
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
    crackleGain.connect(engineDelay);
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

    // ---- 4. Storm Weather Steady Heavy Rain Bed (bandpass 900..2800 Hz) ----
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = noiseBuffer;
    rainSrc.loop = true;
    rainSrc.playbackRate.value = 1.25;

    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'bandpass';
    rainFilter.frequency.value = 1650;
    rainFilter.Q.value = 0.72;

    const rainGain = ctx.createGain();
    rainGain.gain.value = 0;

    rainSrc.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(masterGain);
    rainSrc.start();

    this.rainFilter = rainFilter;
    this.rainGain = rainGain;
  }

  public triggerThunderRumble(intensity = 1.0, delaySec = 0.75): void {
    if (
      !this.ctx ||
      !this.initialized ||
      !this.enabled ||
      !this.masterGain ||
      !this.noiseBuffer ||
      this.ctx.state !== 'running'
    ) {
      return;
    }

    const nowMs = performance.now();
    if (nowMs - this.lastThunderAtMs < 3800) {
      return;
    }
    this.lastThunderAtMs = nowMs;

    const ctx = this.ctx;
    const master = this.masterGain;
    const amp = Math.max(0.25, Math.min(1.25, intensity));
    const t0 = ctx.currentTime + Math.max(0.05, delaySec);
    const dur = 2.6 + Math.random() * 1.1;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(135, t0);
    lp.frequency.exponentialRampToValueAtTime(68, t0 + dur);
    lp.Q.value = 1.35;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(0.44 * amp, t0 + 0.28);
    gain.gain.linearRampToValueAtTime(0.28 * amp, t0 + 1.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    src.connect(lp);
    lp.connect(gain);
    gain.connect(master);
    src.start(t0, Math.random() * 1.5, dur + 0.1);
  }

  public triggerDoubleSonicBoom(intensity = 1.0): void {
    if (
      !this.ctx ||
      !this.initialized ||
      !this.enabled ||
      !this.masterGain ||
      this.ctx.state !== 'running'
    ) {
      return;
    }

    const nowMs = performance.now();
    if (nowMs - this.lastBoomAtMs < 2800) {
      return;
    }
    this.lastBoomAtMs = nowMs;

    const ctx = this.ctx;
    const master = this.masterGain;
    const amp = Math.max(0.25, Math.min(1.4, intensity));
    const baseTime = ctx.currentTime + 0.01;

    // 2 crisp N-wave impulses separated by 115ms (bow shock + tail shock)
    const offsets = [0, 0.115];
    for (let i = 0; i < offsets.length; i++) {
      const t0 = baseTime + offsets[i];
      const pulseScale = i === 0 ? amp : amp * 0.84;

      // Sub-bass N-wave pressure thump
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(92, t0);
      osc.frequency.exponentialRampToValueAtTime(24, t0 + 0.19);

      const oscGain = ctx.createGain();
      oscGain.gain.setValueAtTime(0.0001, t0);
      oscGain.gain.linearRampToValueAtTime(1.05 * pulseScale, t0 + 0.005);
      oscGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.25);

      osc.connect(oscGain);
      oscGain.connect(master);
      osc.start(t0);
      osc.stop(t0 + 0.26);

      // Crisp shock-wave crack transient
      if (this.noiseBuffer) {
        const crackSrc = ctx.createBufferSource();
        crackSrc.buffer = this.noiseBuffer;

        const crackFilter = ctx.createBiquadFilter();
        crackFilter.type = 'bandpass';
        crackFilter.frequency.setValueAtTime(920, t0);
        crackFilter.frequency.exponentialRampToValueAtTime(190, t0 + 0.16);
        crackFilter.Q.value = 0.85;

        const crackGain = ctx.createGain();
        crackGain.gain.setValueAtTime(0.0001, t0);
        crackGain.gain.linearRampToValueAtTime(0.88 * pulseScale, t0 + 0.004);
        crackGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.19);

        crackSrc.connect(crackFilter);
        crackFilter.connect(crackGain);
        crackGain.connect(master);
        crackSrc.start(t0, Math.random() * 1.5, 0.22);
      }
    }
  }

  public triggerExplosionSound(): void {
    if (
      !this.ctx ||
      !this.initialized ||
      !this.enabled ||
      !this.masterGain ||
      this.ctx.state !== 'running'
    ) {
      return;
    }

    const ctx = this.ctx;
    const master = this.masterGain;
    const t0 = ctx.currentTime + 0.01;

    // Deep sub-bass detonation boom: 65 Hz -> 18 Hz
    const boomOsc = ctx.createOscillator();
    boomOsc.type = 'sine';
    boomOsc.frequency.setValueAtTime(65, t0);
    boomOsc.frequency.exponentialRampToValueAtTime(18, t0 + 1.85);

    const boomGain = ctx.createGain();
    boomGain.gain.setValueAtTime(0.0001, t0);
    boomGain.gain.linearRampToValueAtTime(1.28, t0 + 0.016);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.45);

    boomOsc.connect(boomGain);
    boomGain.connect(master);
    boomOsc.start(t0);
    boomOsc.stop(t0 + 2.45);

    // Filtered low-pass fireball roar burst lasting 2.4s
    if (this.noiseBuffer) {
      const roarSrc = ctx.createBufferSource();
      roarSrc.buffer = this.noiseBuffer;
      roarSrc.loop = true;

      const lpFilter = ctx.createBiquadFilter();
      lpFilter.type = 'lowpass';
      lpFilter.frequency.setValueAtTime(760, t0);
      lpFilter.frequency.exponentialRampToValueAtTime(88, t0 + 2.35);
      lpFilter.Q.value = 1.15;

      const roarGain = ctx.createGain();
      roarGain.gain.setValueAtTime(0.0001, t0);
      roarGain.gain.linearRampToValueAtTime(1.18, t0 + 0.022);
      roarGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.45);

      roarSrc.connect(lpFilter);
      lpFilter.connect(roarGain);
      roarGain.connect(master);
      roarSrc.start(t0);
      roarSrc.stop(t0 + 2.45);
    }
  }

  public update(snap: SimSnapshot, cameraDistM = 120): void {
    if (!this.ctx || !this.initialized || this.ctx.state !== 'running') {
      return;
    }

    const now = this.ctx.currentTime;
    const atmoClamped = Math.max(0, Math.min(1, snap.atmosphereFactor));

    // 4. Procedural Storm Rain Bed + Occasional Distant Thunder Rumble (active on surface when sound is enabled)
    const snapTimeOfDay = (snap as { timeOfDay?: string }).timeOfDay;
    const isStormOnSurface =
      this.enabled && (this.stormActive || snapTimeOfDay === 'storm') && atmoClamped > 0.4;
    if (isStormOnSurface) {
      const surfaceBlend = Math.min(1, Math.max(0, (atmoClamped - 0.4) / 0.45));
      this.rainGain?.gain.setTargetAtTime(0.24 * surfaceBlend, now, 0.25);
      if (this.rainFilter) {
        const rainPitch = 1550 + Math.sin(now * 0.35) * 180;
        this.rainFilter.frequency.setTargetAtTime(rainPitch, now, 0.4);
      }
      const nowMs = performance.now();
      if (this.nextThunderAtMs === 0) {
        this.nextThunderAtMs = nowMs + 4500 + Math.random() * 4500;
      } else if (nowMs >= this.nextThunderAtMs) {
        this.triggerThunderRumble(0.85 * surfaceBlend, 0.2);
        this.nextThunderAtMs = nowMs + 6500 + Math.random() * 6000;
      }
    } else {
      this.rainGain?.gain.setTargetAtTime(0, now, 0.22);
      this.nextThunderAtMs = 0;
    }

    const speedOfSound = 295 + 48 * atmoClamped; // ~343 m/s sea level -> ~295 m/s stratosphere
    const safeDist = Math.max(12, Math.min(2500, Number.isFinite(cameraDistM) ? cameraDistM : 120));
    const delaySec = Math.max(0.03, Math.min(1.25, safeDist / speedOfSound));
    const distAtten = Math.max(0.58, Math.min(1.42, 240 / (safeDist + 40)));

    this.engineDelay?.delayTime.setTargetAtTime(delaySec, now, 0.10);
    this.engineDistanceGain?.gain.setTargetAtTime(distAtten, now, 0.10);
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
    // Sound becomes deeper/more muffled in upper atmosphere & space, while remaining clearly audible
    const atmoPresence = 0.48 + 0.52 * atmo;

    // 1. Deep Raptor roar + sub-bass + supersonic crackle (+ Water Deluge thunderous pad wash during ignition)
    const delugeRoar = snap.waterDelugeIntensity * 0.62;
    const delugeSub = snap.waterDelugeIntensity * 0.34;
    const targetRoarGain = Math.max(combinedThrust * 1.05 * atmoPresence, delugeRoar);
    const targetRoarFreq =
      combinedThrust > 0.05
        ? 85 + combinedThrust * 225 * (0.45 + 0.55 * atmo)
        : 140 + snap.waterDelugeIntensity * 130;
    const targetSubGain = Math.max(combinedThrust * 0.56 * (0.6 + 0.4 * atmo), delugeSub);
    const targetSubFreq = 42 + combinedThrust * 14;
    const targetCrackleGain =
      Math.max(
        combinedThrust * combinedThrust * 0.52 * atmo * (snap.booster.activeEngines >= 10 ? 1.0 : 0.72),
        snap.waterDelugeIntensity * 0.18,
      );
    const targetCrackleFreq = 920 + combinedThrust * 950;

    this.roarGain?.gain.setTargetAtTime(targetRoarGain, now, 0.06);
    this.roarFilter?.frequency.setTargetAtTime(targetRoarFreq, now, 0.07);
    this.subGain?.gain.setTargetAtTime(targetSubGain, now, 0.07);
    this.subOsc?.frequency.setTargetAtTime(targetSubFreq, now, 0.10);
    this.crackleGain?.gain.setTargetAtTime(targetCrackleGain, now, 0.05);
    this.crackleFilter?.frequency.setTargetAtTime(targetCrackleFreq, now, 0.08);
    this.crackleModGain?.gain.setTargetAtTime(0.68 + combinedThrust * 0.28, now, 0.07);

    // 2. Atmospheric ascent, supersonic wind rush ("xé gió") & re-entry plasma roar
    const reentryHeat = Math.max(0, Math.min(1, snap.ship.plasmaIntensity));
    const machRush = Math.max(0, Math.min(1, (snap.machNumber || 0) / 2.2)) * atmo;
    const speedFactor = Math.max(0, Math.min(1, snap.displaySpeedKmh / 2400));
    const aeroWind =
      Math.max(
        reentryHeat * 1.0,
        machRush * 0.88,
        speedFactor * atmo * 0.76,
        snap.phase === 'SHIP_BELLYFLOP_FLIP' ? 0.58 : 0,
        snap.phase === 'BOOSTER_BOOSTBACK' ? 0.45 * atmo : 0,
      );
    const targetWindGain = aeroWind * 0.68;
    const targetWindFreq = 380 + reentryHeat * 980 + machRush * 680 + speedFactor * 420 * atmo;

    this.windGain?.gain.setTargetAtTime(targetWindGain, now, 0.09);
    this.windFilter?.frequency.setTargetAtTime(targetWindFreq, now, 0.10);

    // 3. Cold-gas RCS vent hiss (+ water deluge high-pressure steam hiss on pad)
    const ventLevel = Math.max(
      snap.rcsVentIntensity,
      snap.waterDelugeIntensity * 0.75,
    );
    const targetRcsGain = Math.max(0, Math.min(1, ventLevel)) * 0.42;
    const targetRcsFreq = snap.rcsVentIntensity > 0.05 ? 2200 : 1650;

    this.rcsGain?.gain.setTargetAtTime(targetRcsGain, now, 0.06);
    this.rcsFilter?.frequency.setTargetAtTime(targetRcsFreq, now, 0.08);
  }
}

export const rocketAudio = new RocketAudioEngine();
