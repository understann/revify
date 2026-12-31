import { EngineId, EngineProfile, ExhaustPipeId } from '../sim/specs';

/**
 * Geometry and flow parameters for the engine-sim style physics audio model
 * (public/worklets/engine-sim-processor.js). Units follow engine-sim's scripts:
 * flow-bench CFM @ 28" H2O vs valve lift (thou), carb-style CFM for throttle/runner/outlet,
 * inches for pipe lengths, cc for runner volumes.
 */
export interface PhysicsEngineSpec {
  boreMm: number;
  strokeMm: number;
  rodMm: number;
  compressionRatio: number;
  fluidSteps: number;
  fuelMaxEfficiency: number;
  head: {
    intakeFlow: [number, number][];
    exhaustFlow: [number, number][];
  };
  cam: {
    intakeDur50: number;
    exhaustDur50: number;
    intakeLiftThou: number;
    exhaustLiftThou: number;
    gamma: number;
    intakeCentreDeg: number; // crank degrees after overlap TDC (performance phasing)
    exhaustCentreDeg: number; // crank degrees before overlap TDC (performance phasing)
    idleIntakeCentreDeg?: number; // VVT idle phasing (less overlap); omit for fixed cams
    idleExhaustCentreDeg?: number;
  };
  intake: {
    plenumL: number;
    plenumAreaCm2: number;
    intakeFlowCfm: number;
    runnerFlowCfm: number;
    runnerLengthIn: number;
    runnerAreaIn2: number;
    headRunnerCc: number;
    idlePlate: number;
    velocityDecay: number;
    /** Individual throttle bodies: plates in each runner, plenum = unthrottled airbox. */
    itb?: boolean;
    /** Variable-length (sliding) intake tracts: [rpm, length in] schedule; overrides runnerLengthIn. */
    variableRunner?: { table: [number, number][]; actuatorTauS?: number };
    /** Model each tract's air column as an inertial slug (Helmholtz ram tuning). */
    inertialRunner?: boolean;
    /** Tract pressure-loss coefficient for inertial runners (default 1.6). */
    runnerLossZeta?: number;
  };
  exhaustRunner: {
    areaIn2: number;
    headRunnerCc: number;
    primaryLengthIn: number;
  };
  exhaust: {
    lengthIn: number;
    collectorDiaIn: number;
    outletFlowCfm: number;
    primaryFlowCfm: number;
    audioVolume: number;
    velocityDecay: number;
  };
  exhaustSystemCount: number;
  cylinders: { tdcDeg: number; exhaust: number; headerLenIn: number; soundAttenuation: number }[];
  timing: [number, number][]; // [rpm, deg BTDC]
  /** hfGain/airNoise/jitter: engine-sim synth params; refLevelDb: measured WOT RMS after the IR (dB re int16 FS). */
  synth: { hfGain: number; airNoise: number; jitter: number; refLevelDb: number };
  turbo: TurboSpec | null;
  /** Rev limiter (from the car profile): cut type, progressive window and hard-cut hysteresis. */
  limiter?: { type: 'fuel-progressive' | 'ignition-hard'; windowRpm: number; hysteresisRpm: number };
  /** Intake-mouth monopole (dQ/dt of airbox inflow). Ignored on turbo engines. */
  induction?: { gain: number; flowRefMolS: number; lowpassHz?: number; rushGain?: number };
}

/** Lumped turbocharger (turbine + shaft + Greitzer compressor/charge-pipe) — see the worklet. */
export interface TurboSpec {
  inertia: number; // shaft polar moment, kg·m²
  maxShaftRpm: number;
  maxBoostBar: number; // compressor pressure rise at peak Ψ and max shaft speed
  targetBoostBar: number; // wastegate set-point (gauge)
  chokeFlowKgS: number; // compressor flow scale at max speed
  inducerAreaM2: number;
  ductLengthM: number; // compressor duct (air inertia)
  chargeVolumeL: number; // charge pipe + intercooler volume (surge plenum)
  compressorEfficiency: number;
  turbineEfficiency: number;
  turbineFlowCfm: number; // turbine nozzle (A/R) as an orifice
  wastegateFlowCfm: number;
  blades: number; // compressor full blades (whine = shaft rps × blades)
  surgeW?: number; // Moore–Greitzer W: surge line at φ = 2W of the choke flow (default 0.2)
  soundGain: number;
  /** Level of the lift-off surge flutter only (chuff + thump); default 1. */
  flutterGain?: number;
  /** Optional per-component turbo sound gains (whine, whoosh, chuff, thump, hiss). */
  soundMix?: Partial<Record<'whine' | 'whoosh' | 'chuff' | 'thump' | 'hiss', number>>;
  /** null = no valve (compressor surges on lift). recirculating = OEM diverter back into the intake (quiet). */
  bov: { flowCfm: number; openBar: number; recirculating?: boolean } | null;
}

