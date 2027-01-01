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
  /** Poppet-valve head flow (piston engines; a rotary uses `rotary` port timing instead). */
  head?: {
    intakeFlow: [number, number][];
    exhaustFlow: [number, number][];
  };
  cam?: {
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
  /** Working chambers. tdcDeg: compression TDC in the 0..720° cycle (chamber phase for a rotary). */
  cylinders: { tdcDeg: number; exhaust: number; headerLenIn: number; soundAttenuation: number; rotor?: number }[];
  rotary?: RotarySpec;
  /** Alternate the cylinder update order each fluid sub-step (removes order-dependent cylinder imbalance). */
  symmetricFlow?: boolean;
  timing: [number, number][]; // [rpm, deg BTDC]
  /** hfGain/airNoise/jitter: engine-sim synth params; refLevelDb: measured WOT RMS after the IR (dB re int16 FS). */
  synth: {
    hfGain: number;
    airNoise: number;
    jitter: number;
    refLevelDb: number;
    /** Optional tone correction applied before the exhaust IR (biquads), e.g. fitted to a reference recording. */
    eq?: { type: 'peak' | 'highshelf' | 'lowshelf'; freqHz: number; gainDb: number; q?: number }[];
  };
  turbo: TurboSpec | null;
  /** Rev limiter (from the car profile): cut type, progressive window and hard-cut hysteresis. */
  limiter?: { type: 'fuel-progressive' | 'ignition-hard'; windowRpm: number; hysteresisRpm: number };
  /** Intake-mouth monopole (dQ/dt of airbox inflow). Ignored on turbo engines. */
  induction?: { gain: number; flowRefMolS: number; lowpassHz?: number; rushGain?: number };
}

/**
 * Wankel rotary geometry and port timing. bore/stroke on the engine spec are a cylindrical
 * equivalent of one working chamber (area × stroke = 3√3·R·e·b) used by the flame and
 * heat-transfer models. Port events are in eccentric-shaft degrees (one stroke = 270°).
 */
export interface RotarySpec {
  rotors: number;
  generatingRadiusMm: number;
  eccentricityMm: number;
  widthMm: number;
  /** Peripheral exhaust port: opens before power BDC, closes after overlap TDC. */
  exhaust: {
    openBbdc: number;
    closeAtdc: number;
    rampDeg: number;
    flowCfm: number;
    /** Open area from apex-seal kinematics over the trochoid (overrides the smoothstep rampDeg). */
    apexSwept?: { widthToLength: number };
  };
  /** Side intake ports: open after overlap TDC, close after intake BDC. openRpm: secondary port valve. */
  intake: { openAtdc: number; closeAbdc: number; rampDeg: number; flowCfm: number; openRpm?: number }[];
  /** Chamber surface/volume relative to the cylindrical equivalent (rotary chambers are long and thin). */
  heatTransferScale?: number;
}

/** Lumped turbocharger (turbine + shaft + Greitzer compressor/charge-pipe) — see the worklet. */
export interface TurboSpec {
  inertia: number; // shaft polar moment, kg·m²
  maxShaftRpm: number;
  maxBoostBar: number; // compressor pressure rise at peak Ψ and max shaft speed
  targetBoostBar: number; // wastegate set-point (gauge)
  /** ECU boost map: [engine rpm, bar gauge] wastegate set-points (overrides targetBoostBar). */
  boostTable?: [number, number][];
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
  /** Sequential twin: secondary joins above switchRpm under load (flow/turbine/inertia × secondaryScale). */
  sequential?: {
    switchRpm: number;
    hysteresisRpm?: number;
    secondaryScale?: number;
    valveTauS?: number;
  };
}

