import {
  ENGINES,
  EngineId,
  EngineProfile,
  TransmissionMode,
  rpmToHorsepower,
  sampleMaxTorqueNm,
} from './specs';
import { variableTractLengthIn } from '../audio/physicsSpecs';

export type EngineLifecycle = 'off' | 'cranking' | 'running';

/**
 * Chassis dyno run phases:
 *  off    – normal driving
 *  ready  – strapped to rollers in neutral, free-revving allowed
 *  settle – dyno gear engaged, eddy brake holds the start RPM
 *  pull   – WOT sweep at a controlled ramp rate up to the limiter
 *  coast  – throttle lifted, rollers brake the engine back down
 */
export type DynoPhase = 'off' | 'ready' | 'settle' | 'pull' | 'coast';

export type DynoOutcome = 'complete' | 'aborted';

export interface DynoMeasurement {
  rpm: number;
  torqueNm: number; // crank torque at exactly this RPM
}

export interface DynoState {
  enabled: boolean;
  phase: DynoPhase;
  /** Gear the next pull will use (constant while a run is active). */
  plannedGear: number;
  /** Gear actually engaged right now (0 = neutral). */
  engagedGear: number;
  startRpm: number;
  endRpm: number;
  /** Fixed-RPM-grid samples produced this step (refresh-rate independent). */
  samples: DynoMeasurement[];
  /** One-shot: set on the step a pull ends. */
  outcome: DynoOutcome | null;
  /** Why the last pull ended, kept until the next pull starts. */
  lastOutcome: DynoOutcome | null;
}

export const DYNO_SAMPLE_STEP_RPM = 25;

export interface DriverInput {
  throttle: number; // 0..1
  brake: number;    // 0..1
  clutch: number;   // 0..1 (1 = fully depressed / disengaged)
}

export interface ShiftAudioEvent {
  type:
    | 'upshift_bark'
    | 'downshift_blip'
    | 'overrun_pop'
    | 'bov_flutter'
    | 'compressor_surge'
    | 'crank_start'
    | 'engine_fire';
  intensity: number;
}

export interface DrivetrainSnapshot {
  engineId: EngineId;
  profile: EngineProfile;
  lifecycle: EngineLifecycle;
  rpm: number;
  speedKmh: number;
  gear: number; // 0 = Neutral, 1..8
  transmission: TransmissionMode;
  throttle: number;
  effectiveThrottle: number;
  brake: number;
  clutch: number;
  load: number;          // -1..1
  torqueNm: number;
  powerHp: number;
  boostBar: number;      // 0..2.5 bar for twin-turbo engines
  sparkCut: boolean;
  /** Rev-limiter cut fraction 0..1 (progressive fuel cut) — 1 while a hard cut is active. */
  limiterCut: number;
  /** Limit currently in force (lower stationary limit when parked / no load). */
  limitRpm: number;
  /** DCT upshift ignition cut (separate from the rev limiter). */
  shiftCut: boolean;
  /** Manual gearbox: true = the car works the clutch for you (no stalling). */
  autoClutch: boolean;
  /** Set after the engine stalls, cleared on the next start. */
  stalled: boolean;
  /** Short driver-facing hint (clutch interlock, missed shift), or null. */
  notice: string | null;
  intakeStageLabel: string;
  crankAngleDeg: number; // 0..720 continuous
  exhaustHeat: number;   // 0..1
  dyno: DynoState;
  events: ShiftAudioEvent[];
}

export class EngineDrivetrain {
  public profile: EngineProfile = ENGINES['porsche-gt3'];
  public lifecycle: EngineLifecycle = 'off';
  /** Integral idle-air trim so every engine settles at its specified idle speed. */
  private idleTrim = 0;
  public transmission: TransmissionMode = 'dct';
  public rpm = 0;
  public speedMs = 0;
  public gear = 0;
  public crankAngleDeg = 0;
  public exhaustHeat = 0.25;
  public boostBar = 0;

  private sparkCut = false;
  private limiterCut = 0;
  private limitRpm = 0;
  private crankTimer = 0;
  private startFlareTimer = 0;

  private shiftCutTimer = 0;
  private autoBlipTimer = 0;
  private autoBlipStrength = 0;
  private manualAutoClutchTimer = 0;
  /** Manual gearbox clutch assist. Off = pedal-only friction clutch; the engine can stall. */
  public autoClutch = true;
  private clutchLocked = false;
  private lastClutchPedal = 0;
  private stalled = false;
  private notice: string | null = null;
  private noticeTimer = 0;
  private launchBite = 0; // 0..1 progressive 1st-gear clutch bite (~0.32s)

  private recentPeakThrottle = 0;
  private overrunWindowTimer = 0;
  private nextPopCountdown = 0;
  private bovCooldown = 0;

  private pendingEvents: ShiftAudioEvent[] = [];

  private dynoEnabled = false;
  private dynoPhase: DynoPhase = 'off';
  private dynoTimer = 0;
  private dynoStartRpm = 0;
  private dynoRampRpmPerSec = 0;
  private dynoNextSampleRpm = 0;
  private dynoPendingSamples: DynoMeasurement[] = [];
  private dynoPendingOutcome: DynoOutcome | null = null;
  private dynoLastOutcome: DynoOutcome | null = null;