type BaseSpec = Omit<PhysicsEngineSpec, 'cylinders' | 'exhaustSystemCount'> & {
  headerSpacingIn: number;
  exhaustSystemFor: (bank: 'left' | 'right', bankIndex: number) => number;
  exhaustSystemCount: number;
};

const NA_TIMING: [number, number][] = [
  [0, 14],
  [1000, 14],
  [2000, 20],
  [3000, 26],
  [4000, 30],
  [6000, 36],
  [9000, 40],
  [11000, 40],
];

const BASE: Record<EngineId, BaseSpec> = {
  // Porsche 992 GT3 — 3,996 cc boxer-6, 102 × 81.5 mm, 13.3:1, six individual throttle bodies, 9,000 RPM
  'porsche-gt3': {
    boreMm: 102,
    strokeMm: 81.5,
    rodMm: 129, // GT3 family titanium rods 127.9–130 mm
    compressionRatio: 13.3,
    fluidSteps: 2,
    fuelMaxEfficiency: 0.975, // fitted with per-cylinder injection (air-only intake)
    // Breathing (cams, runners, headers) fitted so the physics dyno matches the published curve (RMS err 1.5%)
    head: {
      intakeFlow: [[0, 0], [50, 62], [100, 118], [150, 172], [200, 222], [250, 262], [300, 292], [350, 312], [400, 324], [450, 330], [550, 334]],
      exhaustFlow: [[0, 0], [50, 46], [100, 92], [150, 138], [200, 180], [250, 214], [300, 238], [350, 252], [400, 260], [500, 264]],
    },
    // Valve lift 12.7 mm intake / 11.1 mm exhaust (GT3 data)
    cam: { intakeDur50: 232, exhaustDur50: 226, intakeLiftThou: 500, exhaustLiftThou: 437, gamma: 0.8, intakeCentreDeg: 104, exhaustCentreDeg: 110, idleIntakeCentreDeg: 130, idleExhaustCentreDeg: 126 },
    // ITBs: each runner has its own plate; the 'plenum' is the open carbon airbox above them
    intake: { plenumL: 8, plenumAreaCm2: 80, intakeFlowCfm: 1500, runnerFlowCfm: 460, runnerLengthIn: 8.8, runnerAreaIn2: 3.6, headRunnerCc: 150, idlePlate: 0.99815, velocityDecay: 0.5, itb: true },
    exhaustRunner: { areaIn2: 2.4, headRunnerCc: 60, primaryLengthIn: 40 },
    exhaust: { lengthIn: 90, collectorDiaIn: 2.75, outletFlowCfm: 1400, primaryFlowCfm: 520, audioVolume: 0.2, velocityDecay: 1 },
    headerSpacingIn: 0.6,
    exhaustSystemCount: 2,
    exhaustSystemFor: (bank) => (bank === 'left' ? 0 : 1),
    timing: NA_TIMING,
    synth: { hfGain: 0.01, airNoise: 1.0, jitter: 0.3, refLevelDb: 123.7 },
    induction: { gain: 0.58, flowRefMolS: 17 }, // ITB/airbox howl ≈ −19 dBFS at WOT
    turbo: null,
  },
  // Ferrari 12Cilindri (F140HD) — 6,496 cc 65° V12, 94 × 78 mm, 13.5:1, 55°/65° firing, 9,500 RPM
  'ferrari-12cilindri': {
    boreMm: 94,
    strokeMm: 78,
    rodMm: 137, // Ferrari V12 rod (137 mm c/c)
    compressionRatio: 13.5,
    fluidSteps: 1,
    fuelMaxEfficiency: 0.972, // fitted with per-cylinder injection (air-only intake)
    // Port flow, cams, headers and the sliding-tract schedule fitted to the published curve on the physics dyno (RMS err 3.8%)
    head: {
      intakeFlow: [[0, 0], [50, 57], [100, 110], [150, 160], [200, 207], [250, 245], [300, 274], [350, 292], [400, 302], [500, 307]],
      exhaustFlow: [[0, 0], [50, 43], [100, 85], [150, 128], [200, 167], [250, 198], [300, 221], [350, 235], [400, 244], [500, 247]],
    },
    cam: { intakeDur50: 250, exhaustDur50: 244, intakeLiftThou: 520, exhaustLiftThou: 490, gamma: 0.8, intakeCentreDeg: 106, exhaustCentreDeg: 110, idleIntakeCentreDeg: 130, idleExhaustCentreDeg: 126 },
    intake: { plenumL: 2.4, plenumAreaCm2: 50, intakeFlowCfm: 1900, runnerFlowCfm: 430, runnerLengthIn: 14.6, runnerAreaIn2: 3.2, headRunnerCc: 130, idlePlate: 0.9946, velocityDecay: 0.5,
      // Variable-length (sliding) tracts: inertial air columns, long for low-RPM ram tuning, sliding
      // continuously to short for top-end power. Schedule found by maximising torque on the physics dyno.
      inertialRunner: true, runnerLossZeta: 4,
      variableRunner: { table: [[0, 14.6], [5100, 14.6], [8525, 7], [11000, 7]], actuatorTauS: 0.3 },
    },
    exhaustRunner: { areaIn2: 2.1, headRunnerCc: 55, primaryLengthIn: 37 },
    exhaust: { lengthIn: 100, collectorDiaIn: 2.75, outletFlowCfm: 1600, primaryFlowCfm: 480, audioVolume: 0.2, velocityDecay: 1 },
    headerSpacingIn: 0.5,
    exhaustSystemCount: 2,
    exhaustSystemFor: (bank) => (bank === 'left' ? 0 : 1),
    timing: NA_TIMING,
    synth: { hfGain: 0.012, airNoise: 1.0, jitter: 0.25, refLevelDb: 115.3 },
    induction: { gain: 0.68, flowRefMolS: 29 }, // front-engine intake ≈ −23 dBFS at WOT
    turbo: null,
  },
  // Lamborghini Temerario (L411) — 3,995 cc twin-turbo flat-plane 90° V8, 90 × 78.5 mm, 9.3:1,
  // 2.5 bar absolute boost, 10,000 RPM (Lamborghini technical data). Rod length is an estimate.
  'lambo-temerario': {
    boreMm: 90,
    strokeMm: 78.5,
    rodMm: 138,
    compressionRatio: 9.3,
    fluidSteps: 2,
    fuelMaxEfficiency: 0.962, // fitted with per-cylinder injection (air-only intake)
    // Port flow and cams fitted to the published 730 Nm / 800 CV curve on the physics dyno (RMS err 1.8%)
    head: {
      intakeFlow: [[0, 0], [50, 42], [100, 82], [150, 120], [200, 155], [250, 182], [300, 203], [350, 215], [400, 220], [500, 223]],
      exhaustFlow: [[0, 0], [50, 32], [100, 64], [150, 96], [200, 126], [250, 149], [300, 165], [350, 175], [400, 181], [500, 184]],
    },
    cam: { intakeDur50: 216, exhaustDur50: 212, intakeLiftThou: 510, exhaustLiftThou: 470, gamma: 0.8, intakeCentreDeg: 108, exhaustCentreDeg: 112, idleIntakeCentreDeg: 122, idleExhaustCentreDeg: 120 },
    intake: { plenumL: 3.0, plenumAreaCm2: 50, intakeFlowCfm: 2000, runnerFlowCfm: 420, runnerLengthIn: 16, runnerAreaIn2: 3.0, headRunnerCc: 130, idlePlate: 0.9992, velocityDecay: 0.5 },
    exhaustRunner: { areaIn2: 2.2, headRunnerCc: 55, primaryLengthIn: 18 },
    exhaust: { lengthIn: 80, collectorDiaIn: 3.0, outletFlowCfm: 1300, primaryFlowCfm: 460, audioVolume: 0.2, velocityDecay: 1 },
    headerSpacingIn: 0.5,
    // Both hot-V turbos feed one merged system with a single central exit
    exhaustSystemCount: 1,
    exhaustSystemFor: () => 0,
    timing: [[0, 12], [1000, 12], [2000, 16], [4000, 20], [6000, 23], [10000, 26], [11000, 26]],
    synth: { hfGain: 0.01, airNoise: 1.0, jitter: 0.25, refLevelDb: 129.8 },
    // Twin hot-V turbos modelled as one equivalent unit, with factory recirculating diverter valves
    turbo: {
      inertia: 5e-5,
      maxShaftRpm: 170000,
      maxBoostBar: 2.7,
      targetBoostBar: 1.5, // 2.5 bar absolute
      chokeFlowKgS: 1.0,
      surgeW: 0.175,
      inducerAreaM2: 0.0045,
      ductLengthM: 0.5,
      chargeVolumeL: 6,
      compressorEfficiency: 0.76,
      turbineEfficiency: 0.72,
      turbineFlowCfm: 380,
      wastegateFlowCfm: 700,
      blades: 6,
      soundGain: 1,
      bov: { flowCfm: 350, openBar: 0.35, recirculating: true },
    },
  },
  // Toyota 2JZ-GTE — based directly on engine-sim's 03_2jz.mr (head flow, cam, runners, exhaust)
  'supra-2jz': {
    boreMm: 86,
    strokeMm: 86,
    rodMm: 142,
    compressionRatio: 8.5,
    fluidSteps: 2,
    fuelMaxEfficiency: 0.97, // fitted with per-cylinder injection (air-only intake)
    // engine-sim 2JZ head kept as-is; cams + boost + turbine fitted to the build's curve (RMS err 5.4%)
    head: {
      intakeFlow: [[0, 0], [50, 58], [100, 103], [150, 156], [200, 214], [250, 249], [300, 268], [350, 280], [400, 280], [450, 281]],
      exhaustFlow: [[0, 0], [50, 37], [100, 72], [150, 113], [200, 160], [250, 196], [300, 222], [350, 235], [400, 245], [450, 246]],
    },
    // engine-sim's 2JZ uses a 232° Comp Cams lobe; this build runs ~220° @ .050" (fitted)
    cam: { intakeDur50: 220, exhaustDur50: 222, intakeLiftThou: 340, exhaustLiftThou: 340, gamma: 0.75, intakeCentreDeg: 112, exhaustCentreDeg: 114 },
    intake: { plenumL: 1.0, plenumAreaCm2: 10, intakeFlowCfm: 900, runnerFlowCfm: 200, runnerLengthIn: 40, runnerAreaIn2: 1.9 * 1.9, headRunnerCc: 149.6, idlePlate: 0.99281, velocityDecay: 0.5 },
    exhaustRunner: { areaIn2: 1.25 * 1.25, headRunnerCc: 50, primaryLengthIn: 40 },
    exhaust: { lengthIn: 100, collectorDiaIn: 2.0, outletFlowCfm: 1000, primaryFlowCfm: 400, audioVolume: 0.2, velocityDecay: 1 },
    headerSpacingIn: 0.5,
    exhaustSystemCount: 2,
    exhaustSystemFor: (_bank, bankIndex) => (bankIndex < 3 ? 0 : 1),
    timing: [[0, 12], [1000, 12], [2000, 20], [3000, 26], [4000, 30], [5000, 34], [6000, 38], [7000, 38], [9000, 38]],
    synth: { hfGain: 0.01, airNoise: 1.0, jitter: 0.23, refLevelDb: 131 },
    // Big single turbo, no blow-off valve: lifting at boost surges the compressor (STUTUTU)
    turbo: {
      inertia: 8e-5,
      maxShaftRpm: 120000,
      maxBoostBar: 4.0,
      targetBoostBar: 1.6, // with engine-sim's real 2JZ head, 1.6 bar makes the 820 Nm / 850 PS build
      chokeFlowKgS: 0.8,
      surgeW: 0.175,
      inducerAreaM2: 0.00342,
      ductLengthM: 0.7,
      chargeVolumeL: 7,
      compressorEfficiency: 0.74,
      turbineEfficiency: 0.7,
      turbineFlowCfm: 310,
      wastegateFlowCfm: 600,
      blades: 7,
      soundGain: 1,
      flutterGain: 0.55, // first lift-off chuff peaks ≈ −5 to −8 dB at 1.6 bar; later pulses fade
      bov: null,
    },
  },
};