type BaseSpec = Omit<PhysicsEngineSpec, 'cylinders' | 'exhaustSystemCount'> & {
  headerSpacingIn: number;
  /** Per-position exhaust sound attenuation step along a bank (default 0.02; 0 = equal-length headers). */
  soundAttenuationStep?: number;
  /** Extra exhaust path (in) from the right bank to where the banks merge/radiate (bank-to-bank asymmetry). */
  bankPathOffsetIn?: number;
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
  // Honda K20C1 (FL5 Civic Type R) — 1,996 cc inline-4, 86.0 × 85.9 mm, 9.8:1, direct injection,
  // DOHC with dual VTC and exhaust-side VTEC, single mono-scroll turbo (Honda data). Rod length,
  // port flow, cam timing and the boost map are estimates fitted on the physics dyno.
  'honda-fl5': {
    boreMm: 86,
    strokeMm: 85.9,
    rodMm: 139, // K20-family rod length (estimate for the C1)
    compressionRatio: 9.8,
    fluidSteps: 2,
    fuelMaxEfficiency: 0.95,
    head: {
      intakeFlow: [[0, 0], [50, 52], [100, 98], [150, 143], [200, 184], [250, 217], [300, 242], [350, 259], [400, 269], [450, 274], [550, 277]],
      exhaustFlow: [[0, 0], [50, 27.8], [100, 55.5], [150, 82.5], [200, 108], [250, 128.3], [300, 142.5], [350, 151.5], [400, 156], [500, 158.3]],
    },
    // Fitted with the boost map fixed at logged stock values (RMS err 3.1% over 2,000–7,000 RPM)
    cam: { intakeDur50: 228, exhaustDur50: 208, intakeLiftThou: 433, exhaustLiftThou: 394, gamma: 0.8, intakeCentreDeg: 102, exhaustCentreDeg: 102, idleIntakeCentreDeg: 124, idleExhaustCentreDeg: 120 },
    // Single drive-by-wire throttle into a compact plenum; long FWD charge piping lives in the turbo duct
    intake: { plenumL: 2.5, plenumAreaCm2: 30, intakeFlowCfm: 800, runnerFlowCfm: 260, runnerLengthIn: 10, runnerAreaIn2: 2.2, headRunnerCc: 120, idlePlate: 0.9965, velocityDecay: 0.5 },
    // Exhaust manifold cast into the head: very short primaries straight into the turbine
    exhaustRunner: { areaIn2: 1.6, headRunnerCc: 45, primaryLengthIn: 8 },
    exhaust: { lengthIn: 120, collectorDiaIn: 2.75, outletFlowCfm: 1000, primaryFlowCfm: 360, audioVolume: 0.2, velocityDecay: 1 },
    headerSpacingIn: 0,
    soundAttenuationStep: 0,
    exhaustSystemCount: 1,
    exhaustSystemFor: () => 0,
    timing: [[0, 10], [1000, 10], [2000, 13], [3000, 15], [4000, 17], [5000, 20], [6000, 23], [7000, 25], [8000, 25]],
    synth: { hfGain: 0.011, airNoise: 1.0, jitter: 0.25, refLevelDb: 133 },
    turbo: {
      inertia: 4e-5,
      maxShaftRpm: 200000,
      maxBoostBar: 3.0,
      targetBoostBar: 1.6,
      // ECU boost map: ~1.6 bar through the 420 Nm plateau, tapering to ~1.2 bar at the redline
      // (typical of logged stock cars; Honda doesn't publish boost)
      boostTable: [[0, 1.6], [2600, 1.6], [4000, 1.55], [5500, 1.4], [7000, 1.2]],
      chokeFlowKgS: 0.45,
      surgeW: 0.175,
      inducerAreaM2: 0.0016,
      ductLengthM: 1.0,
      chargeVolumeL: 5,
      compressorEfficiency: 0.75,
      turbineEfficiency: 0.7,
      turbineFlowCfm: 160,
      wastegateFlowCfm: 360,
      blades: 6,
      soundGain: 1,
      bov: { flowCfm: 220, openBar: 0.3, recirculating: true },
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
  // Mazda 13B-REW — twin-rotor Wankel, R 105 / e 15 / b 80 mm (2 × 654 cc), 9.0:1, sequential
  // Hitachi HT-12 twin turbos. Port timing from the factory figures (eccentric-shaft degrees).
  'rx7-13b': {
    // Cylindrical equivalent of one working chamber: 100 mm × 83.35 mm = 654.6 cc. Its 50 mm flame
    // radius approximates the twin-plug flame paths (182 mm rotor flank split by leading + trailing plugs)
    boreMm: 100,
    strokeMm: (3 * Math.sqrt(3) * 105 * 15 * 80) / (Math.PI * 50 * 50),
    rodMm: 1000, // unused (sinusoidal chamber volume)
    compressionRatio: 9.0,
    fluidSteps: 2,
    // Ports, turbos and timing fitted on the physics dyno with the smoothstep port (RMS err 9.6%). The
    // apex-swept port lets blowdown reach the overlapping chamber, so mid-range torque now reads 10–17%
    // low (RMS 12.5%); port flow was left unrefitted because that changed the sound more than the port shape.
    fuelMaxEfficiency: 0.9, // rotary combustion efficiency (trailing-side quench)
    rotary: {
      rotors: 2,
      generatingRadiusMm: 105,
      eccentricityMm: 15,
      widthMm: 80,
      // Apex-swept peripheral port: open area from the apex seals crossing a port whose span is fixed by
      // EO/EC (11° of trochoid, 33° shaft ramp). Port outline (stadium, 2:1) is an approximation.
      exhaust: { openBbdc: 75, closeAtdc: 48, rampDeg: 45, flowCfm: 280, apexSwept: { widthToLength: 2 } },
      intake: [
        { openAtdc: 3, closeAbdc: 50, rampDeg: 55, flowCfm: 170 }, // primary
        { openAtdc: 12, closeAbdc: 50, rampDeg: 55, flowCfm: 170, openRpm: 3800 }, // secondary (shutter valve)
      ],
      heatTransferScale: 1.6,
    },
    intake: { plenumL: 3.0, plenumAreaCm2: 40, intakeFlowCfm: 1000, runnerFlowCfm: 400, runnerLengthIn: 14, runnerAreaIn2: 2.6, headRunnerCc: 120, idlePlate: 0.9982, velocityDecay: 0.5 },
    exhaustRunner: { areaIn2: 2.4, headRunnerCc: 90, primaryLengthIn: 10 },
    exhaust: { lengthIn: 110, collectorDiaIn: 2.75, outletFlowCfm: 1000, primaryFlowCfm: 500, audioVolume: 0.2, velocityDecay: 1 },
    headerSpacingIn: 0.5,
    exhaustSystemCount: 1, // both rotors → sequential turbos → one downpipe
    exhaustSystemFor: () => 0,
    // Leading plug, eccentric-shaft degrees BTDC: retarded (ATDC) at idle, boost-retarded at high RPM (fitted, bounded 0–25°)
    timing: [[0, -5], [1000, -5], [1500, 0], [3000, 21], [4500, 25], [6000, 18], [8000, 19], [9000, 19]],
    synth: { hfGain: 0.012, airNoise: 1.0, jitter: 0.25, refLevelDb: 132.5 }, // measured at redline WOT
    turbo: {
      inertia: 3e-5, // small HT-12 primary
      maxShaftRpm: 180000,
      maxBoostBar: 1.8,
      targetBoostBar: 0.77, // ≈ 0.7 bar (10 psi) at the plenum, tapering to ~0.4 bar at 8,000 RPM
      chokeFlowKgS: 0.18, // primary alone; both turbos ×2
      surgeW: 0.175,
      inducerAreaM2: 0.0016,
      ductLengthM: 0.6,
      chargeVolumeL: 6,
      compressorEfficiency: 0.72,
      turbineEfficiency: 0.68,
      turbineFlowCfm: 230,
      wastegateFlowCfm: 400,
      blades: 6,
      soundGain: 1,
      bov: { flowCfm: 250, openBar: 0.3, recirculating: true },
      sequential: { switchRpm: 4500, hysteresisRpm: 500, secondaryScale: 2, valveTauS: 0.12 }, // switchRpm ← profile
    },
  },
  // Lexus LFA 1LR-GUE — 4,805 cc 72° V10, 88.0 × 79.0 mm, 12.0:1, ten ITBs, dual VVT-i, titanium
  // valves and rods, 9,000 RPM redline / 9,500 RPM max (Lexus data). Rod length is an estimate.
  'lexus-lfa': {
    boreMm: 88,
    strokeMm: 79,
    rodMm: 130,
    compressionRatio: 12.0,
    fluidSteps: 1,
    symmetricFlow: true,
    fuelMaxEfficiency: 0.891, // fitted (air-only intake, per-cylinder injection)
    // Head flow, cams, runners and headers fitted on the physics dyno to Lexus's published curve (480 Nm
    // @ 6,800, 560 PS @ 8,700): RMS 1.4 %, within ±2.6 % from 1,000 to 9,500 RPM; valve lifts aren't published
    head: {
      intakeFlow: [[0, 0], [50, 34.6], [100, 66.2], [150, 96.3], [200, 124.1], [250, 146.6], [300, 163.2], [350, 174.5], [400, 181.2], [450, 185], [550, 186.5]],
      exhaustFlow: [[0, 0], [50, 38.8], [100, 77.5], [150, 117.4], [200, 152.8], [250, 181.3], [300, 201.8], [350, 213.2], [400, 220], [500, 223.4]],
    },
    cam: { intakeDur50: 261, exhaustDur50: 230, intakeLiftThou: 470, exhaustLiftThou: 430, gamma: 0.8, intakeCentreDeg: 110, exhaustCentreDeg: 106.5, idleIntakeCentreDeg: 128, idleExhaustCentreDeg: 124 },
    // Ten individual throttle bodies; the 'plenum' is the airbox above them
    intake: { plenumL: 9, plenumAreaCm2: 90, intakeFlowCfm: 1800, runnerFlowCfm: 380, runnerLengthIn: 7, runnerAreaIn2: 2.9, headRunnerCc: 120, idlePlate: 0.9989, velocityDecay: 0.5, itb: true },
    // Equal-length 5-into-1 stainless manifolds per bank: every primary the same length
    exhaustRunner: { areaIn2: 2.0, headRunnerCc: 50, primaryLengthIn: 22 },
    exhaust: { lengthIn: 95, collectorDiaIn: 2.75, outletFlowCfm: 1500, primaryFlowCfm: 440, audioVolume: 0.2, velocityDecay: 1 },
    headerSpacingIn: 0,
    soundAttenuationStep: 0,
    // Banks fire 72° apart, so their order-2.5 pulse trains cancel at the merge; ~8 mm of path
    // difference reproduces the recordings' residual order 2.5 (−17…−24 dB at 6,200, −27 dB at idle)
    bankPathOffsetIn: 0.33,
    exhaustSystemCount: 2,
    exhaustSystemFor: (bank) => (bank === 'left' ? 0 : 1),
    timing: NA_TIMING,
    synth: {
      hfGain: 0.012,
      airNoise: 1.0,
      jitter: 0.25,
      refLevelDb: 105, // measured 113 dB at redline WOT; set lower so a pull matches the other cars' loudness
      // Factory-exhaust tone fitted to the two LFA reference recordings (idle + ~6,200 RPM orders 10/15):
      // cancels the borrowed mild_exhaust IR's 120–200 Hz resonance and adds the steeper top-end
      // roll-off the real silencer shows. Includes the recordings' microphone/room colouration.
      eq: [
        { type: 'peak', freqHz: 165, gainDb: -20, q: 1.77 },
        { type: 'highshelf', freqHz: 750, gainDb: -18, q: 1 },
      ],
    },
    // Exterior recordings: intake roar sits well below the exhaust (fitted with the tone above)
    induction: { gain: 0.08, flowRefMolS: 18 }, // flowRef ≈ WOT inflow at 9,000 RPM
    turbo: null,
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
  const { headerSpacingIn, exhaustSystemFor, soundAttenuationStep = 0.02, bankPathOffsetIn = 0, ...shared } = BASE[profile.id];
  const base = structuredClone(shared);
  if (base.turbo?.sequential && profile.sequentialTurboRpm) base.turbo.sequential.switchRpm = profile.sequentialTurboRpm;
  if (base.rotary) {
    // Three working chambers per rotor; a rotor fires one face per shaft revolution, so its faces are
    // 360° of shaft (240° of chamber phase) apart. Rotors are phased 360°/rotors of shaft apart.
    const rotors = base.rotary.rotors;
    const chambers = [];
    for (let r = 0; r < rotors; r++) {
      for (let f = 0; f < 3; f++) {
        chambers.push({ tdcDeg: (r * (360 / rotors) * (2 / 3) + f * 240) % 720, exhaust: exhaustSystemFor('left', r), headerLenIn: headerSpacingIn * (r + 1), soundAttenuation: 1 - 0.02 * r, rotor: r });
      }
    }
    return { ...base, cylinders: chambers, limiter: limiterFor(profile) };
  }
  // Header primaries get slightly different lengths per bank position (engine-sim `primary_length`)
  const cylinders = profile.cylinders.map((c) => ({
    tdcDeg: c.firingAngle,
    exhaust: exhaustSystemFor(c.bank, c.bankIndex),
    headerLenIn: headerSpacingIn * (c.bankIndex + 1) + (c.bank === 'right' ? bankPathOffsetIn : 0),
    soundAttenuation: 1 - soundAttenuationStep * c.bankIndex,
  }));
  return { ...base, cylinders, limiter: limiterFor(profile) };
}

function limiterFor(profile: EngineProfile): NonNullable<PhysicsEngineSpec['limiter']> {
  return {
    type: profile.limiter.type,
    windowRpm: profile.limiter.windowRpm,
    hysteresisRpm: profile.limiterCutRpm - profile.limiterResumeRpm,
  };
}
