export type EngineId =
  | 'porsche-gt3'
  | 'ferrari-12cilindri'
  | 'lambo-temerario'
  | 'supra-2jz'
  | 'rx7-13b'
  | 'lexus-lfa'
  | 'honda-fl5';
export type EngineLayout = 'boxer6' | 'v12' | 'v10' | 'v8-hotv' | 'inline6-turbo' | 'inline4-turbo' | 'rotary2';
/** twin-bov: atmospheric blow-off valves · twin-recirc: OEM recirculating diverter valves (quiet) · single-surge: no BOV */
export type TurboStyle = 'none' | 'twin-bov' | 'twin-recirc' | 'single-surge';
export type TransmissionMode = 'dct' | 'manual';
export type ExhaustPipeId =
  | 'oem-stainless'
  | 'hpipe-touring'
  | 'akrapovic-ti'
  | 'kline-inconel'
  | 'novitec-straight';
export type AcousticSpace = 'dyno' | 'track';

export interface CylinderSpec {
  id: number;          // 1..6, 1..8, or 1..12
  bank: 'left' | 'right';
  bankIndex: number;
  firingAngle: number; // Ignition TDC in 0..720 deg crank cycle
}

export interface GearboxSpec {
  label: string;
  shortLabel: string;
  gears: readonly number[];
  finalDrive: number;
  upshiftCutMs: number;
  downshiftBlipMs: number;
}

export interface ExhaustPipeSpec {
  id: ExhaustPipeId;
  name: string;
  shortName: string;
  material: string;
  character: string;
  wgFeedback: number;
  wgDamp: number;
  xPipeCross: number;
  mufflerCut: number;
  exhaustBright: number;
  wallResHz: number;     // Thin-wall metallic pipe ringing frequency
  wallResQ: number;
  wallResGain: number;
  popGain: number;       // Overrun crackle / backfire intensity multiplier
  eqLowOffsetDb: number;
  eqMidOffsetDb: number;
  eqHighOffsetDb: number;
}

export const EXHAUST_PIPES: Record<ExhaustPipeId, ExhaustPipeSpec> = {
  'oem-stainless': {
    id: 'oem-stainless',
    name: 'OEM Valved Stainless (T304)',
    shortName: 'OEM VALVED T304 STAINLESS (1.4mm)',
    material: 'T304 Stainless Steel · 1.4mm',
    character: 'Warm, refined, zero drone',
    wgFeedback: 0.36,
    wgDamp: 0.66,
    xPipeCross: 0.28,
    mufflerCut: 0.28,
    exhaustBright: 0.68,
    wallResHz: 1150,
    wallResQ: 1.2,
    wallResGain: 0.07,
    popGain: 0.55,
    eqLowOffsetDb: -0.5,
    eqMidOffsetDb: -0.8,
    eqHighOffsetDb: -3.8,
  },
  'hpipe-touring': {
    id: 'hpipe-touring',
    name: 'H-Pipe Touring Stainless',
    shortName: 'H-PIPE EQUALIZER · STAINLESS (1.2mm)',
    material: 'T304 Stainless · H-Pipe Balance',
    character: 'Deep, throaty, bass-heavy growl',
    wgFeedback: 0.48,
    wgDamp: 0.50,
    xPipeCross: 0.16, // Low X-blending preserves deep low-order rumble
    mufflerCut: 0.52,
    exhaustBright: 0.86,
    wallResHz: 920,
    wallResQ: 1.4,
    wallResGain: 0.12,
    popGain: 0.92,
    eqLowOffsetDb: 2.6,
    eqMidOffsetDb: 1.2,
    eqHighOffsetDb: -1.8,
  },
  'akrapovic-ti': {
    id: 'akrapovic-ti',
    name: 'Akrapovič Slip-On Titanium',
    shortName: 'AKRAPOVIČ GRADE-5 TITANIUM (1.0mm)',
    material: 'Grade 5 Titanium · 1.0mm',
    character: 'Crisp, dry, exotic metallic rasp',
    wgFeedback: 0.54,
    wgDamp: 0.38,
    xPipeCross: 0.46,
    mufflerCut: 0.66,
    exhaustBright: 1.12,
    wallResHz: 2250, // Classic dry titanium metallic character (wide Q, zero whistle)
    wallResQ: 1.85,
    wallResGain: 0.20,
    popGain: 1.05,
    eqLowOffsetDb: 0.4,
    eqMidOffsetDb: 1.4,
    eqHighOffsetDb: 1.6,
  },
  'kline-inconel': {
    id: 'kline-inconel',
    name: 'Kline Inconel 625 X-Pipe',
    shortName: 'KLINE INCONEL 625 X-PIPE (0.65mm)',
    material: 'Inconel 625 Superalloy · 0.65mm',
    character: 'Ultra-thin-wall F1 soprano wail',
    wgFeedback: 0.60,
    wgDamp: 0.27,
    xPipeCross: 0.56, // Maximum X-pipe harmonic blending
    mufflerCut: 0.80,
    exhaustBright: 1.32,
    wallResHz: 3150, // Thin-wall Inconel 625 F1 brightness (organic Q, zero whistle)
    wallResQ: 2.15,
    wallResGain: 0.26,
    popGain: 1.18,
    eqLowOffsetDb: -0.4,
    eqMidOffsetDb: 2.0,
    eqHighOffsetDb: 3.6,
  },
  'novitec-straight': {
    id: 'novitec-straight',
    name: 'Novitec Race Straight-Pipe',
    shortName: 'NOVITEC RACE STRAIGHT-PIPE · UNMUFFLED',
    material: 'Unmuffled Race Straight-Through',
    character: 'Raw, thunderous, aggressive pops',
    wgFeedback: 0.64,
    wgDamp: 0.20,
    xPipeCross: 0.50,
    mufflerCut: 0.92,
    exhaustBright: 1.44,
    wallResHz: 2680,
    wallResQ: 1.7,
    wallResGain: 0.22,
    popGain: 1.55,
    eqLowOffsetDb: 1.8,
    eqMidOffsetDb: 2.2,
    eqHighOffsetDb: 3.2,
  },
};