export interface PhysicsPipeSpec {
  impulseResponse: string;
  /** IR scale (engine-sim style int16 × volume), normalised so every IR has the same energy (L2). */
  irVolume: number;
  outletFlowScale: number;
  audioVolumeScale: number;
  /** Loudness of the system relative to the Akrapovič, applied after the compressor so it isn't squashed. */
  outputTrimDb: number;
}

/**
 * Exhaust choices map onto engine-sim's impulse-response library + outlet restriction.
 * Raw IR energies differ by up to 7.6 dB (minimal_muffling_03 is the quietest file), which
 * inverted the loudness order, so irVolume equalises them and outputTrimDb sets the order:
 * factory < H-pipe < Akrapovič < Kline < Novitec straight-pipe.
 */
export const PHYSICS_PIPES: Record<ExhaustPipeId, PhysicsPipeSpec> = {
  'oem-stainless': { impulseResponse: 'mild_exhaust.wav', irVolume: 0.0075, outletFlowScale: 0.85, audioVolumeScale: 1, outputTrimDb: -3 },
  'hpipe-touring': { impulseResponse: 'mild_exhaust_reverb.wav', irVolume: 0.01, outletFlowScale: 1.0, audioVolumeScale: 1, outputTrimDb: -1.5 },
  'akrapovic-ti': { impulseResponse: 'minimal_muffling_01.wav', irVolume: 0.00813, outletFlowScale: 1.15, audioVolumeScale: 1, outputTrimDb: 0 },
  'kline-inconel': { impulseResponse: 'minimal_muffling_02.wav', irVolume: 0.01109, outletFlowScale: 1.25, audioVolumeScale: 1, outputTrimDb: 1 },
  'novitec-straight': { impulseResponse: 'minimal_muffling_03.wav', irVolume: 0.01799, outletFlowScale: 1.5, audioVolumeScale: 1, outputTrimDb: 2.5 },
};

