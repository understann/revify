import {
  AcousticSpace,
  ENGINES,
  EXHAUST_PIPES,
  EngineProfile,
  ExhaustPipeId,
} from '../sim/specs';
import { DrivetrainSnapshot } from '../sim/drivetrain';
import { PHYSICS_PIPES, buildPhysicsSpec } from './physicsSpecs';

/** 'physics' = engine-sim gas-dynamics port, 'synth' = Revify's original procedural synth. */
export type SoundModel = 'physics' | 'synth';

/**
 * Main-thread Web Audio controller for the multi-engine AudioWorklet.
 * Manages engine topology, 5 real-world exhaust pipe metallurgy profiles,
 * dynamic 3-band exhaust EQ, procedural Garage/Track convolution reverb, and zero-hum silencing.
 */
export class MultiEngineAudio {
  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private lowShelf: BiquadFilterNode | null = null;
  private midPeak: BiquadFilterNode | null = null;
  private highPeak: BiquadFilterNode | null = null;
  private convolver: ConvolverNode | null = null;
  private wetGain: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;

  // engine-sim physics path: gas dynamics → exhaust impulse response → leveler
  private physicsNode: AudioWorkletNode | null = null;
  private exhaustIR: ConvolverNode | null = null;
  private levelerNode: AudioWorkletNode | null = null;
  private physicsGain: GainNode | null = null;
  private synthGain: GainNode | null = null;
  private irCache = new Map<string, Promise<AudioBuffer>>();
  private soundModel: SoundModel = 'physics';

  private profile: EngineProfile = ENGINES['porsche-gt3'];
  private pipeId: ExhaustPipeId = 'akrapovic-ti';
  private spaceMode: AcousticSpace = 'dyno';
  private volume = 0.78;
  private ready = false;
  private initPromise: Promise<void> | null = null;