export const EXHAUST_PIPE_LIST: readonly ExhaustPipeSpec[] = Object.values(EXHAUST_PIPES);

export interface AudioVoicingSpec {
  runnerDelays48k: readonly number[];
  bankLeftLen48k: number;
  bankRightLen48k: number;
  tailpipeLen48k: number;
  pulseBaseWidth: number;
  pulseHarmonicBoost: number;
  intakeSweepBaseHz: number;
  intakeSweepTopHz: number;
  intakeStage2StartRpm: number;
  intakeGain: number;
  exhaustMidFormantBaseHz: number;
  exhaustHighFormantBaseHz: number;
  starterCompressionsPerRev: number;
  eqLowGainDb: number;
  eqMidFreqHz: number;
  eqMidGainDb: number;
  eqHighFreqHz: number;
  eqHighGainDb: number;
}

export interface EngineProfile {
  id: EngineId;
  make: string;
  model: string;
  brandTitle: string;
  brandSub: string;
  garageSummary: string;
  displacementLabel: string;
  aspirationLabel: string;
  peakOutputLabel: string;
  peakTorqueLabel: string;
  tachBadge: string;
  cutawayTitle: string;
  layout: EngineLayout;
  accentColor: string;
  redlineColor: string;
  powerUnit: 'PS' | 'cv';
  intakeLabel: string;
  isTwinTurbo: boolean;
  turboStyle: TurboStyle;
  /** Exhaust fitted when entering the cockpit (e.g. the factory system); omit to keep the current choice. */
  defaultPipe?: ExhaustPipeId;
  maxBoostBar: number;
  /**
   * Firing events per 720° of crank/eccentric shaft. For a rotary these are the rotor firings
   * (each rotor fires once per shaft revolution), not the three working chambers per rotor.
   */
  cylinders: readonly CylinderSpec[];
  /** Wankel rotary: number of rotors (the physics model builds 3 working chambers per rotor). */
  rotors?: number;
  /** Sequential twin turbo: RPM above which (under load) the secondary turbo joins the primary. */
  sequentialTurboRpm?: number;
  firingOrderLabel: string;
  harmonicOrders: readonly [number, number, number];
  spectrumMaxHz: number;
  idleRpm: number;
  redlineRpm: number;
  warnRpm: number;
  shiftLightStartRpm: number;
  shiftLightFlashRpm: number;
  limiterCutRpm: number;
  limiterResumeRpm: number;
  /**
   * How the rev limiter cuts. 'fuel-progressive': OEM cylinder-selective injector cut that ramps
   * in over `windowRpm` below the limit (holds RPM with a stutter, no afterfire).
   * 'ignition-hard': aftermarket all-cylinder spark cut with hysteresis down to limiterResumeRpm
   * (unburnt fuel reaches the hot exhaust and afterfires).
   * stationaryRpm: lower no-load limit while the car is stationary (e.g. 992 GT3 ≈ 3,800 RPM).
   */
  limiter: { type: 'fuel-progressive' | 'ignition-hard'; windowRpm: number; stationaryRpm?: number };
  maxDisplayRpm: number;
  vehicleMassKg: number;
  dragAreaCdA: number;
  rollingCoeff: number;
  wheelRadiusM: number;
  flywheelInertia: number;
  drivetrainEfficiency: number;
  torqueCurve: readonly [number, number][];
  transmissions: Record<TransmissionMode, GearboxSpec>;
  audio: AudioVoicingSpec;
}