/** Intake tract length (in) the physics model targets at this RPM, or null without variable tracts. */
export function variableTractLengthIn(id: EngineId, rpm: number): number | null {
  const table = BASE[id].intake.variableRunner?.table;
  if (!table) return null;
  if (rpm <= table[0][0]) return table[0][1];
  for (let i = 0; i < table.length - 1; i++) {
    const [r0, l0] = table[i];
    const [r1, l1] = table[i + 1];
    if (rpm <= r1) return l0 + ((l1 - l0) * (rpm - r0)) / (r1 - r0);
  }
  return table[table.length - 1][1];
}

export function buildPhysicsSpec(profile: EngineProfile): PhysicsEngineSpec {
  // Deep copy so callers can tweak a spec without mutating the shared base tables
  const { headerSpacingIn, exhaustSystemFor, ...shared } = BASE[profile.id];
  const base = structuredClone(shared);
  // Header primaries get slightly different lengths per bank position (engine-sim `primary_length`)
  const cylinders = profile.cylinders.map((c) => ({
    tdcDeg: c.firingAngle,
    exhaust: exhaustSystemFor(c.bank, c.bankIndex),
    headerLenIn: headerSpacingIn * (c.bankIndex + 1),
    soundAttenuation: 1 - 0.02 * c.bankIndex,
  }));
  const limiter = {
    type: profile.limiter.type,
    windowRpm: profile.limiter.windowRpm,
    hysteresisRpm: profile.limiterCutRpm - profile.limiterResumeRpm,
  };
  return { ...base, cylinders, limiter };
}