  public async ensureStarted(): Promise<void> {
    if (this.ready && this.ctx) {
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      return;
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.initialize();
    await this.initPromise;
  }

  private async initialize(): Promise<void> {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx({ latencyHint: 'interactive' });
    this.ctx = ctx;

    await Promise.all([
      ctx.audioWorklet.addModule('/worklets/flat6-processor.js'),
      ctx.audioWorklet.addModule('/worklets/engine-sim-processor.js'),
    ]);

    const worklet = new AudioWorkletNode(ctx, 'flat6-worklet-processor', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    this.workletNode = worklet;

    const lowShelf = ctx.createBiquadFilter();
    lowShelf.type = 'lowshelf';
    lowShelf.frequency.value = 105;

    const midPeak = ctx.createBiquadFilter();
    midPeak.type = 'peaking';
    midPeak.Q.value = 1.1;

    const highPeak = ctx.createBiquadFilter();
    highPeak.type = 'peaking';
    highPeak.Q.value = 1.25;

    this.lowShelf = lowShelf;
    this.midPeak = midPeak;
    this.highPeak = highPeak;

    const convolver = ctx.createConvolver();
    convolver.buffer = this.buildImpulseResponse(ctx, this.spaceMode);
    this.convolver = convolver;

    const dryGain = ctx.createGain();
    const wetGain = ctx.createGain();
    this.dryGain = dryGain;
    this.wetGain = wetGain;
    this.applySpaceMix();

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 12;
    compressor.ratio.value = 4.5;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.09;

    const masterGain = ctx.createGain();
    masterGain.gain.value = this.volume;
    this.masterGain = masterGain;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.72;
    this.analyser = analyser;

    // Original synth path (voicing EQ applies only here)
    const synthGain = ctx.createGain();
    this.synthGain = synthGain;
    worklet.connect(lowShelf);
    lowShelf.connect(midPeak);
    midPeak.connect(highPeak);
    highPeak.connect(synthGain);

    // engine-sim physics path
    // Output 0: exhaust pressure signal (pre-IR, engine-sim units). Output 1: turbo/intake sound.
    const physicsNode = new AudioWorkletNode(ctx, 'engine-sim-processor', {
      numberOfInputs: 0,
      numberOfOutputs: 2,
      outputChannelCount: [1, 1],
    });
    const exhaustIR = ctx.createConvolver();
    exhaustIR.normalize = false; // engine-sim scales the IR itself (int16 × volume)
    exhaustIR.channelCount = 1;
    exhaustIR.channelCountMode = 'explicit';
    const levelerNode = new AudioWorkletNode(ctx, 'engine-sim-leveler', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    const physicsGain = ctx.createGain();
    this.physicsNode = physicsNode;
    this.exhaustIR = exhaustIR;
    this.levelerNode = levelerNode;
    this.physicsGain = physicsGain;
    physicsNode.connect(exhaustIR, 0);
    exhaustIR.connect(levelerNode);
    levelerNode.connect(physicsGain);
    // Turbo whine / surge / BOV are heard at the intake, not through the tailpipe IR
    physicsNode.connect(physicsGain, 1);

    // Both paths share the acoustic space (garage / pit wall) and master chain
    for (const g of [synthGain, physicsGain]) {
      g.connect(dryGain);
      g.connect(convolver);
    }
    convolver.connect(wetGain);

    dryGain.connect(compressor);
    wetGain.connect(compressor);

    compressor.connect(masterGain);
    masterGain.connect(analyser);
    analyser.connect(ctx.destination);

    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    this.ready = true;
    this.pushEngineConfig(this.profile);
    this.pushPipeConfig(this.pipeId);
    this.applyVoicingEQ();
    this.applySoundModel();
  }

  private loadImpulseResponse(file: string, volume: number): Promise<AudioBuffer> {
    const key = `${file}@${volume}`;
    let pending = this.irCache.get(key);
    if (!pending && this.ctx) {
      const ctx = this.ctx;
      pending = fetch(`/impulse-responses/${file}`)
        .then((r) => {
          if (!r.ok) throw new Error(`IR ${file}: HTTP ${r.status}`);
          return r.arrayBuffer();
        })
        .then((data) => ctx.decodeAudioData(data))
        .then((decoded) => {
          // engine-sim: int16 samples × IR volume, trimmed after the last sample with |s| > 100
          const src = decoded.getChannelData(0);
          let last = 0;
          for (let i = 0; i < src.length; i++) if (Math.abs(src[i]) * 32768 > 100) last = i + 1;
          const out = ctx.createBuffer(1, Math.max(1, last), decoded.sampleRate);
          const dst = out.getChannelData(0);
          const scale = 32768 * volume;
          for (let i = 0; i < dst.length; i++) dst[i] = src[i] * scale;
          return out;
        });
      pending.catch(() => this.irCache.delete(key));
      this.irCache.set(key, pending);
    }
    return pending ?? Promise.reject(new Error('Audio not started'));
  }

  private pushPhysicsEngine(profile: EngineProfile): void {
    if (!this.physicsNode || !this.levelerNode) return;
    const spec = buildPhysicsSpec(profile);
    this.physicsNode.port.postMessage({ type: 'configure', spec });
    this.levelerNode.port.postMessage({ type: 'reference', refLevelDb: spec.synth.refLevelDb });
  }

  private pushPhysicsPipe(pipeId: ExhaustPipeId): void {
    if (!this.physicsNode) return;
    const pipe = PHYSICS_PIPES[pipeId];
    this.physicsNode.port.postMessage({
      type: 'pipe',
      pipe: { outletFlowScale: pipe.outletFlowScale, audioVolumeScale: pipe.audioVolumeScale },
    });
    this.levelerNode?.port.postMessage({ type: 'trim', db: pipe.outputTrimDb });
    void this.loadImpulseResponse(pipe.impulseResponse, pipe.irVolume)
      .then((buffer) => {
        if (this.exhaustIR && this.pipeId === pipeId) this.exhaustIR.buffer = buffer;
      })
      .catch((err) => console.error('Failed to load exhaust impulse response:', err));
  }

  private applySoundModel(): void {
    if (!this.ctx || !this.physicsGain || !this.synthGain) return;
    const now = this.ctx.currentTime;
    const physics = this.soundModel === 'physics';
    this.physicsGain.gain.setTargetAtTime(physics ? 1 : 0, now, 0.03);
    this.synthGain.gain.setTargetAtTime(physics ? 0 : 1, now, 0.03);
    // Only the audible model runs its DSP
    this.physicsNode?.port.postMessage({ type: 'active', active: physics });
    this.workletNode?.port.postMessage({ type: 'active', active: !physics });
  }

  public setSoundModel(model: SoundModel): void {
    this.soundModel = model;
    if (this.ready) this.applySoundModel();
  }

  public getSoundModel(): SoundModel {
    return this.soundModel;
  }

  private pushEngineConfig(profile: EngineProfile): void {
    this.pushPhysicsEngine(profile);
    if (!this.workletNode) return;
    const a = profile.audio;
    this.workletNode.port.postMessage({
      type: 'configure',
      config: {
        cylCount: profile.cylinders.length,
        redlineRpm: profile.redlineRpm,
        isTwinTurbo: profile.isTwinTurbo,
        turboStyle: profile.turboStyle,
        maxBoostBar: profile.maxBoostBar,
        firingAngles: profile.cylinders.map((c) => c.firingAngle),
        runnerDelays48k: [...a.runnerDelays48k],
        bankLeftLen48k: a.bankLeftLen48k,
        bankRightLen48k: a.bankRightLen48k,
        tailpipeLen48k: a.tailpipeLen48k,
        pulseBaseWidth: a.pulseBaseWidth,
        pulseHarmonicBoost: a.pulseHarmonicBoost,
        intakeSweepBaseHz: a.intakeSweepBaseHz,
        intakeSweepTopHz: a.intakeSweepTopHz,
        intakeStage2StartRpm: a.intakeStage2StartRpm,
        intakeGain: a.intakeGain,
        exhaustMidFormantBaseHz: a.exhaustMidFormantBaseHz,
        exhaustHighFormantBaseHz: a.exhaustHighFormantBaseHz,
        starterCompressionsPerRev: a.starterCompressionsPerRev,
      },
    });
  }

  private pushPipeConfig(pipeId: ExhaustPipeId): void {
    this.pushPhysicsPipe(pipeId);
    if (!this.workletNode) return;
    const pipe = EXHAUST_PIPES[pipeId];
    this.workletNode.port.postMessage({
      type: 'pipe',
      pipe: {
        wgFeedback: pipe.wgFeedback,
        wgDamp: pipe.wgDamp,
        xPipeCross: pipe.xPipeCross,
        mufflerCut: pipe.mufflerCut,
        exhaustBright: pipe.exhaustBright,
        wallResHz: pipe.wallResHz,
        wallResQ: pipe.wallResQ,
        wallResGain: pipe.wallResGain,
        popGain: pipe.popGain,
      },
    });
  }

  private applyVoicingEQ(): void {
    if (!this.lowShelf || !this.midPeak || !this.highPeak || !this.ctx) return;
    const a = this.profile.audio;
    const pipe = EXHAUST_PIPES[this.pipeId];
    const now = this.ctx.currentTime;

    this.lowShelf.gain.setTargetAtTime(a.eqLowGainDb + pipe.eqLowOffsetDb, now, 0.04);
    this.midPeak.frequency.setTargetAtTime(a.eqMidFreqHz, now, 0.04);
    this.midPeak.gain.setTargetAtTime(a.eqMidGainDb + pipe.eqMidOffsetDb, now, 0.04);
    this.highPeak.frequency.setTargetAtTime(a.eqHighFreqHz, now, 0.04);
    this.highPeak.gain.setTargetAtTime(a.eqHighGainDb + pipe.eqHighOffsetDb, now, 0.04);
  }

  public setEngine(profile: EngineProfile): void {
    this.profile = profile;
    if (this.ready) {
      this.pushEngineConfig(profile);
      this.applyVoicingEQ();
    }
  }

  public setExhaustPipe(pipeId: ExhaustPipeId): void {
    this.pipeId = pipeId;
    if (this.ready) {
      this.pushPipeConfig(pipeId);
      this.applyVoicingEQ();
    }
  }

  public stopImmediately(): void {
    if (this.ready && this.workletNode) {
      this.workletNode.port.postMessage({ type: 'silence' });
      this.physicsNode?.port.postMessage({ type: 'silence' });
    }
  }

  private buildImpulseResponse(ctx: AudioContext, space: AcousticSpace): AudioBuffer {
    const sr = ctx.sampleRate;
    const duration = space === 'dyno' ? 0.52 : 0.34;
    const length = Math.floor(sr * duration);
    const buffer = ctx.createBuffer(2, length, sr);
    const decayRate = space === 'dyno' ? 6.2 : 10.5;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const taps =
        space === 'dyno'
          ? [0.009, 0.017, 0.028, 0.043, 0.064, 0.092]
          : [0.014, 0.036, 0.068];

      for (let t = 0; t < taps.length; t++) {
        const idx = Math.floor((taps[t] + ch * 0.0018) * sr);
        if (idx < length) {
          data[idx] += (0.52 / (t + 1)) * (t % 2 === 0 ? 1 : -0.85);
        }
      }

      let lp = 0;
      const smooth = space === 'dyno' ? 0.28 : 0.42;
      for (let i = 0; i < length; i++) {
        const t = i / sr;
        const env = Math.exp(-decayRate * t);
        const n = (Math.random() * 2 - 1) * env * 0.24;
        lp += (n - lp) * smooth;
        data[i] += lp;
      }
    }

    return buffer;
  }

  private applySpaceMix(): void {
    if (!this.dryGain || !this.wetGain) return;
    if (this.spaceMode === 'dyno') {
      this.dryGain.gain.value = 0.82;
      this.wetGain.gain.value = 0.36;
    } else {
      this.dryGain.gain.value = 0.92;
      this.wetGain.gain.value = 0.19;
    }
  }

  public setAcousticSpace(space: AcousticSpace): void {
    if (this.spaceMode === space) return;
    this.spaceMode = space;
    if (this.ctx && this.convolver) {
      this.convolver.buffer = this.buildImpulseResponse(this.ctx, space);
      this.applySpaceMix();
    }
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  public update(snapshot: DrivetrainSnapshot): void {
    if (!this.ready || !this.workletNode || !this.ctx) return;

    const p = snapshot.profile;
    const rpmNorm = Math.min(1, Math.max(0, (snapshot.rpm - p.idleRpm) / (p.redlineRpm - p.idleRpm)));
    if (this.midPeak) {
      const baseMid = p.audio.eqMidFreqHz;
      this.midPeak.frequency.setTargetAtTime(baseMid + rpmNorm * 480, this.ctx.currentTime, 0.03);
    }

    this.physicsNode?.port.postMessage({
      type: 'params',
      rpm: snapshot.rpm,
      throttle: snapshot.effectiveThrottle,
      boostBar: snapshot.boostBar,
      shiftCut: snapshot.shiftCut,
      limitRpm: snapshot.limitRpm,
      lifecycle: snapshot.lifecycle,
    });

    this.workletNode.port.postMessage({
      type: 'params',
      rpm: snapshot.rpm,
      throttle: snapshot.effectiveThrottle,
      load: snapshot.load,
      boostBar: snapshot.boostBar,
      speedKmh: snapshot.speedKmh,
      gear: snapshot.gear,
      sparkCut: snapshot.sparkCut,
      lifecycle: snapshot.lifecycle,
    });

    for (const ev of snapshot.events) {
      if (
        ev.type === 'overrun_pop' ||
        ev.type === 'upshift_bark' ||
        ev.type === 'engine_fire' ||
        ev.type === 'bov_flutter' ||
        ev.type === 'compressor_surge'
      ) {
        this.workletNode.port.postMessage({
          type: 'event',
          eventType: ev.type,
          intensity: ev.intensity,
        });
      }
    }
  }

  public getFrequencyData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser) return false;
    this.analyser.getByteFrequencyData(target);
    return true;
  }

  public getSampleRate(): number {
    return this.ctx?.sampleRate ?? 48000;
  }
}