export const ENGINES: Record<EngineId, EngineProfile> = {
  'porsche-gt3': {
    id: 'porsche-gt3',
    make: 'Porsche',
    model: '911 GT3 (992)',
    brandTitle: 'Flat-6 GT3',
    brandSub: 'Porsche 992 GT3 · 4.0L Naturally Aspirated · 9,000 RPM',
    garageSummary: 'Motorsport-derived horizontally opposed six with individual throttle bodies and a razor-sharp 9,000 RPM wail.',
    displacementLabel: '4.0L Boxer-6',
    aspirationLabel: 'Naturally Aspirated · ITB',
    peakOutputLabel: '510 PS @ 8,400 RPM',
    peakTorqueLabel: '450 Nm @ 6,250 RPM',
    tachBadge: 'GT3',
    cutawayTitle: 'Boxer-6 Cutaway · Firing Order 1-6-2-4-3-5',
    layout: 'boxer6',
    accentColor: '#FF8533',
    redlineColor: '#E1261C',
    powerUnit: 'PS',
    intakeLabel: 'Intake Flap',
    isTwinTurbo: false,
    defaultPipe: 'oem-stainless', // factory exhaust
    turboStyle: 'none',
    maxBoostBar: 0,
    firingOrderLabel: '1-6-2-4-3-5',
    harmonicOrders: [3, 6, 9],
    spectrumMaxHz: 2400,
    idleRpm: 880,
    redlineRpm: 9000,
    warnRpm: 8400,
    shiftLightStartRpm: 6400,
    shiftLightFlashRpm: 8720,
    limiterCutRpm: 9000, // Porsche: limiter cuts in at 9,000 RPM
    limiterResumeRpm: 8850,
    limiter: { type: 'fuel-progressive', windowRpm: 150, stationaryRpm: 3800 }, // 992.1 stationary limit ≈ 3,800 RPM
    maxDisplayRpm: 10000,
    vehicleMassKg: 1435,
    dragAreaCdA: 0.72,
    rollingCoeff: 0.014,
    wheelRadiusM: 0.354,
    flywheelInertia: 0.145,
    drivetrainEfficiency: 0.91,
    cylinders: [
      { id: 1, bank: 'left',  bankIndex: 0, firingAngle: 0 },
      { id: 2, bank: 'left',  bankIndex: 1, firingAngle: 240 },
      { id: 3, bank: 'left',  bankIndex: 2, firingAngle: 480 },
      { id: 4, bank: 'right', bankIndex: 0, firingAngle: 360 },
      { id: 5, bank: 'right', bankIndex: 1, firingAngle: 600 },
      { id: 6, bank: 'right', bankIndex: 2, firingAngle: 120 },
    ],
    torqueCurve: [
      [800,  220],
      [1500, 275],
      [2500, 330],
      [3500, 372],
      [4500, 405],
      [5200, 428],
      [6250, 450],
      [7000, 446],
      [7800, 438],
      [8400, 426],
      [8800, 412],
      [9000, 398],
      [9300, 340],
    ],
    transmissions: {
      dct: {
        label: '7-Speed PDK',
        shortLabel: 'PDK Sport',
        gears: [3.75, 2.38, 1.72, 1.34, 1.11, 0.96, 0.84],
        finalDrive: 4.54,
        upshiftCutMs: 52,
        downshiftBlipMs: 125,
      },
      manual: {
        label: '6-Speed Manual',
        shortLabel: '6MT Manual',
        gears: [3.75, 2.38, 1.72, 1.34, 1.08, 0.88],
        finalDrive: 4.30,
        upshiftCutMs: 140,
        downshiftBlipMs: 0,
      },
    },
    audio: {
      runnerDelays48k: [44, 49, 46, 47, 43, 50],
      bankLeftLen48k: 136,
      bankRightLen48k: 141,
      tailpipeLen48k: 88,
      pulseBaseWidth: 150,
      pulseHarmonicBoost: 1.0,
      intakeSweepBaseHz: 560,
      intakeSweepTopHz: 1340,
      intakeStage2StartRpm: 4400,
      intakeGain: 0.90,
      exhaustMidFormantBaseHz: 540,
      exhaustHighFormantBaseHz: 1480,
      starterCompressionsPerRev: 3,
      eqLowGainDb: 4.5,
      eqMidFreqHz: 740,
      eqMidGainDb: 2.8,
      eqHighFreqHz: 2650,
      eqHighGainDb: 3.0,
    },
  },

  'ferrari-12cilindri': {
    id: 'ferrari-12cilindri',
    make: 'Ferrari',
    model: '12Cilindri (F140HD)',
    brandTitle: '12Cilindri V12',
    brandSub: 'Ferrari F140HD · 6.5L 65° Naturally Aspirated V12 · 9,500 RPM',
    garageSummary: '65-degree V12 symphony with alternating 65°/55° firing intervals, equal-length 6-into-1 headers, and sliding intake trumpets.',
    displacementLabel: '6.5L 65° V12',
    aspirationLabel: 'Naturally Aspirated · Sliding Tracts',
    peakOutputLabel: '830 cv @ 9,250 RPM',
    peakTorqueLabel: '678 Nm @ 7,250 RPM',
    tachBadge: '12Cilindri',
    cutawayTitle: '65° V12 Cutaway · Firing Order 1-7-5-11-3-9-6-12-2-8-4-10',
    layout: 'v12',
    accentColor: '#FF6A00',
    redlineColor: '#DC143C',
    powerUnit: 'cv',
    intakeLabel: 'Sliding Tracts',
    isTwinTurbo: false,
    defaultPipe: 'oem-stainless', // factory exhaust
    turboStyle: 'none',
    maxBoostBar: 0,
    firingOrderLabel: '1-7-5-11-3-9-6-12-2-8-4-10',
    harmonicOrders: [6, 12, 18],
    spectrumMaxHz: 3600,
    idleRpm: 820,
    redlineRpm: 9500,
    warnRpm: 8900,
    shiftLightStartRpm: 6800,
    shiftLightFlashRpm: 9250,
    limiterCutRpm: 9500, // Ferrari: max revs 9,500 RPM
    limiterResumeRpm: 9350,
    limiter: { type: 'fuel-progressive', windowRpm: 150 },
    maxDisplayRpm: 10000,
    vehicleMassKg: 1560,
    dragAreaCdA: 0.70,
    rollingCoeff: 0.014,
    wheelRadiusM: 0.372,
    flywheelInertia: 0.132,
    drivetrainEfficiency: 0.92,
    cylinders: [
      { id: 1,  bank: 'left',  bankIndex: 0, firingAngle: 0 },
      { id: 2,  bank: 'left',  bankIndex: 1, firingAngle: 480 },
      { id: 3,  bank: 'left',  bankIndex: 2, firingAngle: 240 },
      { id: 4,  bank: 'left',  bankIndex: 3, firingAngle: 600 },
      { id: 5,  bank: 'left',  bankIndex: 4, firingAngle: 120 },
      { id: 6,  bank: 'left',  bankIndex: 5, firingAngle: 360 },
      { id: 7,  bank: 'right', bankIndex: 0, firingAngle: 65 },
      { id: 8,  bank: 'right', bankIndex: 1, firingAngle: 545 },
      { id: 9,  bank: 'right', bankIndex: 2, firingAngle: 305 },
      { id: 10, bank: 'right', bankIndex: 3, firingAngle: 665 },
      { id: 11, bank: 'right', bankIndex: 4, firingAngle: 185 },
      { id: 12, bank: 'right', bankIndex: 5, firingAngle: 425 },
    ],
    torqueCurve: [
      [800,  380],
      [1500, 465],
      [2500, 542],
      [4000, 590],
      [5500, 635],
      [6500, 664],
      [7250, 678],
      [8200, 662],
      [8800, 646],
      [9250, 630],
      [9500, 608],
      [9800, 520],
    ],
    transmissions: {
      dct: {
        label: '8-Speed F1 DCT',
        shortLabel: 'F1 DCT Race',
        gears: [3.35, 2.29, 1.69, 1.325, 1.06, 0.855, 0.688, 0.587],
        finalDrive: 4.42,
        upshiftCutMs: 38,
        downshiftBlipMs: 105,
      },
      manual: {
        label: '6-Speed Gated',
        shortLabel: '6MT Gated',
        gears: [3.42, 2.28, 1.68, 1.31, 1.04, 0.84],
        finalDrive: 4.18,
        upshiftCutMs: 135,
        downshiftBlipMs: 0,
      },
    },
    audio: {
      runnerDelays48k: [36, 37, 36.5, 37.5, 36, 37, 37, 36.5, 37.5, 36, 37, 36.5],
      bankLeftLen48k: 96,
      bankRightLen48k: 99,
      tailpipeLen48k: 64,
      pulseBaseWidth: 106,
      pulseHarmonicBoost: 1.35,
      intakeSweepBaseHz: 640,
      intakeSweepTopHz: 2150,
      intakeStage2StartRpm: 5000,
      intakeGain: 0.94,
      exhaustMidFormantBaseHz: 780,
      exhaustHighFormantBaseHz: 2050,
      starterCompressionsPerRev: 6,
      eqLowGainDb: 3.4,
      eqMidFreqHz: 1120,
      eqMidGainDb: 3.6,
      eqHighFreqHz: 3450,
      eqHighGainDb: 4.4,
    },
  },

  'lambo-temerario': {
    id: 'lambo-temerario',
    make: 'Lamborghini',
    model: 'Temerario (L411)',
    brandTitle: 'Temerario V8',
    brandSub: 'Lamborghini L411 · 4.0L Hot-V Twin-Turbo Flat-Plane V8 · 10,000 RPM',
    garageSummary: '10,000 RPM flat-plane Hot-V twin-turbo V8 (90 × 78.5 mm, 9.3:1) with 2.5 bar absolute boost, electric torque fill, and factory recirculating diverter valves.',
    displacementLabel: '4.0L Hot-V V8',
    aspirationLabel: 'Twin-Turbo (1.5 bar) · Flat-Plane',
    peakOutputLabel: '800 PS ICE / 920 CV',
    peakTorqueLabel: '730 Nm @ 4,000–7,000 RPM',
    tachBadge: 'TEMERARIO',
    cutawayTitle: '90° Hot-V Flat-Plane V8 · Firing Order 1-8-3-6-4-5-2-7',
    layout: 'v8-hotv',
    accentColor: '#FF9A1F',
    redlineColor: '#EF4444',
    powerUnit: 'PS',
    intakeLabel: 'Turbo Boost',
    isTwinTurbo: true,
    turboStyle: 'twin-recirc',
    defaultPipe: 'oem-stainless',
    maxBoostBar: 1.5, // 2.5 bar absolute per Lamborghini
    firingOrderLabel: '1-8-3-6-4-5-2-7',
    harmonicOrders: [4, 8, 12],
    spectrumMaxHz: 3000,
    idleRpm: 860,
    redlineRpm: 10250, // Lamborghini: 10,250 RPM redline (marketed as a 10,000 RPM car)
    warnRpm: 9350,
    shiftLightStartRpm: 7200,
    shiftLightFlashRpm: 9700,
    limiterCutRpm: 10250,
    limiterResumeRpm: 10100,
    limiter: { type: 'fuel-progressive', windowRpm: 150 },
    maxDisplayRpm: 11000,
    vehicleMassKg: 1690,
    dragAreaCdA: 0.74,
    rollingCoeff: 0.014,
    wheelRadiusM: 0.362,
    flywheelInertia: 0.136,
    drivetrainEfficiency: 0.92,
    /**
     * Exact 180° Flat-Plane V8 firing order: 1-8-3-6-4-5-2-7
     * Strictly alternates Left (1-4) and Right (5-8) every 90° of crank rotation.
     */
    cylinders: [
      { id: 1, bank: 'left',  bankIndex: 0, firingAngle: 0 },
      { id: 2, bank: 'left',  bankIndex: 1, firingAngle: 540 },
      { id: 3, bank: 'left',  bankIndex: 2, firingAngle: 180 },
      { id: 4, bank: 'left',  bankIndex: 3, firingAngle: 360 },
      { id: 5, bank: 'right', bankIndex: 0, firingAngle: 450 },
      { id: 6, bank: 'right', bankIndex: 1, firingAngle: 270 },
      { id: 7, bank: 'right', bankIndex: 2, firingAngle: 630 },
      { id: 8, bank: 'right', bankIndex: 3, firingAngle: 90 },
    ],
    torqueCurve: [
      [850,  410], // Axial-flux e-motor torque fill
      [2000, 560],
      [3200, 690],
      [4000, 730], // Peak twin-turbo plateau (2.5 bar abs)
      [5500, 730],
      [7000, 730],
      [8200, 680],
      [9000, 625], // 800 PS peak plateau begins
      [9750, 577], // 800 PS held to 9,750 RPM
      [10000, 555],
      [10350, 470],
    ],
    transmissions: {
      dct: {
        label: '8-Speed Graziano DCT',
        shortLabel: 'Corsa DCT',
        gears: [3.91, 2.52, 1.76, 1.29, 0.97, 0.79, 0.65, 0.56],
        finalDrive: 3.78,
        upshiftCutMs: 42,
        downshiftBlipMs: 110,
      },
      manual: {
        label: '6-Speed Gated',
        shortLabel: '6MT Gated',
        gears: [3.62, 2.38, 1.72, 1.32, 1.02, 0.82],
        finalDrive: 3.85,
        upshiftCutMs: 135,
        downshiftBlipMs: 0,
      },
    },
    audio: {
      runnerDelays48k: [40, 42, 41, 43, 41, 40, 43, 42],
      bankLeftLen48k: 116,
      bankRightLen48k: 119,
      tailpipeLen48k: 76,
      pulseBaseWidth: 126,
      pulseHarmonicBoost: 1.24,
      intakeSweepBaseHz: 520,
      intakeSweepTopHz: 1680,
      intakeStage2StartRpm: 4800,
      intakeGain: 0.68,
      exhaustMidFormantBaseHz: 660,
      exhaustHighFormantBaseHz: 1780,
      starterCompressionsPerRev: 4,
      eqLowGainDb: 4.8,
      eqMidFreqHz: 880,
      eqMidGainDb: 3.2,
      eqHighFreqHz: 2950,
      eqHighGainDb: 3.6,
    },
  },

  'supra-2jz': {
    id: 'supra-2jz',
    make: 'Toyota',
    model: 'Supra MK4 (2JZ-GTE)',
    brandTitle: 'Supra 2JZ-GTE',
    brandSub: 'Toyota 2JZ-GTE · 3.0L Big Single Turbo Inline-6 · 8,500 RPM',
    garageSummary: 'Built big-single-turbo iron-block Inline-6 with 1.6 bar boost, Getrag V160 gearing, and raw No-BOV STUTUTU compressor surge.',
    displacementLabel: '3.0L Inline-6 Turbo',
    aspirationLabel: 'Big Single Turbo (1.6 bar) · No BOV',
    peakOutputLabel: '850 PS @ 7,800 RPM',
    peakTorqueLabel: '820 Nm @ 5,800 RPM',
    tachBadge: '2JZ-GTE',
    cutawayTitle: 'Inline-6 Big Single Turbo · Firing Order 1-5-3-6-2-4',
    layout: 'inline6-turbo',
    accentColor: '#FF6A00',
    redlineColor: '#E1261C',
    powerUnit: 'PS',
    intakeLabel: 'Single Turbo',
    isTwinTurbo: true,
    defaultPipe: 'akrapovic-ti', // built car: aftermarket titanium system
    turboStyle: 'single-surge',
    maxBoostBar: 1.6, // physics-consistent with the 820 Nm / 850 PS build on the 2JZ head
    firingOrderLabel: '1-5-3-6-2-4',
    harmonicOrders: [3, 6, 9],
    spectrumMaxHz: 2400,
    idleRpm: 850,
    redlineRpm: 8500,
    warnRpm: 7900,
    shiftLightStartRpm: 5800,
    shiftLightFlashRpm: 8200,
    limiterCutRpm: 8500, // built car: aftermarket ECU hard ignition cut
    limiterResumeRpm: 8300,
    limiter: { type: 'ignition-hard', windowRpm: 0 },
    maxDisplayRpm: 9000,
    vehicleMassKg: 1510,
    dragAreaCdA: 0.68,
    rollingCoeff: 0.014,
    wheelRadiusM: 0.332,
    flywheelInertia: 0.148,
    drivetrainEfficiency: 0.90,
    /**
     * Exact Toyota 2JZ-GTE Inline-6 firing order: 1-5-3-6-2-4 (every 120° of crank rotation)
     */
    cylinders: [
      { id: 1, bank: 'left', bankIndex: 0, firingAngle: 0 },
      { id: 2, bank: 'left', bankIndex: 1, firingAngle: 480 },
      { id: 3, bank: 'left', bankIndex: 2, firingAngle: 240 },
      { id: 4, bank: 'left', bankIndex: 3, firingAngle: 600 },
      { id: 5, bank: 'left', bankIndex: 4, firingAngle: 120 },
      { id: 6, bank: 'left', bankIndex: 5, firingAngle: 360 },
    ],
    torqueCurve: [
      [850,  210],
      [1800, 265],
      [2800, 345],
      [3600, 490], // Big single turbo spool threshold hits hard!
      [4500, 710],
      [5800, 820], // Peak torque: 820 Nm @ 5,800 RPM (2.4 bar)
      [6800, 795],
      [7800, 765], // Peak power: ~850 PS @ 7,800 RPM
      [8500, 710],
      [8850, 610],
    ],
    transmissions: {
      dct: {
        label: '6-Speed Sequential',
        shortLabel: 'V160 Seq',
        gears: [3.827, 2.360, 1.685, 1.312, 1.000, 0.793],
        finalDrive: 3.266,
        upshiftCutMs: 65,
        downshiftBlipMs: 125,
      },
      manual: {
        label: 'Getrag V160 6MT',
        shortLabel: 'Getrag V160',
        gears: [3.827, 2.360, 1.685, 1.312, 1.000, 0.793],
        finalDrive: 3.266,
        upshiftCutMs: 145,
        downshiftBlipMs: 0,
      },
    },
    audio: {
      // 6-into-1 tubular manifold feeding a single big turbine -> deep silky 2JZ inline-6 roar
      runnerDelays48k: [48, 50, 49, 51, 48, 50],
      bankLeftLen48k: 158,
      bankRightLen48k: 162,
      tailpipeLen48k: 102,
      pulseBaseWidth: 162,
      pulseHarmonicBoost: 0.92,
      intakeSweepBaseHz: 460,
      intakeSweepTopHz: 1180,
      intakeStage2StartRpm: 3800,
      intakeGain: 0.74,
      exhaustMidFormantBaseHz: 440,
      exhaustHighFormantBaseHz: 1260,
      starterCompressionsPerRev: 3,
      eqLowGainDb: 5.6,
      eqMidFreqHz: 620,
      eqMidGainDb: 3.0,
      eqHighFreqHz: 2250,
      eqHighGainDb: 2.4,
    },
  },
  'rx7-13b': {
    id: 'rx7-13b',
    make: 'Mazda',
    model: 'RX-7 FD3S (13B-REW)',
    brandTitle: 'RX-7 13B-REW',
    brandSub: 'Mazda 13B-REW · 2 × 654 cc Twin-Rotor Sequential Twin-Turbo · 8,000 RPM',
    garageSummary: 'Twin-rotor Wankel with peripheral exhaust ports, side intake ports and Hitachi sequential twin turbos — the secondary joins at 4,500 RPM.',
    displacementLabel: '1.3L Twin-Rotor',
    aspirationLabel: 'Sequential Twin-Turbo (0.75 bar)',
    peakOutputLabel: '280 PS @ 6,500 RPM',
    peakTorqueLabel: '314 Nm @ 5,000 RPM',
    tachBadge: '13B-REW',
    cutawayTitle: 'Twin-Rotor Wankel · Rotors Fire 180° Apart',
    layout: 'rotary2',
    accentColor: '#F2C230',
    redlineColor: '#E1261C',
    powerUnit: 'PS',
    intakeLabel: 'Seq. Twin Turbo',
    isTwinTurbo: true,
    turboStyle: 'twin-recirc', // factory air-bypass valve returns the charge to the intake
    defaultPipe: 'oem-stainless',
    maxBoostBar: 0.75, // ~10 psi stock (late JDM ECU)
    firingOrderLabel: 'Rotor 1 · Rotor 2 (180°)',
    harmonicOrders: [2, 4, 6], // 2 firings per eccentric-shaft revolution
    spectrumMaxHz: 2000,
    idleRpm: 750,
    redlineRpm: 8000,
    warnRpm: 7500,
    shiftLightStartRpm: 6000,
    shiftLightFlashRpm: 7800,
    limiterCutRpm: 8000, // factory ECU fuel cut
    limiterResumeRpm: 7900,
    limiter: { type: 'fuel-progressive', windowRpm: 100 },
    maxDisplayRpm: 9000,
    vehicleMassKg: 1280,
    dragAreaCdA: 0.58,
    rollingCoeff: 0.014,
    wheelRadiusM: 0.316, // 255/40 R17
    flywheelInertia: 0.105, // light rotating assembly: revs very freely
    drivetrainEfficiency: 0.88,
    rotors: 2,
    sequentialTurboRpm: 4500,
    /**
     * Each rotor fires once per eccentric-shaft revolution (one of its three faces), and the
     * rotors are phased 180° apart: an even firing every 180° — the same rate as an inline-4.
     */
    cylinders: [
      { id: 1, bank: 'left', bankIndex: 0, firingAngle: 0 },
      { id: 2, bank: 'right', bankIndex: 0, firingAngle: 180 },
      { id: 3, bank: 'left', bankIndex: 1, firingAngle: 360 },
      { id: 4, bank: 'right', bankIndex: 1, firingAngle: 540 },
    ],
    // Late JDM (Type RS / Spirit R) curve: primary turbo alone below ~4,500 RPM, then both
    torqueCurve: [
      [750, 120],
      [1500, 180],
      [2500, 245],
      [3500, 290],
      [4200, 292],
      [4600, 280], // primary → twin hand-over dip
      [5000, 314],
      [6000, 308],
      [6500, 303],
      [7000, 278], // 280 PS peak at 6,500 RPM, held within ~3% to 7,000
      [7500, 252],
      [8000, 222],
      [8300, 180],
    ],
    transmissions: {
      dct: {
        label: '5-Speed Sequential',
        shortLabel: 'Seq Dogbox',
        gears: [3.483, 2.015, 1.391, 1.0, 0.762],
        finalDrive: 4.1,
        upshiftCutMs: 60,
        downshiftBlipMs: 120,
      },
      manual: {
        label: 'Mazda 5-Speed Manual',
        shortLabel: '5MT',
        gears: [3.483, 2.015, 1.391, 1.0, 0.762],
        finalDrive: 4.1,
        upshiftCutMs: 150,
        downshiftBlipMs: 0,
      },
    },
    audio: {
      runnerDelays48k: [30, 32, 30, 32],
      bankLeftLen48k: 120,
      bankRightLen48k: 124,
      tailpipeLen48k: 96,
      pulseBaseWidth: 120,
      pulseHarmonicBoost: 1.3,
      intakeSweepBaseHz: 480,
      intakeSweepTopHz: 1300,
      intakeStage2StartRpm: 4500,
      intakeGain: 0.7,
      exhaustMidFormantBaseHz: 520,
      exhaustHighFormantBaseHz: 1500,
      starterCompressionsPerRev: 2,
      eqLowGainDb: 4.0,
      eqMidFreqHz: 760,
      eqMidGainDb: 3.4,
      eqHighFreqHz: 2700,
      eqHighGainDb: 3.6,
    },
  },
  'lexus-lfa': {
    id: 'lexus-lfa',
    make: 'Lexus',
    model: 'LFA (1LR-GUE)',
    brandTitle: 'LFA V10',
    brandSub: 'Lexus 1LR-GUE · 4.8L 72° Naturally Aspirated V10 · 9,000 RPM',
    garageSummary: '4,805 cc 72° V10 with ten individual throttle bodies, titanium valves and rods, dry sump, and a 9,000 RPM redline it reaches from idle in 0.6 s.',
    displacementLabel: '4.8L 72° V10',
    aspirationLabel: 'Naturally Aspirated · 10 ITBs',
    peakOutputLabel: '560 PS @ 8,700 RPM',
    peakTorqueLabel: '480 Nm @ 6,800 RPM',
    tachBadge: 'LFA',
    cutawayTitle: '72° V10 Cutaway · Even Firing Every 72°',
    layout: 'v10',
    accentColor: '#4FB3E8',
    redlineColor: '#E1261C',
    powerUnit: 'PS',
    intakeLabel: 'Intake (ITB)',
    isTwinTurbo: false,
    turboStyle: 'none',
    defaultPipe: 'oem-stainless', // factory titanium-silencer system with bypass valve
    maxBoostBar: 0,
    firingOrderLabel: '1-6-5-10-2-7-3-8-4-9',
    harmonicOrders: [5, 10, 15], // 5 firings per crank revolution
    spectrumMaxHz: 3200,
    idleRpm: 1000, // measured ≈ 1,010 RPM on the reference recording
    redlineRpm: 9000, // tachometer redline
    warnRpm: 8500,
    shiftLightStartRpm: 7000,
    shiftLightFlashRpm: 8900,
    limiterCutRpm: 9500, // maximum engine speed (Lexus quotes its torque band to 9,500 RPM)
    limiterResumeRpm: 9350,
    limiter: { type: 'fuel-progressive', windowRpm: 150 },
    maxDisplayRpm: 10000,
    vehicleMassKg: 1580, // ~1,480 kg dry
    dragAreaCdA: 0.61, // Cd 0.31 × ~1.97 m²
    rollingCoeff: 0.014,
    wheelRadiusM: 0.355, // 315/35 ZR20 rear
    flywheelInertia: 0.185, // solved so a WOT blip from idle reaches 9,000 RPM in 0.6 s (Lexus figure)
    drivetrainEfficiency: 0.9,
    /**
     * Even-fire 72° V10: one firing every 72° of crank, strictly alternating banks (cyl 1–5 bank 1,
     * 6–10 bank 2). Lexus doesn't publish the 1LR-GUE order; this is the common even-fire V10 order.
     */
    cylinders: [
      { id: 1, bank: 'left', bankIndex: 0, firingAngle: 0 },
      { id: 2, bank: 'left', bankIndex: 1, firingAngle: 288 },
      { id: 3, bank: 'left', bankIndex: 2, firingAngle: 432 },
      { id: 4, bank: 'left', bankIndex: 3, firingAngle: 576 },
      { id: 5, bank: 'left', bankIndex: 4, firingAngle: 144 },
      { id: 6, bank: 'right', bankIndex: 0, firingAngle: 72 },
      { id: 7, bank: 'right', bankIndex: 1, firingAngle: 360 },
      { id: 8, bank: 'right', bankIndex: 2, firingAngle: 504 },
      { id: 9, bank: 'right', bankIndex: 3, firingAngle: 648 },
      { id: 10, bank: 'right', bankIndex: 4, firingAngle: 216 },
    ],
    // Lexus anchors: 480 Nm @ 6,800 and 560 PS (452 Nm) @ 8,700 as the power peak. Lexus also quotes
    // "90 % of torque from 3,700 to 9,500 RPM", but holding 432 Nm to 9,500 would make ~584 PS, so
    // above 8,700 torque falls just fast enough to keep 560 PS the peak. Below 3,000 RPM (not
    // published) the values come from the fitted physics model.
    torqueCurve: [
      [1000, 175],
      [1500, 245],
      [2000, 350],
      [2500, 385],
      [3000, 415],
      [3700, 432],
      [5000, 455],
      [6000, 472],
      [6800, 480],
      [7500, 474],
      [8000, 466],
      [8700, 452],
      [9000, 432],
      [9500, 400],
      [9800, 360],
    ],
    transmissions: {
      dct: {
        label: '6-Speed ASG',
        shortLabel: 'ASG Auto',
        gears: [3.231, 2.188, 1.609, 1.233, 0.97, 0.795],
        finalDrive: 4.3,
        upshiftCutMs: 150, // ASG: 0.2 s shifts in its fastest mode
        downshiftBlipMs: 140,
      },
      manual: {
        label: '6-Speed ASG (clutch pedal)',
        shortLabel: 'ASG Manual',
        gears: [3.231, 2.188, 1.609, 1.233, 0.97, 0.795],
        finalDrive: 4.3,
        upshiftCutMs: 200,
        downshiftBlipMs: 0,
      },
    },
    audio: {
      runnerDelays48k: [38, 39, 38.5, 39.5, 38, 39, 38.5, 39.5, 38, 39],
      bankLeftLen48k: 104,
      bankRightLen48k: 107,
      tailpipeLen48k: 70,
      pulseBaseWidth: 112,
      pulseHarmonicBoost: 1.3,
      intakeSweepBaseHz: 620,
      intakeSweepTopHz: 2000,
      intakeStage2StartRpm: 5000,
      intakeGain: 0.95,
      exhaustMidFormantBaseHz: 740,
      exhaustHighFormantBaseHz: 1950,
      starterCompressionsPerRev: 5,
      eqLowGainDb: 3.6,
      eqMidFreqHz: 1050,
      eqMidGainDb: 3.4,
      eqHighFreqHz: 3300,
      eqHighGainDb: 4.0,
    },
  },
  'honda-fl5': {
    id: 'honda-fl5',
    make: 'Honda',
    model: 'Civic Type R (FL5)',
    brandTitle: 'Type R K20C1',
    brandSub: 'Honda K20C1 · 2.0L VTEC Turbo Inline-4 · 7,000 RPM',
    garageSummary: '1,996 cc direct-injected DOHC inline-4 with a single mono-scroll turbo, VTEC on the exhaust cam, dual VTC and a lighter flywheel, through a rev-matching 6-speed manual to the front wheels.',
    displacementLabel: '2.0L Inline-4 Turbo',
    aspirationLabel: 'Single Turbo · Recirculating BOV',
    peakOutputLabel: '330 PS @ 6,500 RPM',
    peakTorqueLabel: '420 Nm @ 2,600–4,000 RPM',
    tachBadge: 'TYPE R',
    cutawayTitle: 'Inline-4 Single Turbo · Firing Order 1-3-4-2',
    layout: 'inline4-turbo',
    accentColor: '#E4002B',
    redlineColor: '#E1261C',
    powerUnit: 'PS',
    intakeLabel: 'Single Turbo',
    isTwinTurbo: true,
    turboStyle: 'twin-recirc', // factory recirculating bypass valve: no atmospheric BOV sound
    defaultPipe: 'oem-stainless', // factory triple-outlet system
    maxBoostBar: 1.6, // Honda doesn't publish boost; ~1.5–1.6 bar peak is typical of logged stock cars
    firingOrderLabel: '1-3-4-2',
    harmonicOrders: [2, 4, 6],
    spectrumMaxHz: 2000,
    idleRpm: 750,
    redlineRpm: 7000,
    warnRpm: 6500,
    shiftLightStartRpm: 5500, // Type R shift-up lights
    shiftLightFlashRpm: 6800,
    limiterCutRpm: 7000, // factory fuel cut at the redline
    limiterResumeRpm: 6900,
    limiter: { type: 'fuel-progressive', windowRpm: 100 },
    maxDisplayRpm: 8000,
    vehicleMassKg: 1430, // JDM kerb weight
    dragAreaCdA: 0.6, // estimate: reproduces the 275 km/h top speed at 330 PS
    rollingCoeff: 0.013,
    wheelRadiusM: 0.321, // 265/30 R19
    flywheelInertia: 0.12, // FL5 flywheel: 18% less inertia than the FK8's
    drivetrainEfficiency: 0.9,
    /** Flat-plane inline-4: firing order 1-3-4-2, one firing every 180° */
    cylinders: [
      { id: 1, bank: 'left', bankIndex: 0, firingAngle: 0 },
      { id: 2, bank: 'left', bankIndex: 1, firingAngle: 540 },
      { id: 3, bank: 'left', bankIndex: 2, firingAngle: 180 },
      { id: 4, bank: 'left', bankIndex: 3, firingAngle: 360 },
    ],
    // 420 Nm plateau 2,600–4,000 RPM, 330 PS (357 Nm) at 6,500 RPM (Honda data). Below 2,000 RPM
    // (unpublished) the values are the physics model's, where the turbo hasn't spooled yet.
    torqueCurve: [
      [750, 140],
      [1000, 150],
      [1500, 185],
      [2000, 345],
      [2600, 420],
      [4000, 420],
      [4500, 412],
      [5000, 400],
      [5500, 388],
      [6000, 373],
      [6500, 357],
      [7000, 322],
      [7300, 280],
    ],
    transmissions: {
      // The Type R is manual-only; the 'dct' slot is the same gearbox with automatic rev-matching
      dct: {
        label: '6MT · Rev-Match',
        shortLabel: 'Rev-Match',
        gears: [3.625, 2.115, 1.529, 1.125, 0.911, 0.734],
        finalDrive: 4.105,
        upshiftCutMs: 120,
        downshiftBlipMs: 150,
      },
      manual: {
        label: '6-Speed Manual',
        shortLabel: '6MT',
        gears: [3.625, 2.115, 1.529, 1.125, 0.911, 0.734],
        finalDrive: 4.105,
        upshiftCutMs: 150,
        downshiftBlipMs: 0,
      },
    },
    audio: {
      runnerDelays48k: [40, 42, 41, 43],
      bankLeftLen48k: 132,
      bankRightLen48k: 136,
      tailpipeLen48k: 100,
      pulseBaseWidth: 150,
      pulseHarmonicBoost: 1.1,
      intakeSweepBaseHz: 480,
      intakeSweepTopHz: 1250,
      intakeStage2StartRpm: 4000,
      intakeGain: 0.6,
      exhaustMidFormantBaseHz: 480,
      exhaustHighFormantBaseHz: 1400,
      starterCompressionsPerRev: 2,
      eqLowGainDb: 4.5,
      eqMidFreqHz: 700,
      eqMidGainDb: 2.8,
      eqHighFreqHz: 2500,
      eqHighGainDb: 2.6,
    },
  },
};

export const ENGINE_LIST: readonly EngineProfile[] = [
  ENGINES['porsche-gt3'],
  ENGINES['ferrari-12cilindri'],
  ENGINES['lambo-temerario'],
  ENGINES['supra-2jz'],
  ENGINES['rx7-13b'],
  ENGINES['lexus-lfa'],
  ENGINES['honda-fl5'],
];

export function sampleMaxTorqueNm(profile: EngineProfile, rpm: number): number {
  const curve = profile.torqueCurve;
  if (rpm <= curve[0][0]) return curve[0][1];
  const last = curve[curve.length - 1];
  if (rpm >= last[0]) return last[1];

  for (let i = 0; i < curve.length - 1; i++) {
    const [r0, t0] = curve[i];
    const [r1, t1] = curve[i + 1];
    if (rpm >= r0 && rpm <= r1) {
      const alpha = (rpm - r0) / (r1 - r0);
      return t0 + (t1 - t0) * alpha;
    }
  }
  return 0;
}

/** Ordinal label for an engine order (1st, 2nd, 3rd, 4th, …). */
export function formatOrderLabel(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'}`;
}

export function rpmToHorsepower(rpm: number, torqueNm: number): number {
  return (torqueNm * rpm) / 7023.5;
}