  private endDynoMeasurement(outcome: DynoOutcome): void {
    if (this.dynoPhase !== 'settle' && this.dynoPhase !== 'pull') return;
    this.dynoPendingOutcome = outcome;
    this.dynoLastOutcome = outcome;
  }

  /** Gear whose ratio sits closest to 1:1 — the standard dyno pull gear. */
  public getDynoGear(): number {
    const gears = this.profile.transmissions[this.transmission].gears;
    let best = 0;
    for (let i = 1; i < gears.length; i++) {
      if (Math.abs(gears[i] - 1) < Math.abs(gears[best] - 1)) best = i;
    }
    return best + 1;
  }

  public getDynoStartRpm(): number {
    const p = this.profile;
    return Math.round(Math.max(2000, p.idleRpm + 900) / 100) * 100;
  }

  public setDynoMode(enabled: boolean): void {
    if (this.dynoEnabled === enabled) return;
    if (!enabled) this.endDynoMeasurement('aborted');
    this.dynoEnabled = enabled;
    this.dynoPhase = enabled ? 'ready' : 'off';
    this.dynoTimer = 0;
    this.gear = 0;
    this.speedMs = 0;
    this.shiftCutTimer = 0;
    this.autoBlipTimer = 0;
    this.launchBite = 0;
  }

  public isDynoRunActive(): boolean {
    return this.dynoPhase === 'settle' || this.dynoPhase === 'pull' || this.dynoPhase === 'coast';
  }

  /** Begin a WOT sweep. Returns false if the engine isn't running or a pull is in progress. */
  public startDynoPull(): boolean {
    if (!this.dynoEnabled || this.lifecycle !== 'running' || this.dynoPhase !== 'ready') return false;
    const p = this.profile;
    this.dynoStartRpm = this.getDynoStartRpm();
    // ~7 s sweep regardless of engine, like a load-controlled eddy-current dyno ramp
    this.dynoRampRpmPerSec = (p.limiterCutRpm - this.dynoStartRpm) / 7;
    this.gear = this.getDynoGear();
    this.launchBite = 1;
    this.dynoPhase = 'settle';
    this.dynoTimer = 1.1;
    this.dynoNextSampleRpm = this.dynoStartRpm;
    this.dynoPendingSamples = [];
    this.dynoLastOutcome = null;
    return true;
  }

  public abortDynoPull(): void {
    if (!this.dynoEnabled) return;
    if (this.dynoPhase === 'settle' || this.dynoPhase === 'pull') {
      this.endDynoMeasurement('aborted');
      this.dynoPhase = 'coast';
    }
  }

  private takeDynoState(): DynoState {
    const state: DynoState = {
      enabled: this.dynoEnabled,
      phase: this.dynoPhase,
      plannedGear: this.getDynoGear(),
      engagedGear: this.dynoEnabled ? this.gear : 0,
      startRpm: this.getDynoStartRpm(),
      endRpm: this.profile.limiterCutRpm,
      samples: this.dynoPendingSamples,
      outcome: this.dynoPendingOutcome,
      lastOutcome: this.dynoLastOutcome,
    };
    this.dynoPendingSamples = [];
    this.dynoPendingOutcome = null;
    return state;
  }

  private dynoRollerSpeedMs(): number {
    if (this.gear <= 0) return 0;
    const spec = this.profile.transmissions[this.transmission];
    const totalRatio = spec.gears[this.gear - 1] * spec.finalDrive;
    return ((this.rpm / 60) / totalRatio) * 2 * Math.PI * this.profile.wheelRadiusM;
  }

  private stepDynoRollers(dt: number, isSparkCut: boolean): void {
    const p = this.profile;
    if (this.dynoPhase === 'settle') {
      this.rpm += (this.dynoStartRpm - this.rpm) * (1 - Math.exp(-5 * dt));
      this.dynoTimer -= dt;
    } else if (this.dynoPhase === 'pull') {
      if (isSparkCut) {
        this.endDynoMeasurement('complete');
        this.dynoPhase = 'coast';
      } else {
        const fromRpm = this.rpm;
        this.rpm = Math.min(p.limiterCutRpm + 5, this.rpm + this.dynoRampRpmPerSec * dt);
        // Measure on a fixed RPM grid so results don't depend on frame rate.
        // At WOT with no cut, crank torque at a given RPM is the full-load curve value.
        while (this.dynoNextSampleRpm <= Math.min(this.rpm, p.limiterCutRpm)) {
          if (this.dynoNextSampleRpm >= fromRpm - DYNO_SAMPLE_STEP_RPM) {
            this.dynoPendingSamples.push({
              rpm: this.dynoNextSampleRpm,
              torqueNm: sampleMaxTorqueNm(p, this.dynoNextSampleRpm),
            });
          }
          this.dynoNextSampleRpm += DYNO_SAMPLE_STEP_RPM;
        }
      }
    } else if (this.dynoPhase === 'coast') {
      this.rpm -= (900 + this.rpm * 0.16) * dt;
      if (this.rpm <= p.idleRpm + 350) {
        this.dynoPhase = 'ready';
        this.gear = 0;
        this.launchBite = 0;
      }
    }
    this.speedMs = this.dynoRollerSpeedMs();
  }

