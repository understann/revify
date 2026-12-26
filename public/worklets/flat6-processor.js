/**
 * Multi-Engine Physically-Modeled AudioWorkletProcessor
 * Supports:
 * - Porsche 992 GT3 4.0L Flat-6 (6 cyl, 1-6-2-4-3-5 @ 120°)
 * - Ferrari 12Cilindri F140HD 6.5L 65° V12 (12 cyl, 1-7-5-11-3-9-6-12-2-8-4-10 @ 65°/55°)
 * - Lamborghini Temerario L411 4.0L Hot-V Twin-Turbo Flat-Plane V8 (8 cyl, 1-8-3-6-4-5-2-7 @ 90°, 10,000 RPM)
 *
 * Includes:
 * - 5 real-world exhaust pipe metallurgy & crossover models (Stainless / H-Pipe / Titanium / Inconel / Straight-Pipe)
 * - Twin-turbo compressor spool whine + blow-off valve flutter
 * - True zero-hum silence gate when engine is stopped
 */

const TWO_PI = Math.PI * 2;
const MAX_CYLINDERS = 12;

class StateVariableFilter {
  constructor() {
    this.low = 0;
    this.band = 0;
  }

  reset() {
    this.low = 0;
    this.band = 0;
  }

  process(input, freqHz, q, sr) {
    const clampedFreq = Math.min(sr * 0.42, Math.max(25, freqHz));
    const f = 2 * Math.sin((Math.PI * clampedFreq) / sr);
    const damp = 1 / Math.max(0.55, q);
    const high = input - this.low - damp * this.band;
    this.band += f * high;
    this.low += f * this.band;

    if (Math.abs(this.low) < 1e-15) this.low = 0;
    if (Math.abs(this.band) < 1e-15) this.band = 0;

    return { low: this.low, band: this.band, high };
  }
}

class DelayLine {
  constructor(size) {
    this.size = size;
    this.mask = size - 1;
    this.buf = new Float32Array(size);
    this.idx = 0;
  }

  clear() {
    this.buf.fill(0);
  }

  write(val) {
    this.buf[this.idx] = val;
    this.idx = (this.idx + 1) & this.mask;
  }

  readFrac(delaySamples) {
    const pos = this.idx - delaySamples;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const a = this.buf[i0 & this.mask];
    const b = this.buf[(i0 + 1) & this.mask];
    return a + (b - a) * frac;
  }
}

class MultiEngineWorkletProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    this.srScale = sampleRate / 48000;

    // Live control state
    this.targetRpm = 0;
    this.rpm = 0;
    this.targetThrottle = 0;
    this.throttle = 0;
    this.targetLoad = 0;
    this.load = 0;
    this.targetBoost = 0;
    this.boost = 0;
    this.speedKmh = 0;
    this.gear = 0;
    this.sparkCut = false;
    this.lifecycle = 'off';

    // Smooth engine power gate (guarantees 100% digital silence when stopped)
    this.engineGate = 0;
    this.buffersCleared = true;

    // Engine configuration state
    this.cylCount = 6;
    this.halfCyl = 3;
    this.redlineRpm = 9000;
    this.isTwinTurbo = false;
    this.turboStyle = 'none';
    this.maxBoostBar = 0;

    this.firingAngles = new Float32Array(MAX_CYLINDERS);
    this.cylGainBias = new Float32Array(MAX_CYLINDERS);
    this.cylJitter = new Float32Array(MAX_CYLINDERS).fill(1);
    this.prevCylPhase = new Float32Array(MAX_CYLINDERS);
    this.runnerDelaySamples = new Float32Array(MAX_CYLINDERS);
    this.runners = Array.from({ length: MAX_CYLINDERS }, () => new DelayLine(256));

    // Exhaust waveguides
    this.bankLeftWG = new DelayLine(1024);
    this.bankRightWG = new DelayLine(1024);
    this.tailpipeWG = new DelayLine(1024);
    this.bankLeftLen = 136 * this.srScale;
    this.bankRightLen = 141 * this.srScale;
    this.tailpipeLen = 88 * this.srScale;

    // Pipe metallurgy & geometry parameters (defaults to Akrapovic Titanium)
    this.pipe = {
      wgFeedback: 0.54,
      wgDamp: 0.38,
      xPipeCross: 0.46,
      mufflerCut: 0.66,
      exhaustBright: 1.12,
      wallResHz: 2250,
      wallResQ: 3.4,
      wallResGain: 0.24,
      popGain: 1.05,
    };

    // Voicing parameters
    this.pulseBaseWidth = 150;
    this.pulseHarmonicBoost = 1.0;
    this.intakeSweepBaseHz = 560;
    this.intakeSweepTopHz = 1340;
    this.intakeStage2StartRpm = 4400;
    this.intakeGain = 0.56;
    this.exhaustMidFormantBaseHz = 540;
    this.exhaustHighFormantBaseHz = 1480;
    this.starterCompressionsPerRev = 3;

    // Initialize filters & state BEFORE applyConfig()
    this.crankDeg = 0;
    this.lpLeft = 0;
    this.lpRight = 0;
    this.lpTail = 0;
    this.mufflerLp = 0;

    this.intakeLowFilter = new StateVariableFilter();
    this.intakeHighFilter = new StateVariableFilter();
    this.intakeGulpFilter = new StateVariableFilter();
    this.intakeAirFilter = new StateVariableFilter();
    this.exhaustMidRes = new StateVariableFilter();
    this.exhaustHighRes = new StateVariableFilter();
    this.wallResFilter = new StateVariableFilter();
    this.turboNoiseFilter = new StateVariableFilter();
    this.bovFilter = new StateVariableFilter();
    this.surgeBodyFilter = new StateVariableFilter();
    this.surgeAirFilter = new StateVariableFilter();
    this.wastegateFilter = new StateVariableFilter();
    this.popFilter = new StateVariableFilter();

    this.applyConfig({
      cylCount: 6,
      redlineRpm: 9000,
      isTwinTurbo: false,
      maxBoostBar: 0,
      firingAngles: [0, 240, 480, 360, 600, 120],
      runnerDelays48k: [44, 49, 46, 47, 43, 50],
      bankLeftLen48k: 136,
      bankRightLen48k: 141,
      tailpipeLen48k: 88,
      pulseBaseWidth: 150,
      pulseHarmonicBoost: 1.0,
      intakeSweepBaseHz: 560,
      intakeSweepTopHz: 1340,
      intakeStage2StartRpm: 4400,
      intakeGain: 0.56,
      exhaustMidFormantBaseHz: 540,
      exhaustHighFormantBaseHz: 1480,
      starterCompressionsPerRev: 3,
    });

    // Pink noise state
    this.p0 = 0;
    this.p1 = 0;
    this.p2 = 0;

    // Starter & turbo oscillators (no pure-sine valvetrain or straight-cut gear whine!)
    this.starterPhase = 0;
    this.turboPhase = 0;
    this.prevSmoothThrottle = 0;
    this.throttleSnapEnv = 0;

    // Transients (smooth attack-decay overrun burble + shift bark + BOV + 2JZ STUTUTUTU surge)
    this.popEnv = 0;
    this.popTarget = 0;
    this.popAttackSamples = 0;
    this.popFreq = 105;
    this.popOscPhase = 0;
    this.barkEnv = 0;
    this.bovEnv = 0;
    this.bovModPhase = 0;

    // 2JZ No-BOV Compressor Surge ("STUTUTUTU") pulse-train state machine
    this.surgePulsesLeft = 0;
    this.surgeTotalPulses = 0;
    this.surgePulseIdx = 0;
    this.surgeTimerSamples = 0;
    this.surgeIntensity = 0;
    this.surgeChopEnv = 0;
    this.surgeChopTarget = 0;
    this.surgeChopAttack = 0;
    this.surgePitch = 1.0;
    this.surgeChirpPhase = 0;

    // DC blocker
    this.dcX = 0;
    this.dcY = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'configure') {
        this.applyConfig(msg.config);
      } else if (msg.type === 'pipe') {
        this.pipe = { ...this.pipe, ...msg.pipe };
      } else if (msg.type === 'silence') {
        this.lifecycle = 'off';
        this.targetRpm = 0;
        this.rpm = 0;
        this.engineGate = 0;
        this.clearAllState();
      } else if (msg.type === 'params') {
        this.targetRpm = msg.rpm;
        this.targetThrottle = msg.throttle;
        this.targetLoad = msg.load;
        this.targetBoost = msg.boostBar ?? 0;
        this.speedKmh = msg.speedKmh;
        this.gear = msg.gear;
        this.sparkCut = msg.sparkCut;
        this.lifecycle = msg.lifecycle;
      } else if (msg.type === 'event') {
        if (msg.eventType === 'overrun_pop') {
          this.popTarget = Math.min(1.15, (0.42 + msg.intensity * 0.58) * this.pipe.popGain);
          this.popAttackSamples = Math.round(sampleRate * (0.0028 + Math.random() * 0.0022));
          this.popFreq = 76 + Math.random() * 64; // Deep chesty 76-140 Hz exhaust burble
        } else if (msg.eventType === 'upshift_bark') {
          this.barkEnv = Math.min(1.3, (0.62 + msg.intensity * 0.62) * Math.min(1.35, this.pipe.popGain));
        } else if (msg.eventType === 'engine_fire') {
          this.barkEnv = 0.85;
        } else if (msg.eventType === 'bov_flutter') {
          this.bovEnv = Math.min(1.2, 0.55 + msg.intensity * 0.65);
          this.bovModPhase = 0;
        } else if (msg.eventType === 'compressor_surge') {
          const count = 5 + Math.round(msg.intensity * 3); // 5 to 8 descending STU-TU-TU-TU chops
          this.surgePulsesLeft = count;
          this.surgeTotalPulses = count;
          this.surgePulseIdx = 0;
          this.surgeTimerSamples = 0; // Trigger first chop immediately
          this.surgeIntensity = msg.intensity;
        }
      }
    };
  }

  clearAllState() {
    for (let c = 0; c < MAX_CYLINDERS; c++) {
      this.runners[c].clear();
    }
    this.bankLeftWG.clear();
    this.bankRightWG.clear();
    this.tailpipeWG.clear();
    this.lpLeft = 0;
    this.lpRight = 0;
    this.lpTail = 0;
    this.mufflerLp = 0;
    this.popEnv = 0;
    this.popTarget = 0;
    this.popAttackSamples = 0;
    this.barkEnv = 0;
    this.bovEnv = 0;
    this.surgePulsesLeft = 0;
    this.surgeChopEnv = 0;
    this.surgeChopTarget = 0;
    this.surgeChopAttack = 0;
    this.dcX = 0;
    this.dcY = 0;
    this.intakeLowFilter.reset();
    this.intakeHighFilter.reset();
    this.intakeGulpFilter.reset();
    this.intakeAirFilter.reset();
    this.exhaustMidRes.reset();
    this.exhaustHighRes.reset();
    this.wallResFilter.reset();
    this.turboNoiseFilter.reset();
    this.bovFilter.reset();
    this.surgeBodyFilter.reset();
    this.surgeAirFilter.reset();
    this.wastegateFilter.reset();
    this.popFilter.reset();
    this.throttleSnapEnv = 0;
    this.prevSmoothThrottle = 0;
    this.buffersCleared = true;
  }

  applyConfig(cfg) {
    this.cylCount = Math.min(MAX_CYLINDERS, cfg.cylCount);
    this.halfCyl = Math.floor(this.cylCount / 2);
    this.redlineRpm = cfg.redlineRpm;
    this.isTwinTurbo = Boolean(cfg.isTwinTurbo);
    this.turboStyle = cfg.turboStyle ?? (this.isTwinTurbo ? 'twin-bov' : 'none');
    this.maxBoostBar = cfg.maxBoostBar ?? 0;

    for (let c = 0; c < this.cylCount; c++) {
      this.firingAngles[c] = cfg.firingAngles[c] ?? 0;
      this.runnerDelaySamples[c] = (cfg.runnerDelays48k[c] ?? 42) * this.srScale;
      const biasSpread = this.cylCount === 12 ? 0.025 : 0.038;
      this.cylGainBias[c] = 1 + ((c % 3) - 1) * biasSpread;
      this.cylJitter[c] = 1;
      this.prevCylPhase[c] = 0;
    }

    this.clearAllState();

    this.bankLeftLen = cfg.bankLeftLen48k * this.srScale;
    this.bankRightLen = cfg.bankRightLen48k * this.srScale;
    this.tailpipeLen = cfg.tailpipeLen48k * this.srScale;

    this.pulseBaseWidth = cfg.pulseBaseWidth;
    this.pulseHarmonicBoost = cfg.pulseHarmonicBoost;
    this.intakeSweepBaseHz = cfg.intakeSweepBaseHz;
    this.intakeSweepTopHz = cfg.intakeSweepTopHz;
    this.intakeStage2StartRpm = cfg.intakeStage2StartRpm;
    this.intakeGain = cfg.intakeGain;
    this.exhaustMidFormantBaseHz = cfg.exhaustMidFormantBaseHz;
    this.exhaustHighFormantBaseHz = cfg.exhaustHighFormantBaseHz;
    this.starterCompressionsPerRev = cfg.starterCompressionsPerRev;
  }

  nextPinkNoise() {
    const white = Math.random() * 2 - 1;
    this.p0 = 0.99765 * this.p0 + white * 0.099046;
    this.p1 = 0.96300 * this.p1 + white * 0.2965164;
    this.p2 = 0.57000 * this.p2 + white * 1.0526913;
    return (this.p0 + this.p1 + this.p2 + white * 0.1848) * 0.16;
  }

  combustionPulse(deg, sharpness, loadAmt) {
    let d = deg - 110;
    if (d < 0) d += 720;

    const width = this.pulseBaseWidth - sharpness * (this.pulseBaseWidth * 0.28);
    if (d > width) return 0;

    const u = d / width;
    const attack = Math.pow(Math.sin(Math.min(1, u * 2.5) * Math.PI * 0.5), 1.55);
    const decay = Math.pow(1 - u, 1.55 + sharpness * 1.15);
    const basePulse = attack * decay * 2.6;

    const boost = this.pulseHarmonicBoost;
    const harmonicRipple =
      Math.sin(u * Math.PI * 2) * (0.28 + 0.34 * loadAmt) * boost +
      Math.sin(u * Math.PI * 4) * (0.12 + 0.24 * sharpness) * boost;

    return basePulse * (1 + harmonicRipple * 0.52);
  }

  intakePulse(deg, throttle) {
    let d = deg - 360;
    if (d < 0) d += 720;
    const width = this.cylCount === 12 ? 128 : this.cylCount === 8 ? 148 : 175;
    if (d > width) return 0;
    const u = d / width;
    const env = Math.sin(u * Math.PI);
    return env * env * (0.15 + throttle * 0.85);
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const outL = output[0];
    const outR = output.length > 1 ? output[1] : null;
    const frames = outL.length;
    const sr = sampleRate;
    const cylCount = this.cylCount;
    const halfCyl = this.halfCyl;
    const cylNorm = 6 / cylCount;

    const pipe = this.pipe;
    const gateUpStep = 1 / (sr * 0.045);   // Crisp 45ms fade-in on start
    const gateDownStep = 1 / (sr * 0.16);  // Smooth 160ms fade-out to exact silence on stop

    for (let i = 0; i < frames; i++) {
      // Smooth power gate: eliminates all residual "zzz" oscillator/waveguide hum when stopped
      if (this.lifecycle === 'off') {
        this.engineGate = Math.max(0, this.engineGate - gateDownStep);
      } else {
        this.engineGate = Math.min(1, this.engineGate + gateUpStep);
        this.buffersCleared = false;
      }

      if (this.engineGate <= 0.0001) {
        if (!this.buffersCleared) {
          this.clearAllState();
          this.rpm = 0;
          this.boost = 0;
        }
        outL[i] = 0;
        if (outR) outR[i] = 0;
        continue;
      }

      this.rpm += (this.targetRpm - this.rpm) * 0.0022;
      this.throttle += (this.targetThrottle - this.throttle) * 0.004;
      this.load += (this.targetLoad - this.load) * 0.003;
      this.boost += (this.targetBoost - this.boost) * 0.0025;

      const rpmNorm = Math.min(1, Math.max(0, (this.rpm - 800) / (this.redlineRpm - 800)));
      const posLoad = Math.max(0, this.load);
      const degPerSample = ((this.rpm / 60) * 360) / sr;
      this.crankDeg = (this.crankDeg + degPerSample) % 720;

      const pink = this.nextPinkNoise();
      const white = Math.random() * 2 - 1;

      let sampleL = 0;
      let sampleR = 0;

      if (this.lifecycle === 'cranking') {
        const basePitch = cylCount === 12 ? 470 : cylCount === 8 ? 430 : 390;
        this.starterPhase =
          (this.starterPhase + (TWO_PI * (basePitch + Math.sin(this.crankDeg * 0.05) * 24)) / sr) %
          TWO_PI;
        const starterWhine =
          (Math.sin(this.starterPhase) * 0.6 + Math.sin(this.starterPhase * 2.02) * 0.25) * 0.22;
        const compPulse =
          Math.pow(
            Math.max(0, Math.sin((this.crankDeg * this.starterCompressionsPerRev * Math.PI) / 180)),
            4
          ) * 0.30;
        const starterMix = starterWhine + compPulse * (0.5 + pink * 1.3);
        sampleL = starterMix;
        sampleR = starterMix;
      } else {
        const isFiring = this.lifecycle === 'running' && !this.sparkCut;
        const fireStrength = isFiring ? 0.32 + posLoad * 0.68 + this.throttle * 0.25 : 0.05;
        const sharpness = Math.min(1, rpmNorm * 0.75 + this.throttle * 0.35);

        let leftBankIn = 0;
        let rightBankIn = 0;
        let intakeExcite = 0;

        for (let c = 0; c < cylCount; c++) {
          let localDeg = this.crankDeg - this.firingAngles[c];
          if (localDeg < 0) localDeg += 720;

          if (localDeg < this.prevCylPhase[c]) {
            const jitterBase = cylCount === 12 ? 0.065 : 0.09;
            const jitterSpan = jitterBase - rpmNorm * (jitterBase * 0.65);
            this.cylJitter[c] = 1 + (Math.random() * 2 - 1) * jitterSpan;
          }
          this.prevCylPhase[c] = localDeg;

          const pulse = this.combustionPulse(localDeg, sharpness, posLoad);
          const gasNoise = pulse * pink * (0.52 + rpmNorm * 0.55);
          const cylExhaust =
            (pulse * fireStrength + gasNoise * (isFiring ? 0.54 : 0.16)) *
            this.cylGainBias[c] *
            this.cylJitter[c] *
            cylNorm;

          this.runners[c].write(cylExhaust);
          const delayedRunner = this.runners[c].readFrac(this.runnerDelaySamples[c]);

          if (c < halfCyl) {
            leftBankIn += delayedRunner;
          } else {
            rightBankIn += delayedRunner;
          }

          if (this.lifecycle === 'running') {
            const inPulse = this.intakePulse(localDeg, this.throttle);
            intakeExcite += inPulse * (0.45 + pink * 0.9) * cylNorm;
          }
        }

        // DCT shift bark injected gently into headers (no raw unfiltered white noise click)
        let transientExcite = 0;
        if (this.barkEnv > 0.002) {
          transientExcite += pink * 1.15 * this.barkEnv * 0.65;
          this.barkEnv *= 0.9988;
        }

        // Smooth attack-decay low-mid exhaust overrun burble (bypasses high-Q metallic wallResFilter!)
        let overrunBurble = 0;
        if (this.popAttackSamples > 0) {
          this.popEnv += (this.popTarget - this.popEnv) * 0.035;
          this.popAttackSamples--;
        } else if (this.popEnv > 0.0015) {
          this.popEnv *= 0.99925; // ~28ms warm bassy burble tail
        }
        if (this.popEnv > 0.0015) {
          this.popOscPhase = (this.popOscPhase + (TWO_PI * this.popFreq) / sr) % TWO_PI;
          const rawBurble = (Math.sin(this.popOscPhase) * 0.62 + pink * 1.25) * this.popEnv;
          overrunBurble = this.popFilter.process(rawBurble, 240, 1.25, sr).low * 0.58;
        }

        leftBankIn += transientExcite * 0.54;
        rightBankIn += transientExcite * 0.48;

        // Dual-bank waveguides + X/H-pipe crossover
        const refL = this.bankLeftWG.readFrac(this.bankLeftLen);
        const refR = this.bankRightWG.readFrac(this.bankRightLen);

        this.lpLeft += (refL - this.lpLeft) * (1 - pipe.wgDamp);
        this.lpRight += (refR - this.lpRight) * (1 - pipe.wgDamp);

        const crossL = this.lpLeft * (1 - pipe.xPipeCross) + this.lpRight * pipe.xPipeCross;
        const crossR = this.lpRight * (1 - pipe.xPipeCross) + this.lpLeft * pipe.xPipeCross;

        const bankWaveL = leftBankIn - crossL * pipe.wgFeedback;
        const bankWaveR = rightBankIn - crossR * pipe.wgFeedback;

        this.bankLeftWG.write(bankWaveL);
        this.bankRightWG.write(bankWaveR);

        // Collector / tailpipe waveguide
        const mergedExhaust = (bankWaveL + bankWaveR) * 0.5;
        const tailRef = this.tailpipeWG.readFrac(this.tailpipeLen);
        this.lpTail += (tailRef - this.lpTail) * (1 - pipe.wgDamp * 0.68);
        const tailOut = mergedExhaust - this.lpTail * (pipe.wgFeedback * 0.62);
        this.tailpipeWG.write(tailOut);

        // Engine formants + Pipe Metallurgy Wall Resonator (warm organic Q, zero drill whistling)
        const midFormantHz = this.exhaustMidFormantBaseHz + rpmNorm * (cylCount === 12 ? 680 : 480);
        const highFormantHz = this.exhaustHighFormantBaseHz + rpmNorm * (cylCount === 12 ? 1850 : 1450);
        const midRes = this.exhaustMidRes.process(tailOut, midFormantHz, 1.55, sr).band;
        const highRes = this.exhaustHighRes.process(tailOut, highFormantHz, 1.85, sr).band;

        // Material wall resonance (Stainless vs Titanium vs Inconel)
        const wallHz = pipe.wallResHz * (0.86 + rpmNorm * 0.30);
        const wallRing = this.wallResFilter.process(tailOut, wallHz, Math.min(2.2, pipe.wallResQ), sr).band;

        this.mufflerLp += (tailOut - this.mufflerLp) * pipe.mufflerCut;
        const exhaustShaped =
          this.mufflerLp * 0.78 +
          midRes * (0.36 + rpmNorm * 0.26) * pipe.exhaustBright +
          highRes * (0.14 + rpmNorm * rpmNorm * (cylCount === 12 ? 0.48 : 0.38)) * pipe.exhaustBright +
          wallRing * pipe.wallResGain * (0.30 + rpmNorm * 0.72) +
          overrunBurble;

        // 3-Layer Visceral Intake Induction Synthesizer (Throttle-Snap Gulp + Carbon Plenum + Air Suction)
        let intakeSound = 0;
        if (this.lifecycle === 'running' && this.rpm > 150) {
          const dThrottle = Math.max(0, this.throttle - this.prevSmoothThrottle);
          this.prevSmoothThrottle = this.throttle;
          if (dThrottle > 0.00015) {
            this.throttleSnapEnv = Math.min(1.2, this.throttleSnapEnv + dThrottle * 65);
          }
          this.throttleSnapEnv *= 0.9994; // ~135ms hollow airbox gulp tail

          const throttleCurve = Math.pow(this.throttle, 1.15);
          const lowPlenumHz = (cylCount === 12 ? 235 : 175) + rpmNorm * (cylCount === 12 ? 230 : 185);
          const highPlenumHz =
            this.intakeSweepBaseHz + rpmNorm * (this.intakeSweepTopHz - this.intakeSweepBaseHz);
          const stage2Open = Math.min(1, Math.max(0, (this.rpm - this.intakeStage2StartRpm) / 1800));

          // Layer A: Deep hollow carbon plenum / ITB Helmholtz resonance (wide organic Q = 1.75 / 2.1)
          const inLow = this.intakeLowFilter.process(intakeExcite, lowPlenumHz, 1.75, sr).band;
          const inHigh = this.intakeHighFilter.process(intakeExcite, highPlenumHz, 2.1, sr).band;

          // Layer B: Throttle-snap airbox gulp ("BWAAAH!" when stomping throttle open)
          const gulpSource = (intakeExcite * 0.8 + pink * 1.35) * this.throttleSnapEnv;
          const gulpSound = this.intakeGulpFilter.process(gulpSource, 165 + rpmNorm * 180, 1.6, sr).band;

          // Layer C: Broadband high-velocity air suction rushing into throttle bodies
          const airFlowRaw = (pink * 0.72 + white * 0.28) * (0.45 + Math.abs(intakeExcite) * 0.85);
          const airFlowHz = 540 + rpmNorm * 1050 + throttleCurve * 320;
          const airSuction =
            this.intakeAirFilter.process(airFlowRaw, airFlowHz, 1.15, sr).band *
            throttleCurve *
            (0.28 + rpmNorm * 0.72);

          intakeSound =
            (inLow * 0.56 + inHigh * (0.24 + stage2Open * 0.52)) * (0.10 + throttleCurve * 0.90) +
            gulpSound * 0.65 +
            airSuction * 0.52;
        }

        // Turbo Spool, BOV Flutter (Temerario) & 2JZ No-BOV STUTUTUTU Compressor Surge
        let turboSound = 0;
        if (this.turboStyle !== 'none' && this.lifecycle === 'running') {
          const boostNorm = this.maxBoostBar > 0 ? Math.min(1, Math.max(0, this.boost / this.maxBoostBar)) : 0;
          const isBigSingle = this.turboStyle === 'single-surge';

          if (boostNorm > 0.04) {
            const turboFreq = (isBigSingle ? 1550 : 1850) + boostNorm * 4100 + rpmNorm * 550;
            this.turboPhase = (this.turboPhase + (TWO_PI * Math.min(6800, turboFreq)) / sr) % TWO_PI;
            const spoolSine =
              Math.sin(this.turboPhase) * boostNorm * boostNorm * (isBigSingle ? 0.042 : 0.022);
            const airRush =
              this.turboNoiseFilter.process(white, (isBigSingle ? 1850 : 2100) + boostNorm * 2200, 1.35, sr).band *
              boostNorm *
              (isBigSingle ? 0.30 : 0.24);
            turboSound += spoolSine + airRush;

            // External wastegate screamer pipe opens above ~1.85 bar at full throttle on 2JZ
            if (isBigSingle && boostNorm > 0.76 && this.throttle > 0.72) {
              const wgAmt = ((boostNorm - 0.76) / 0.24) * this.throttle;
              const wgRoar = this.wastegateFilter.process(pink * 0.7 + white * 0.5, 920 + rpmNorm * 480, 1.15, sr).band;
              turboSound += wgRoar * wgAmt * 0.42;
            }
          }

          // Temerario BOV flutter
          if (this.bovEnv > 0.002) {
            this.bovModPhase = (this.bovModPhase + (TWO_PI * 18.5) / sr) % TWO_PI;
            const flutterGate = 0.45 + 0.55 * Math.sin(this.bovModPhase);
            const bovAir = this.bovFilter.process(white, 2350, 2.2, sr).band;
            turboSound += bovAir * this.bovEnv * flutterGate * 0.46;
            this.bovEnv *= 0.99985;
          }

          // 2JZ No-BOV Compressor Surge ("STUTUTUTU") descending pulse-train synthesizer
          if (this.surgePulsesLeft > 0) {
            if (this.surgeTimerSamples <= 0) {
              const progress = this.surgePulseIdx / Math.max(1, this.surgeTotalPulses - 1);
              this.surgeChopTarget =
                (0.82 + 0.52 * this.surgeIntensity) * Math.pow(1 - progress * 0.70, 1.15);
              this.surgeChopAttack = Math.round(sr * 0.0038); // Crisp ~3.8ms air-slam attack
              this.surgePitch = 1.0 - progress * 0.48; // Descending pitch cascade as wheel decelerates
              // Spacing slows organically from ~74ms (13.5 Hz) -> ~118ms (8.5 Hz)
              this.surgeTimerSamples = Math.round(sr * (0.074 + progress * 0.044));
              this.surgePulseIdx++;
              this.surgePulsesLeft--;
            } else {
              this.surgeTimerSamples--;
            }
          }

          if (this.surgeChopAttack > 0) {
            this.surgeChopEnv += (this.surgeChopTarget - this.surgeChopEnv) * 0.055;
            this.surgeChopAttack--;
          } else if (this.surgeChopEnv > 0.0015) {
            this.surgeChopEnv *= 0.99918; // ~26ms snappy chop tail
          }

          if (this.surgeChopEnv > 0.0015) {
            // Subtle descending hollow charge-pipe chirp + turbulent stall air
            this.surgeChirpPhase =
              (this.surgeChirpPhase + (TWO_PI * (430 * this.surgePitch)) / sr) % TWO_PI;
            const surgeSrc = pink * 1.15 + white * 0.55 + Math.sin(this.surgeChirpPhase) * 0.22;
            const hollowBody =
              this.surgeBodyFilter.process(surgeSrc, 1380 * this.surgePitch, 3.1, sr).band;
            const bladeEdge =
              this.surgeAirFilter.process(white, 2950 * this.surgePitch, 1.85, sr).band;
            turboSound += (hollowBody * 0.78 + bladeEdge * 0.42) * this.surgeChopEnv * 0.95;
          }
        }

        const stereoSpread = (bankWaveL - bankWaveR) * 0.07;
        const rawL =
          exhaustShaped * 0.72 +
          intakeSound * this.intakeGain +
          turboSound +
          stereoSpread;
        const rawR =
          exhaustShaped * 0.72 +
          intakeSound * this.intakeGain +
          turboSound -
          stereoSpread;

        const drive = (cylCount === 12 ? 1.18 : 1.24) + rpmNorm * 0.42 + this.throttle * 0.34;
        sampleL = Math.tanh(rawL * drive);
        sampleR = Math.tanh(rawR * drive);
      }

      // DC Blocker
      const monoForDc = (sampleL + sampleR) * 0.5;
      const dcOut = monoForDc - this.dcX + 0.9965 * this.dcY;
      this.dcX = monoForDc;
      this.dcY = Math.abs(dcOut) < 1e-15 ? 0 : dcOut;
      const dcOffset = monoForDc - this.dcY;

      const gatedL = (sampleL - dcOffset) * this.engineGate;
      const gatedR = (sampleR - dcOffset) * this.engineGate;

      outL[i] = Math.max(-0.98, Math.min(0.98, gatedL));
      if (outR) {
        outR[i] = Math.max(-0.98, Math.min(0.98, gatedR));
      }
    }

    return true;
  }
}

registerProcessor('flat6-worklet-processor', MultiEngineWorkletProcessor);