  public setEngine(engineId: EngineId): EngineProfile {
    this.profile = ENGINES[engineId];
    this.gear = 0;
    this.speedMs = 0;
    this.boostBar = 0;
    this.sparkCut = false;
    this.shiftCutTimer = 0;
    this.autoBlipTimer = 0;
    this.overrunWindowTimer = 0;
    this.launchBite = 0;
    this.clutchLocked = false;
    this.endDynoMeasurement('aborted');
    if (this.dynoEnabled) this.dynoPhase = 'ready';

    if (this.lifecycle === 'running') {
      this.rpm = this.profile.idleRpm + 180;
      this.startFlareTimer = 0.42;
      this.pendingEvents.push({ type: 'engine_fire', intensity: 0.85 });
    } else {
      this.rpm = 0;
    }

    return this.profile;
  }

  public stopEngine(): void {
    this.lifecycle = 'off';
    this.stalled = false;
    this.clutchLocked = false;
    this.notice = null;
    this.rpm = 0;
    this.speedMs = 0;
    this.gear = 0;
    this.boostBar = 0;
    this.sparkCut = false;
    this.shiftCutTimer = 0;
    this.autoBlipTimer = 0;
    this.overrunWindowTimer = 0;
    this.launchBite = 0;
    this.pendingEvents = [];
    this.endDynoMeasurement('aborted');
    if (this.dynoEnabled) this.dynoPhase = 'ready';
  }

  /** Pedal-only clutch: manual gearbox with the assist switched off (never on the dyno). */
  private get frictionClutch(): boolean {
    return this.transmission === 'manual' && !this.autoClutch && !this.dynoEnabled;
  }

  private showNotice(text: string): void {
    this.notice = text;
    this.noticeTimer = 2.2;
  }

  public setAutoClutch(on: boolean): void {
    this.autoClutch = on;
    this.clutchLocked = false;
  }

  public toggleIgnition(): void {
    if (this.lifecycle === 'off') {
      // Clutch-start interlock: in gear the starter only turns with the pedal down
      if (this.frictionClutch && this.gear > 0 && this.lastClutchPedal < 0.7) {
        this.showNotice('Clutch in (Space) or Neutral (N) to start');
        return;
      }
      this.stalled = false;
      this.clutchLocked = false;
      this.notice = null;
      this.lifecycle = 'cranking';
      this.crankTimer = this.profile.layout === 'v12' ? 0.38 : 0.44;
      this.rpm = 160;
      this.pendingEvents.push({ type: 'crank_start', intensity: 1.0 });
    } else {
      this.lifecycle = 'off';
      this.sparkCut = false;
      this.shiftCutTimer = 0;
      this.autoBlipTimer = 0;
      this.overrunWindowTimer = 0;
      this.boostBar = 0;
    }
  }

  /** Returns false when the change is refused (gearbox is locked during a dyno run). */
  public setTransmission(mode: TransmissionMode): boolean {
    if (this.transmission === mode) return true;
    if (this.isDynoRunActive()) return false;
    this.transmission = mode;
    const maxGear = this.profile.transmissions[mode].gears.length;
    if (this.gear > maxGear) {
      this.gear = maxGear;
    }
    return true;
  }

  public setNeutral(): void {
    if (this.dynoEnabled) return;
    this.gear = 0;
    this.clutchLocked = false;
    this.shiftCutTimer = 0;
    this.autoBlipTimer = 0;
  }

  public shiftUp(): boolean {
    if (this.dynoEnabled) return false;
    const spec = this.profile.transmissions[this.transmission];
    if (this.gear >= spec.gears.length) return false;
    if (this.frictionClutch && this.lastClutchPedal < 0.6) {
      this.showNotice('Clutch in (Space) to change gear');
      return false;
    }

    const prevGear = this.gear;
    this.clutchLocked = false;
    const nextGear = this.gear + 1;
    this.gear = nextGear;

    if (this.lifecycle === 'running') {
      if (this.transmission === 'dct') {
        if (prevGear > 0 && this.rpm > 3000) {
          this.shiftCutTimer = spec.upshiftCutMs / 1000;
          const intensity = Math.min(1, (this.rpm - 2500) / (this.profile.redlineRpm - 2500));
          this.pendingEvents.push({ type: 'upshift_bark', intensity });
          if (this.profile.turboStyle === 'single-surge' && this.boostBar > 0.55) {
            this.pendingEvents.push({
              type: 'compressor_surge',
              intensity: Math.min(1, this.boostBar / this.profile.maxBoostBar),
            });
          } else if (this.profile.turboStyle === 'twin-bov' && this.boostBar > 0.8) {
            this.pendingEvents.push({
              type: 'bov_flutter',
              intensity: Math.min(1, this.boostBar / this.profile.maxBoostBar) * 0.65,
            });
          }
        }
        if (prevGear > 0 && this.speedMs > 1) {
          const targetRpm = this.wheelSpeedToEngineRpm(this.speedMs, nextGear);
          this.rpm = Math.max(this.profile.idleRpm, targetRpm);
        }
      } else if (!this.frictionClutch) {
        this.manualAutoClutchTimer = 0.16;
      }
    }
    return true;
  }

  public shiftDown(): boolean {
    if (this.dynoEnabled || this.gear <= 0) return false;

    const spec = this.profile.transmissions[this.transmission];
    const nextGear = this.gear - 1;
    // Slipping out into neutral needs no clutch; selecting a lower gear does
    if (this.frictionClutch && nextGear > 0 && this.lastClutchPedal < 0.6) {
      this.showNotice('Clutch in (Space) to change gear');
      return false;
    }

    if (this.transmission === 'dct' && nextGear > 0 && this.speedMs > 1) {
      const projectedRpm = this.wheelSpeedToEngineRpm(this.speedMs, nextGear);
      if (projectedRpm > this.profile.redlineRpm + 160) {
        return false;
      }
    }

    this.gear = nextGear;
    this.clutchLocked = false;

    if (this.lifecycle === 'running') {
      if (this.transmission === 'dct' && nextGear > 0) {
        this.autoBlipTimer = spec.downshiftBlipMs / 1000;
        const targetRpm = this.wheelSpeedToEngineRpm(this.speedMs, nextGear);
        const rpmJump = Math.max(0, targetRpm - this.rpm);
        this.autoBlipStrength = Math.min(1, 0.48 + rpmJump / 3500);
        if (this.speedMs > 2) {
          this.rpm = Math.min(this.profile.redlineRpm, Math.max(this.rpm, targetRpm));
        }
        this.pendingEvents.push({
          type: 'downshift_blip',
          intensity: this.autoBlipStrength,
        });
      } else if (this.transmission === 'manual' && !this.frictionClutch) {
        this.manualAutoClutchTimer = 0.16;
      }
    }
    return true;
  }

  private stall(): void {
    this.lifecycle = 'off';
    this.stalled = true;
    this.clutchLocked = false;
    this.sparkCut = false;
    this.limiterCut = 0;
    this.shiftCutTimer = 0;
    this.autoBlipTimer = 0;
    this.overrunWindowTimer = 0;
    this.showNotice('Stalled! Clutch in (Space), then R to restart');
  }

  /**
   * Two-inertia friction clutch: flywheel on one side, car (engine-referred) on the other.
   * Capacity follows the pedal; while slipping the clutch passes ±capacity, and it locks
   * when the slip speed crosses zero or the torque needed to stay locked fits the capacity.
   */
  private stepFrictionClutch(dt: number, engineTorqueNm: number, pedal: number, brake: number): void {
    const p = this.profile;
    const spec = p.transmissions[this.transmission];
    const G = spec.gears[this.gear - 1] * spec.finalDrive;
    const r = p.wheelRadiusM;
    const eta = p.drivetrainEfficiency;
    const I = p.flywheelInertia;
    const m = p.vehicleMassKg;
    const Jc = (m * r * r) / (G * G); // car inertia seen at the crank
    let peak = 0;
    for (const [, t] of p.torqueCurve) peak = Math.max(peak, t);
    // Bite between 85% and 25% pedal travel; ~1.5× peak engine torque when fully engaged
    const x = Math.min(1, Math.max(0, (0.85 - pedal) / 0.6));
    const clutchCap = x * x * 1.5 * peak; // diaphragm spring: soft just past the bite point
    // Tyre grip caps the torque the road can take; past it the wheels spin instead of the clutch
    // slipping, which gives the same two-speed dynamics with the limit referred to the crank.
    const gripN = 1.15 * m * 9.81 * 0.6;
    const capacity = Math.min(clutchCap, (gripN * r) / (G * eta));
    const toRad = (2 * Math.PI) / 60;
    const rolling = p.rollingCoeff * m * 9.81;
    const brakeN = brake * m * 12.6;

    const n = Math.max(1, Math.ceil(dt / 0.002));
    const h = dt / n;
    let we = this.rpm * toRad;
    let v = this.speedMs;
    for (let i = 0; i < n; i++) {
      // Resistances only oppose motion; at rest they hold the car up to their static limit
      const resist = 0.5 * 1.225 * p.dragAreaCdA * v * v + rolling + brakeN;
      if (this.clutchLocked) {
        // Clutch torque that keeps both sides at the same speed
        const tReq = (engineTorqueNm / I + (resist * G) / (r * m)) / (1 / I + (G * G * eta) / (r * r * m));
        if (Math.abs(tReq) <= capacity) {
          const drive = (tReq * G * eta) / r;
          v = v <= 0 && drive <= resist ? 0 : Math.max(0, v + ((drive - resist) / m) * h);
          we = (v * G) / r;
          continue;
        }
        this.clutchLocked = false;
      }
      const slip = we - (v * G) / r;
      const tc = capacity * Math.sign(slip);
      const drive = (tc * G * eta) / r;
      const weNext = Math.max(0, we + ((engineTorqueNm - tc) / I) * h);
      const vNext = v <= 0 && drive <= resist ? 0 : Math.max(0, v + ((drive - resist) / m) * h);
      const slipNext = weNext - (vNext * G) / r;
      if (capacity > 0 && (slipNext === 0 || Math.sign(slipNext) !== Math.sign(slip))) {
        // Slip crossed zero this substep: lock at the momentum-weighted common speed
        const w = (I * weNext + Jc * ((vNext * G) / r)) / (I + Jc);
        we = w;
        v = (w * r) / G;
        this.clutchLocked = true;
      } else {
        we = weNext;
        v = vNext;
      }
    }
    this.rpm = we / toRad;
    this.speedMs = v;
  }

  public wheelSpeedToEngineRpm(speedMs: number, gear: number): number {
    if (gear <= 0) return this.rpm;
    const spec = this.profile.transmissions[this.transmission];
    const totalRatio = spec.gears[gear - 1] * spec.finalDrive;
    const wheelRps = speedMs / (2 * Math.PI * this.profile.wheelRadiusM);
    return wheelRps * totalRatio * 60;
  }

  public step(dtRaw: number, driverInput: DriverInput): DrivetrainSnapshot {
    const dt = Math.min(0.05, Math.max(0.001, dtRaw));

    // Engine died / switched off mid-run → drop back to the ready state
    if (this.lifecycle !== 'running' && this.isDynoRunActive()) {
      this.endDynoMeasurement('aborted');
      this.dynoPhase = 'ready';
      this.gear = 0;
    }
    // Settle → pull transition happens before pedals are decided so the first pull frame is WOT
    if (this.dynoPhase === 'settle' && this.dynoTimer <= 0) this.dynoPhase = 'pull';
    // During a dyno run the operator script owns the pedals
    const dynoRun = this.isDynoRunActive();
    const input: DriverInput = dynoRun
      ? {
          throttle: this.dynoPhase === 'pull' ? 1 : this.dynoPhase === 'settle' ? 0.32 : 0,
          brake: 0,
          clutch: 0,
        }
      : driverInput;
    const events = this.pendingEvents;
    this.pendingEvents = [];

    const p = this.profile;
    const spec = p.transmissions[this.transmission];

    if (this.shiftCutTimer > 0) this.shiftCutTimer = Math.max(0, this.shiftCutTimer - dt);
    if (this.autoBlipTimer > 0) this.autoBlipTimer = Math.max(0, this.autoBlipTimer - dt);
    if (this.bovCooldown > 0) this.bovCooldown = Math.max(0, this.bovCooldown - dt);
    if (this.manualAutoClutchTimer > 0) {
      this.manualAutoClutchTimer = Math.max(0, this.manualAutoClutchTimer - dt);
    }
    if (this.noticeTimer > 0) {
      this.noticeTimer -= dt;
      if (this.noticeTimer <= 0) this.notice = null;
    }
    this.lastClutchPedal = input.clutch;
    const friction = this.frictionClutch;

    // Track recent peak throttle over ~350ms so smooth keyboard pedal release reliably triggers BOV & overrun
    if (input.throttle > this.recentPeakThrottle) {
      this.recentPeakThrottle = input.throttle;
    } else {
      this.recentPeakThrottle = Math.max(input.throttle, this.recentPeakThrottle - 2.6 * dt);
    }

    const wheelMatchedRpm = this.gear > 0 ? this.wheelSpeedToEngineRpm(this.speedMs, this.gear) : 0;
    let isLaunchSlip = false;
    let launchBiteFloorRpm = p.idleRpm;

    let clutchDisengage = 0;
    if (this.gear === 0) {
      clutchDisengage = 1;
      this.launchBite = 0;
      this.clutchLocked = false;
    } else if (friction) {
      // No assist: the pedal alone sets clutch capacity (see stepFrictionClutch)
      clutchDisengage = input.clutch;
      this.launchBite = 1;
    } else if (this.transmission === 'manual') {
      clutchDisengage = Math.max(input.clutch, this.manualAutoClutchTimer > 0 ? 0.92 : 0);
      if (this.gear === 1 && clutchDisengage < 0.8 && wheelMatchedRpm < this.rpm - 120) {
        if (input.throttle < 0.05 && this.speedMs < 1.2) {
          clutchDisengage = 0.96;
          this.launchBite = 0;
        } else {
          this.launchBite = Math.min(1, this.launchBite + dt / 0.34);
          isLaunchSlip = this.launchBite < 0.98;
          launchBiteFloorRpm = p.idleRpm + 550 + input.throttle * 1250;
        }
      } else {
        this.launchBite = 1;
      }
    } else {
      // Crisp ~0.32s wet-clutch bite in 1st gear (no 1-second CVT plateau, no 630 RPM stall)
      if (this.gear === 1 && wheelMatchedRpm < this.rpm - 100 && this.speedMs < 7.5) {
        if (input.throttle < 0.05 && this.speedMs < 1.5) {
          clutchDisengage = 0.98;
          this.launchBite = 0;
        } else {
          this.launchBite = Math.min(1, this.launchBite + dt / 0.32);
          isLaunchSlip = this.launchBite < 0.98;
          launchBiteFloorRpm = p.idleRpm + 700 + input.throttle * 1250; // ~2,100-2,800 RPM bite point
          clutchDisengage = Math.max(0.06, 0.35 * (1 - this.launchBite));
        }
      } else {
        this.launchBite = 1;
      }
      if (this.shiftCutTimer > 0) {
        clutchDisengage = Math.max(clutchDisengage, 0.22);
      }
    }

    let effectiveThrottle = input.throttle;
    let torqueNm = 0;
    let load = 0;

    if (this.lifecycle === 'off') {
      this.rpm = Math.max(0, this.rpm - 3200 * dt);
      this.speedMs = Math.max(0, this.speedMs - (1.8 + input.brake * 16) * dt);
      this.boostBar = Math.max(0, this.boostBar - 6 * dt);
      this.sparkCut = false;
      this.exhaustHeat = Math.max(0.05, this.exhaustHeat - 0.04 * dt);
    } else if (this.lifecycle === 'cranking') {
      this.crankTimer -= dt;
      this.rpm = 280 + Math.sin(this.crankTimer * 52) * 32;
      if (this.crankTimer <= 0) {
        this.lifecycle = 'running';
        this.startFlareTimer = 0.65;
        this.rpm = p.idleRpm + 120;
        events.push({ type: 'engine_fire', intensity: 1.0 });
      }
    } else {
      if (this.startFlareTimer > 0) {
        this.startFlareTimer = Math.max(0, this.startFlareTimer - dt);
        const flareTarget = 0.28 * (this.startFlareTimer / 0.65);
        effectiveThrottle = Math.max(effectiveThrottle, flareTarget);
      }

      if (this.autoBlipTimer > 0) {
        effectiveThrottle = Math.max(effectiveThrottle, 0.58 * this.autoBlipStrength);
      }

      const idleError = p.idleRpm - this.rpm;
      const idleBaseFeedforward = 0.095;
      // Slow integral trim (only while idling off-throttle) removes the proportional loop's droop
      if (input.throttle < 0.02 && Math.abs(idleError) < 400) {
        this.idleTrim = Math.min(0.2, Math.max(-0.05, this.idleTrim + (idleError / 420) * 0.5 * dt));
      }
      const idleAssist =
        idleError > -60
          ? Math.min(0.34, Math.max(0, idleBaseFeedforward + this.idleTrim + (idleError / 420) * 0.28))
          : 0;
      // ECU anti-stall: extra idle air when a clutch engagement drags the engine below idle
      const antiStall = friction && this.gear > 0 ? Math.min(0.45, Math.max(0, (idleError - 30) / 320) * 0.45) : 0;
      const totalThrottle = Math.min(1, Math.max(effectiveThrottle, idleAssist + antiStall));

      // Rev limiter. Stationary + no load (neutral / clutch in) → the lower stationary limit.
      const stationary = this.speedMs < 0.8 && (this.gear === 0 || clutchDisengage > 0.5);
      this.limitRpm = stationary && p.limiter.stationaryRpm ? p.limiter.stationaryRpm : p.limiterCutRpm;
      if (p.limiter.type === 'fuel-progressive') {
        // Cylinder-selective injector cut ramps in over the window below the limit
        const w = Math.max(1, p.limiter.windowRpm);
        this.limiterCut = Math.min(1, Math.max(0, (this.rpm - (this.limitRpm - w)) / w));
        this.sparkCut = this.limiterCut >= 0.5;
      } else {
        const hysteresis = p.limiterCutRpm - p.limiterResumeRpm;
        if (this.rpm >= this.limitRpm) this.sparkCut = true;
        else if (this.rpm <= this.limitRpm - hysteresis) this.sparkCut = false;
        this.limiterCut = this.sparkCut ? 1 : 0;
      }

      const isSparkCut = (p.limiter.type === 'ignition-hard' && this.sparkCut) || this.shiftCutTimer > 0;

      // Turbo Boost Spool & BOV / No-BOV STUTUTU Compressor Surge model
      if (p.turboStyle !== 'none') {
        const isBigSingle = p.turboStyle === 'single-surge';
        const spoolStartRpm = isBigSingle ? 2500 : 1800;
        const spoolSpanRpm = isBigSingle ? 2900 : 3600;
        const rpmSpoolFactor = Math.min(1, Math.max(0, (this.rpm - spoolStartRpm) / spoolSpanRpm));
        // Big single 2JZ builds lively boost even on sharp Neutral revs so users can hear STUTUTU anytime!
        const inGearLoadBonus = this.gear > 0 ? 1.0 : isBigSingle ? 0.78 : 0.58;
        const targetBoost = isSparkCut
          ? this.boostBar * 0.65
          : p.maxBoostBar *
            Math.pow(rpmSpoolFactor, isBigSingle ? 1.25 : 1.0) *
            Math.pow(effectiveThrottle, 1.05) *
            inGearLoadBonus;

        const spoolRate = targetBoost > this.boostBar ? (isBigSingle ? 4.4 : 5.2) : 9.2;
        this.boostBar += (targetBoost - this.boostBar) * Math.min(1, dt * spoolRate);

        const liftThresholdBoost = isBigSingle ? 0.32 : 0.55;
        if (
          this.recentPeakThrottle > 0.38 &&
          input.throttle < 0.08 &&
          this.boostBar > liftThresholdBoost &&
          this.bovCooldown <= 0
        ) {
          // Recirculating diverter valves return the charge to the intake silently: no event
          if (p.turboStyle !== 'twin-recirc') {
            events.push({
              type: isBigSingle ? 'compressor_surge' : 'bov_flutter',
              intensity: Math.min(1, Math.max(0.35, this.boostBar / p.maxBoostBar)),
            });
          }
          this.bovCooldown = isBigSingle ? 0.52 : 0.45;
          this.recentPeakThrottle = 0;
        }
      } else {
        this.boostBar = 0;
      }

      // Below idle an engine runs out of torque fast; only the pedal-clutch mode can get there
      const lugScale = friction
        ? Math.min(1, Math.max(0, (this.rpm - 0.3 * p.idleRpm) / (0.35 * p.idleRpm)))
        : 1;
      const maxTorque = sampleMaxTorqueNm(p, this.rpm) * lugScale;
      const pumpingFrictionNm =
        (p.layout === 'v12' ? 28 : p.layout === 'v10' ? 26 : p.layout === 'v8-hotv' ? 24 : 18) +
        (this.rpm / p.redlineRpm) * (p.layout === 'v12' ? 115 : p.layout === 'v10' ? 105 : p.layout === 'v8-hotv' ? 96 : 78);
      const fuelCutScale = p.limiter.type === 'fuel-progressive' ? 1 - this.limiterCut : 1;
      // Pedal-clutch mode: at low RPM a small throttle opening already fills the cylinders,
      // so torque rises steeply with pedal (what makes a light-throttle pull-away possible)
      const torqueThrottle = friction
        ? Math.pow(totalThrottle, Math.min(1, Math.max(0.4, this.rpm / (0.55 * p.redlineRpm))))
        : totalThrottle;
      const combustionTorque = isSparkCut ? 0 : maxTorque * torqueThrottle * fuelCutScale;
      const netEngineTorque = combustionTorque - pumpingFrictionNm * (1 - totalThrottle * 0.35);

      torqueNm = Math.max(0, combustionTorque);
      load = isSparkCut
        ? -0.35
        : Math.max(-1, Math.min(1, (combustionTorque - pumpingFrictionNm * 0.45) / Math.max(1, maxTorque)));

      // Overrun exhaust burbles (only on high-RPM throttle lift with hot exhaust)
      if (
        this.recentPeakThrottle > 0.42 &&
        input.throttle < 0.08 &&
        this.rpm > 4400 &&
        this.exhaustHeat > 0.32 &&
        this.overrunWindowTimer <= 0
      ) {
        this.overrunWindowTimer = 0.75 + this.exhaustHeat * 0.45;
        this.nextPopCountdown = 0.09 + Math.random() * 0.09;
        this.recentPeakThrottle = 0;
      }
      if (input.throttle > 0.15 || this.rpm < 3000) {
        this.overrunWindowTimer = 0;
      }
      if (this.overrunWindowTimer > 0) {
        this.overrunWindowTimer -= dt;
        this.nextPopCountdown -= dt;
        if (this.nextPopCountdown <= 0) {
          const popIntensity = Math.min(
            1,
            (this.rpm / p.redlineRpm) * (0.4 + this.exhaustHeat * 0.55) * (0.65 + Math.random() * 0.35)
          );
          events.push({ type: 'overrun_pop', intensity: popIntensity });
          this.nextPopCountdown = 0.11 + Math.random() * 0.21;
        }
      }

      const heatTarget = Math.min(1, 0.2 + (this.rpm / p.redlineRpm) * 0.45 + Math.max(0, load) * 0.45);
      this.exhaustHeat += (heatTarget - this.exhaustHeat) * (heatTarget > this.exhaustHeat ? 0.45 : 0.12) * dt;

      const airDensity = 1.225;
      const aeroDragN = 0.5 * airDensity * p.dragAreaCdA * this.speedMs * this.speedMs;
      const rollingN = this.speedMs > 0.05 ? p.rollingCoeff * p.vehicleMassKg * 9.81 : 0;
      const brakeForceN = input.brake * p.vehicleMassKg * 12.6;

      const clutchCoupling = 1 - clutchDisengage;

      if (dynoRun) {
        this.stepDynoRollers(dt, isSparkCut || this.sparkCut); // pull ends when the limiter engages (either type)
      } else if (friction && this.gear > 0) {
        this.stepFrictionClutch(dt, netEngineTorque, input.clutch, input.brake);
      } else if (this.gear === 0 || clutchCoupling < 0.05) {
        const angularAccel = netEngineTorque / p.flywheelInertia;
        this.rpm += ((angularAccel * 60) / (2 * Math.PI)) * dt;

        const decel = (aeroDragN + rollingN + brakeForceN) / p.vehicleMassKg;
        this.speedMs = Math.max(0, this.speedMs - decel * dt);
      } else {
        const totalRatio = spec.gears[this.gear - 1] * spec.finalDrive;
        const wheelTorque = netEngineTorque * totalRatio * p.drivetrainEfficiency;
        const driveForceN = wheelTorque / p.wheelRadiusM;

        const effectiveMass =
          p.vehicleMassKg +
          (p.flywheelInertia * totalRatio * totalRatio) / (p.wheelRadiusM * p.wheelRadiusM);

        const netForceN = driveForceN * clutchCoupling - aeroDragN - rollingN - brakeForceN;
        this.speedMs = Math.max(0, this.speedMs + (netForceN / effectiveMass) * dt);

        const gearTargetRpm = this.wheelSpeedToEngineRpm(this.speedMs, this.gear);

        if (isLaunchSlip) {
          // Smooth continuous blend from clutch bite point into locked wheel RPM (zero step jump!)
          const blendedFloor =
            launchBiteFloorRpm * (1 - this.launchBite) + gearTargetRpm * this.launchBite;
          const targetRpm = Math.max(gearTargetRpm, blendedFloor);
          const pullRate = 1 - Math.exp(-(6 + this.launchBite * 12) * dt);
          this.rpm += (targetRpm - this.rpm) * pullRate;
        } else if (clutchCoupling > 0.92) {
          this.rpm = Math.max(p.idleRpm * 0.85, gearTargetRpm);
        } else {
          const freeAccelRpm = ((netEngineTorque / p.flywheelInertia) * 60) / (2 * Math.PI);
          const freeRpm = this.rpm + freeAccelRpm * dt;
          const pullRate = 1 - Math.exp(-11 * clutchCoupling * dt);
          this.rpm = freeRpm + (gearTargetRpm - freeRpm) * pullRate;
        }
      }

      if (friction) {
        // Dragged below the speed where it can keep firing → stall
        if (this.rpm < Math.min(500, p.idleRpm * 0.5)) this.stall();
      } else if (this.rpm < 600) {
        this.rpm = 600 + (p.idleRpm - 600) * Math.min(1, dt * 8);
      }
      const rpmCeiling = Math.max(p.redlineRpm, p.limiterCutRpm) + 260; // LFA: limiter sits above redline
      if (this.rpm > rpmCeiling) {
        this.rpm = rpmCeiling;
      }
    }

    const degPerSec = (this.rpm / 60) * 360;
    this.crankAngleDeg = (this.crankAngleDeg + degPerSec * dt) % 720;

    // Intake / Boost telemetry label
    let intakeStageLabel = p.isTwinTurbo ? '0.00 bar' : 'Closed';
    if (this.lifecycle === 'running') {
      if (p.isTwinTurbo) {
        intakeStageLabel = `${this.boostBar.toFixed(2)} bar`;
        if (p.sequentialTurboRpm) {
          // Same staging rule as the physics model: secondary joins above the switch RPM under load
          const twin = this.rpm >= p.sequentialTurboRpm && effectiveThrottle > 0.6;
          intakeStageLabel += twin ? ' · Twin' : ' · Primary';
        }
      } else if (p.layout === 'v12') {
        // Sliding intake tracts: same schedule the physics audio model uses
        const tractIn = variableTractLengthIn(p.id, this.rpm);
        if (tractIn !== null) {
          const table = [variableTractLengthIn(p.id, 0) ?? tractIn, variableTractLengthIn(p.id, 20000) ?? tractIn];
          const stage = tractIn >= table[0] - 0.05 ? 'Long' : tractIn <= table[1] + 0.05 ? 'Short' : 'Sliding';
          intakeStageLabel = `${stage} · ${Math.round(tractIn * 25.4)} mm`;
        } else {
          intakeStageLabel = 'Fixed Tract';
        }
      } else {
        if (this.rpm >= 5200 && effectiveThrottle > 0.25) {
          intakeStageLabel = 'Stage 2 Open';
        } else if (this.rpm >= 3000 && effectiveThrottle > 0.15) {
          intakeStageLabel = 'Stage 1 Open';
        }
      }
    }

    return {
      engineId: p.id,
      profile: p,
      lifecycle: this.lifecycle,
      rpm: this.rpm,
      speedKmh: this.speedMs * 3.6,
      gear: this.gear,
      transmission: this.transmission,
      throttle: input.throttle,
      effectiveThrottle,
      brake: input.brake,
      clutch: clutchDisengage,
      load,
      torqueNm,
      powerHp: rpmToHorsepower(this.rpm, torqueNm),
      boostBar: this.boostBar,
      sparkCut: this.sparkCut || this.shiftCutTimer > 0,
      limiterCut: this.lifecycle === 'running' ? this.limiterCut : 0,
      limitRpm: this.limitRpm || p.limiterCutRpm,
      shiftCut: this.shiftCutTimer > 0,
      autoClutch: this.autoClutch,
      stalled: this.stalled,
      notice: this.notice,
      intakeStageLabel,
      crankAngleDeg: this.crankAngleDeg,
      exhaustHeat: this.exhaustHeat,
      dyno: this.takeDynoState(),
      events,
    };
  }
}
