/**
 * Physics-based engine audio — a JavaScript port of the gas-dynamics and synthesizer
 * pipeline from AngeTheGreat's engine-sim (https://github.com/ange-yaghi/engine-sim, MIT).
 *
 * Per cylinder: an ideal-gas combustion chamber whose volume follows slider-crank kinematics,
 * intake/exhaust runners, cam-driven valves with flow-bench (CFM vs lift) tables, and a
 * turbulent flame front. Gas moves between plenum → intake runner → chamber → exhaust runner →
 * collector → atmosphere through compressible (choked / subsonic) orifices with momentum.
 * The audio signal is each cylinder's exhaust-runner gauge pressure (+ dynamic pressure),
 * delayed by pipe length / speed of sound and attenuated by 1/L², then run through
 * engine-sim's synthesizer chain (anti-alias, jitter, DC block, derivative/air-noise mix).
 * Impulse-response convolution and the leveling filter run after this node on the main graph.
 *
 * Revify differences: crank speed is supplied by the main-thread drivetrain (instead of
 * engine-sim's rigid-body crank solver), and turbocharged engines get boost as plenum source
 * pressure plus turbine back-pressure (engine-sim has no turbo model).
 *
 * Copyright 2022 AngeTheGreat (Ange Yaghi) — original C++ under the MIT License; see
 * /impulse-responses/LICENSE-engine-sim.txt.
 */

// ---------------------------------------------------------------- units (SI) & constants
const R = 8.31446261815324;
const PI = Math.PI;
const ATM = 101325;
const T_AMBIENT = 298.15; // 25 °C
const T_WALL = 273.15 + 90; // cylinder wall temperature
const AIR_MOLAR_MASS = 0.02897; // kg/mol
const DOF = 5;
const HALF_DOF = 0.5 * DOF;
const HCR = 1 + 2 / DOF; // 1.4
const CHOKED_LIMIT = Math.pow(2 / (HCR + 1), HCR / (HCR - 1));
const CHOKED_RATE = Math.sqrt(HCR) * Math.pow(2 / (HCR + 1), (HCR + 1) / (2 * (HCR - 1)));
const INCH = 0.0254;
const THOU = INCH / 1000;
const CC = 1e-6;
const SCFM = (0.002641 * 453.59237) / 60; // mol/s
const IN_H2O = 3386.3886666666713 * 0.0734824;
const IN_HG = 3386.3886666666713;
const SPEED_OF_SOUND = 343;

const FUEL_MOLAR_MASS = 0.1; // kg/mol
const FUEL_ENERGY_DENSITY = 48.1e6; // J/kg
const FUEL_MOLECULAR_AFR = 25 / 2;

// Subsonic orifice flow function sqrt(2γ/(γ-1) · s(s - r)), s = r^(1/γ), tabulated on r ∈ [choked, 1]
const FLOW_LUT_SIZE = 4096;
const FLOW_LUT = new Float64Array(FLOW_LUT_SIZE + 1);
for (let i = 0; i <= FLOW_LUT_SIZE; i++) {
  const r = CHOKED_LIMIT + (1 - CHOKED_LIMIT) * (i / FLOW_LUT_SIZE);
  const s = Math.pow(r, 1 / HCR);
  FLOW_LUT[i] = Math.sqrt(Math.max(0, ((2 * HCR) / (HCR - 1)) * s * (s - r)));
}
const FLOW_LUT_SCALE = FLOW_LUT_SIZE / (1 - CHOKED_LIMIT);

function clamp01(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** engine-sim GasSystem::flowConstant — k such that `targetFlow` (mol/s) passes at the given pressure drop. */
function flowConstant(targetFlow, P, pressureDrop, T) {
  const p0 = P;
  const pT = P - pressureDrop;
  const ratio = pT / p0;
  let rate;
  if (ratio <= CHOKED_LIMIT) {
    rate = CHOKED_RATE;
  } else {
    rate = Math.sqrt(((2 * HCR) / (HCR - 1)) * (1 - Math.pow(ratio, (HCR - 1) / HCR))) * Math.pow(ratio, 1 / HCR);
  }
  rate *= p0 / Math.sqrt(R * T);
  return targetFlow / rate;
}
const k28inH2O = (cfm) => flowConstant(cfm * SCFM, ATM, 28 * IN_H2O, T_AMBIENT);
const kCarb = (cfm) => flowConstant(cfm * SCFM, ATM, 1.5 * IN_HG, T_AMBIENT);

/** engine-sim GasSystem::flowRate (mol/s, signed: + means 0 → 1). */
function flowRate(k, P0, P1, T0, T1) {
  if (k === 0) return 0;
  let dir, Tup, pUp, pDown;
  if (P0 > P1) {
    dir = 1;
    Tup = T0;
    pUp = P0;
    pDown = P1;
  } else {
    dir = -1;
    Tup = T1;
    pUp = P1;
    pDown = P0;
  }
  if (pUp <= 0 || Tup <= 0) return 0;
  const ratio = pDown / pUp;
  let rate;
  if (ratio <= CHOKED_LIMIT) {
    rate = CHOKED_RATE;
  } else {
    const x = (ratio - CHOKED_LIMIT) * FLOW_LUT_SCALE;
    const i = x | 0;
    rate = i >= FLOW_LUT_SIZE ? 0 : FLOW_LUT[i] + (FLOW_LUT[i + 1] - FLOW_LUT[i]) * (x - i);
  }
  return (dir * pUp * k * rate) / Math.sqrt(R * Tup);
}

// ---------------------------------------------------------------- GasSystem
class GasSystem {
  constructor() {
    this.n = 0;
    this.E = 0; // internal (thermal) kinetic energy, J
    this.V = 0;
    this.mx = 0; // bulk momentum
    this.my = 0;
    this.pFuel = 0;
    this.pInert = 1;
    this.pO2 = 0;
    this.width = 1;
    this.height = 1;
    this.dx = 1;
    this.dy = 0;
  }

  initialize(P, V, T, fuel = 0, inert = 1, o2 = 0) {
    this.V = V;
    this.n = (P * V) / (R * T);
    this.E = T * HALF_DOF * this.n * R;
    this.mx = this.my = 0;
    this.pFuel = fuel;
    this.pInert = inert;
    this.pO2 = o2;
  }

  reset(P, T, fuel = 0, inert = 1, o2 = 0) {
    this.n = (P * this.V) / (R * T);
    this.E = T * HALF_DOF * this.n * R;
    this.mx = this.my = 0;
    this.pFuel = fuel;
    this.pInert = inert;
    this.pO2 = o2;
  }

  setGeometry(width, height, dx, dy) {
    this.width = width;
    this.height = height;
    this.dx = dx;
    this.dy = dy;
  }

  pressure() {
    return this.V !== 0 ? this.E / (HALF_DOF * this.V) : 0;
  }

  temperature() {
    return this.n === 0 ? 0 : this.E / (HALF_DOF * this.n * R);
  }

  mass() {
    return AIR_MOLAR_MASS * this.n;
  }

  c() {
    if (this.n === 0 || this.E === 0) return 0;
    const density = (AIR_MOLAR_MASS * this.n) / this.V;
    return Math.sqrt((this.pressure() * HCR) / density);
  }

  bulkKineticEnergy() {
    const m = this.mass();
    if (m === 0) return 0;
    const vx = this.mx / m;
    const vy = this.my / m;
    return 0.5 * m * (vx * vx + vy * vy);
  }

  /** Stagnation-pressure rise for flow toward (dx, dy) — isentropic, γ = 1.4 ⇒ x^3.5. */
  dynamicPressure(dx, dy) {
    if (this.n === 0 || this.E === 0) return 0;
    const m = this.mass();
    const v = (dx * this.mx + dy * this.my) / m;
    if (v <= 0) return 0;
    const P = this.pressure();
    const density = m / this.V;
    const c2 = (P * HCR) / density;
    const x = 1 + ((HCR - 1) / 2) * ((v * v) / c2);
    const x2 = x * x;
    const x3 = x2 * x;
    return P * (Math.sqrt(x3 * x3 * x) - 1);
  }

  kineticEnergyPerMol() {
    return this.n === 0 ? 0 : this.E / this.n;
  }

  /** Adiabatic work from a volume change (engine-sim's cube approximation). */
  changeVolume(dV) {
    const L = Math.cbrt(this.V + dV);
    const surface = L * L;
    const dL = -dV / surface;
    this.E += dL * this.pressure() * surface;
    this.V += dV;
  }

  setVolume(V) {
    this.changeVolume(V - this.V);
  }

  loseN(dn, ePerMol) {
    this.E -= ePerMol * dn;
    this.n -= dn;
    if (this.n < 0) this.n = 0;
  }

  gainN(dn, ePerMol, fuel, inert, o2) {
    const next = this.n + dn;
    const cur = this.n;
    this.E += dn * ePerMol;
    this.n = next;
    if (next !== 0) {
      this.pFuel = (this.pFuel * cur + dn * fuel) / next;
      this.pInert = (this.pInert * cur + dn * inert) / next;
      this.pO2 = (this.pO2 * cur + dn * o2) / next;
    } else {
      this.pFuel = this.pInert = this.pO2 = 0;
    }
  }

  dissipateExcessVelocity() {
    const m = this.mass();
    if (m === 0) return;
    const vx = this.mx / m;
    const vy = this.my / m;
    const v2 = vx * vx + vy * vy;
    const c = this.c();
    const c2 = c * c;
    if (c2 >= v2 || v2 === 0) return;
    const k = Math.sqrt(c2 / v2);
    this.mx *= k;
    this.my *= k;
    this.E += 0.5 * m * (v2 - c2);
    if (this.E < 0) this.E = 0;
  }

  updateVelocity(dt, beta) {
    if (this.n === 0) return;
    const depth = this.V / (this.width * this.height);
    const { dx, dy } = this;
    const p0 = this.dynamicPressure(dx, dy) * (this.height * depth);
    const p1 = this.dynamicPressure(-dx, -dy) * (this.height * depth);
    const p2 = this.dynamicPressure(dy, dx) * (this.width * depth);
    const p3 = this.dynamicPressure(-dy, -dx) * (this.width * depth);
    const dmx = p0 * dx - p1 * dx + p2 * dy - p3 * dy;
    const dmy = p0 * dy - p1 * dy + p2 * dx - p3 * dx;
    const m = this.mass();
    const inv = 1 / m;
    const v0x = this.mx * inv;
    const v0y = this.my * inv;
    this.mx -= dmx * dt * beta;
    this.my -= dmy * dt * beta;
    const v1x = this.mx * inv;
    const v1y = this.my * inv;
    this.E -= 0.5 * m * (v1x * v1x - v0x * v0x);
    this.E -= 0.5 * m * (v1y * v1y - v0y * v0y);
    if (this.E < 0) this.E = 0;
  }

  /** Combustion: 25 O2 + 2 C8H16 → 16 CO2 + 18 H2O. Returns moles of fuel burned. */
  react(n, gFuel, gO2) {
    const lFuel = gFuel * n;
    const lO2 = gO2 * n;
    const sFuel = this.pFuel * this.n;
    const sO2 = this.pO2 * this.n;
    const sInert = this.pInert * this.n;
    const sN = this.n;
    const aFuel = Math.min(sFuel, lFuel, (2 / 25) * lO2);
    const aO2 = Math.min(sO2, lO2, (25 / 2) * lFuel);
    const reactants = aFuel + aO2;
    const products = ((16 + 18) / (25 + 2)) * reactants;
    const dn = products - reactants;
    this.n += dn;
    const newN = sN + dn;
    if (newN !== 0) {
      this.pFuel = (sFuel - aFuel) / newN;
      this.pInert = (sInert + products) / newN;
      this.pO2 = (sO2 - aO2) / newN;
    } else {
      this.pFuel = this.pInert = this.pO2 = 0;
    }
    return aFuel;
  }
}

/** engine-sim GasSystem::flow(FlowParameters) — orifice flow with momentum transfer. Returns signed moles. */
function flowBetween(k, dt, s0, s1, area0, area1, dirX, dirY) {
  const P0 = s0.pressure() + s0.dynamicPressure(dirX, dirY);
  const P1 = s1.pressure() + s1.dynamicPressure(-dirX, -dirY);
  let src, snk, dx, dy, srcArea, snkArea, direction, pSrc, pSnk;
  if (P0 > P1) {
    src = s0; snk = s1; dx = dirX; dy = dirY; srcArea = area0; snkArea = area1; direction = 1; pSrc = P0; pSnk = P1;
  } else {
    src = s1; snk = s0; dx = -dirX; dy = -dirY; srcArea = area1; snkArea = area0; direction = -1; pSrc = P1; pSnk = P0;
  }
  if (src.n <= 0) return 0;
  let flow = dt * flowRate(k, pSrc, pSnk, src.temperature(), snk.temperature());
  if (flow < 0) flow = 0;
  else if (flow > 0.9 * src.n) flow = 0.9 * src.n;
  const fraction = flow / src.n;
  const fractionVolume = fraction * src.V;
  const fractionMass = fraction * src.mass();

  if (flow !== 0) {
    const eBulkSrc0 = src.bulkKineticEnergy();
    const eBulkSnk0 = snk.bulkKineticEnergy();
    const ePerMol = src.kineticEnergyPerMol();
    snk.gainN(flow, ePerMol, src.pFuel, src.pInert, src.pO2);
    src.loseN(flow, ePerMol);
    const dpx = src.mx * fraction;
    const dpy = src.my * fraction;
    src.mx -= dpx;
    src.my -= dpy;
    snk.mx += dpx;
    snk.my += dpy;
    const eBulkSrc1 = src.bulkKineticEnergy();
    const eBulkSnk1 = snk.bulkKineticEnergy();
    snk.E -= eBulkSrc1 + eBulkSnk1 - (eBulkSrc0 + eBulkSnk0);
  }

  const srcMass = src.mass();
  const snkMass = snk.mass();
  const cSrc = src.c();
  const cSnk = snk.c();
  const srcM0x = src.mx;
  const srcM0y = src.my;
  const snkM0x = snk.mx;
  const snkM0y = snk.my;

  if (snkArea !== 0) {
    let v = fractionVolume / snkArea / dt;
    v = v < 0 ? 0 : v > cSnk ? cSnk : v;
    snk.mx += v * dx * fractionMass;
    snk.my += v * dy * fractionMass;
  }
  if (srcArea !== 0 && srcMass !== 0) {
    let v = fractionVolume / srcArea / dt;
    v = v < 0 ? 0 : v > cSrc ? cSrc : v;
    src.mx += v * dx * fractionMass;
    src.my += v * dy * fractionMass;
  }
  if (srcMass !== 0) {
    const inv = 1 / srcMass;
    const v0x = srcM0x * inv, v0y = srcM0y * inv, v1x = src.mx * inv, v1y = src.my * inv;
    src.E -= 0.5 * srcMass * (v1x * v1x - v0x * v0x + v1y * v1y - v0y * v0y);
  }
  if (snkMass > 0) {
    const inv = 1 / snkMass;
    const v0x = snkM0x * inv, v0y = snkM0y * inv, v1x = snk.mx * inv, v1y = snk.my * inv;
    snk.E -= 0.5 * snkMass * (v1x * v1x - v0x * v0x + v1y * v1y - v0y * v0y);
  }
  if (snk.E < 0) snk.E = 0;
  if (src.E < 0) src.E = 0;
  return flow * direction;
}

// ---------------------------------------------------------------- filters (engine-sim)
class ButterworthLowPass {
  constructor(fc, fs) {
    this.x1 = this.x2 = this.x3 = this.x4 = 0;
    this.y1 = this.y2 = this.y3 = this.y4 = 0;
    this.set(fc, fs);
  }
  set(fc, fs) {
    const f = Math.tan((PI * Math.min(fc, fs * 0.49)) / fs);
    const f2 = f * f, f3 = f2 * f, f4 = f2 * f2;
    const m = -2 * Math.cos((5 * PI) / 8);
    const n = -2 * Math.cos((7 * PI) / 8);
    const a0 = 1 + (m + n) * f + (2 + n * m) * f2 + (m + n) * f3 + f4;
    this.a1 = (-4 - 2 * (n + m) * f + 2 * (m + n) * f3 + 4 * f4) / a0;
    this.a2 = (6 - 2 * (2 + m * n) * f2 + 6 * f4) / a0;
    this.a3 = (-4 + 2 * (m + n) * f - 2 * (m + n) * f3 + 4 * f4) / a0;
    this.a4 = (1 - (n + m) * f + (2 + m * n) * f2 - (m + n) * f3 + f4) / a0;
    this.g = f4 / a0;
  }
  f(x) {
    const y =
      this.g * (x + 4 * this.x1 + 6 * this.x2 + 4 * this.x3 + this.x4) -
      this.a1 * this.y1 - this.a2 * this.y2 - this.a3 * this.y3 - this.a4 * this.y4;
    this.x4 = this.x3; this.x3 = this.x2; this.x2 = this.x1; this.x1 = x;
    this.y4 = this.y3; this.y3 = this.y2; this.y2 = this.y1; this.y1 = y;
    return y;
  }
  reset() {
    this.x1 = this.x2 = this.x3 = this.x4 = this.y1 = this.y2 = this.y3 = this.y4 = 0;
  }
}

class OnePoleLowPass {
  constructor(fc, fs) {
    this.y = 0;
    const rc = 1 / (fc * 2 * PI);
    const dt = 1 / fs;
    this.alpha = dt / (rc + dt);
  }
  f(x) {
    this.y = this.alpha * x + (1 - this.alpha) * this.y;
    return this.y;
  }
}

class JitterFilter {
  constructor(maxJitter, fc, fs) {
    this.max = maxJitter;
    this.history = new Float64Array(maxJitter);
    this.offset = 0;
    this.noise = new ButterworthLowPass(fc, fs);
    this.scale = 0;
  }
  f(sample) {
    const max = this.max;
    this.history[this.offset] = sample;
    if (++this.offset >= max) this.offset = 0;
    const s = this.noise.f(Math.random() * (max - 1) * this.scale);
    const s0 = Math.min(max - 1, Math.max(0, Math.floor(s)));
    const s1 = Math.min(max - 1, Math.max(0, Math.ceil(s)));
    const frac = s - s0;
    let i0 = s0 + this.offset;
    let i1 = s1 + this.offset;
    if (i0 >= max) i0 -= max;
    if (i1 >= max) i1 -= max;
    return this.history[i1] * frac + this.history[i0] * (1 - frac);
  }
}

class DelayLine {
  constructor(samples) {
    this.buf = new Float64Array(Math.max(1, samples));
    this.i = 0;
  }
  f(x) {
    const out = this.buf[this.i];
    this.buf[this.i] = x;
    if (++this.i >= this.buf.length) this.i = 0;
    return out;
  }
}

// ---------------------------------------------------------------- engine model
/** engine-sim harmonic cam lobe: lift(θcam) = L·(0.5 + 0.5·cos(kθ))^γ. */
function makeLobe(dur50Deg, liftThou, gamma) {
  const lift = liftThou * THOU;
  const angle = (dur50Deg * PI) / 180 / 4; // half duration, cam radians
  const s = Math.pow((2 * 50 * THOU) / lift, 1 / gamma) - 1;
  const k = Math.acos(s) / angle;
  const extents = PI / k;
  return { lift, k, extents, gamma };
}

function lobeLift(lobe, camAngle) {
  // camAngle: cam radians from lobe centre, wrapped to [-π, π)
  const x = Math.abs(camAngle);
  if (x >= lobe.extents) return 0;
  return lobe.lift * Math.pow(0.5 + 0.5 * Math.cos(lobe.k * x), lobe.gamma);
}

/** Piecewise-linear sample table ([x, y] pairs, ascending x). */
function sampleTable(table, x) {
  if (x <= table[0][0]) return table[0][1];
  const last = table[table.length - 1];
  if (x >= last[0]) return last[1];
  for (let i = 0; i < table.length - 1; i++) {
    const a = table[i];
    const b = table[i + 1];
    if (x <= b[0]) return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
  }
  return last[1];
}

const wrapPi = (a) => {
  a %= 2 * PI;
  if (a < -PI) a += 2 * PI;
  else if (a >= PI) a -= 2 * PI;
  return a;
};

// Gasoline laminar burning velocity (engine-sim Fuel::laminarBurningVelocity)
function laminarBurningVelocity(molecularAfr, T, P) {
  const er = molecularAfr / FUEL_MOLECULAR_AFR;
  const alpha = 2.4 - 0.271 * Math.pow(er, 3.51);
  const beta = -0.357 + 0.14 * Math.pow(er, 2.77);
  const SL0 = 0.305 + -0.549 * (er - 1.21) * (er - 1.21);
  return SL0 * Math.pow(T / 298, alpha) * Math.pow(P / ATM, beta);
}
// turbulence_to_flame_speed_ratio_default: (0 → 3), then 1.5·x from x = 5
const turbulenceToFlameSpeedRatio = (x) => (x <= 0 ? 3 : x < 5 ? 3 + (x / 5) * (7.5 - 3) : 1.5 * x);


// ---------------------------------------------------------------- turbocharger (Revify extension)
// Premixed charge composition (engine-sim Intake::process)
const MIX_AFR = 0.8 * FUEL_MOLECULAR_AFR * 4;
const MIX_AIR = MIX_AFR / (1 + MIX_AFR);
const MIX_FUEL = 1 - MIX_AIR;
const MIX_INERT = MIX_AIR * 0.75;
const MIX_O2 = MIX_AIR * 0.25;
// Intake air (fuel is injected per cylinder; MIX_FUEL/MIX_O2 keeps engine-sim's charge ratio)
const AIR_INERT = 0.75;
const AIR_O2 = 0.25;
const FUEL_PER_O2 = MIX_FUEL / MIX_O2;
// Afterfire: unburnt fuel + oxygen in a hot exhaust runner burns quickly (bangs on ignition cut)
const AFTERFIRE_MIN_T = 900; // K
const AFTERFIRE_RATE = 600; // 1/s at full temperature margin
const CP_AIR = 1005; // J/(kg·K)
const CP_MOLAR = (HALF_DOF + 1) * R; // J/(mol·K), dof 5
const KAPPA = (HCR - 1) / HCR; // 0.2857

/** Band-pass state-variable filter for flow noise. */
class Svf {
  constructor() {
    this.low = 0;
    this.band = 0;
  }
  f(x, fc, q, fs) {
    const f = 2 * Math.sin((PI * Math.min(fc, fs * 0.4)) / fs);
    const high = x - this.low - this.band / q;
    this.band += f * high;
    this.low += f * this.band;
    return this.band;
  }
}

/**
 * Lumped turbocharger:
 *  - Turbine in the exhaust outlet (nozzle orifice + wastegate). Shaft power from the
 *    collector gas: η_t · ṅ · c_p · T · (1 − (P_atm/P)^((γ−1)/γ)).
 *  - Shaft with inertia J; compressor absorbs ṁ · c_p · ΔT_isentropic / η_c.
 *  - Compressor + charge pipe + throttle as a Moore–Greitzer system: compressor-duct air has
 *    inertia (A/L), the compressor's pressure rise follows the cubic characteristic
 *    Ψ(φ) = ψ0 + H(1 + 1.5x − 0.5x³), x = φ/W − 1. Left of the peak (φ < 2W) the slope is
 *    positive and flow is unstable: a closed throttle with the shaft still spinning drives a
 *    surge limit cycle (flow reversal through the compressor) — the "STUTUTU" flutter.
 *  - Optional blow-off valve venting the charge pipe when it sits far above manifold pressure.
 */
class Turbocharger {
  constructor(t, fs) {
    this.fs = fs;
    this.J = t.inertia;
    this.omegaMax = (t.maxShaftRpm * 2 * PI) / 60;
    this.maxBoostPa = t.maxBoostBar * 1e5;
    this.targetBoostPa = t.targetBoostBar * 1e5;
    // Optional ECU boost map: [rpm, bar] set-points replace the fixed wastegate target
    this.boostTable = t.boostTable || null;
    this.mdotMax = t.chokeFlowKgS;
    this.ductAL = t.inducerAreaM2 / t.ductLengthM;
    this.etaC = t.compressorEfficiency;
    this.etaT = t.turbineEfficiency;
    this.turbineK = kCarb(t.turbineFlowCfm);
    this.wastegateK = kCarb(t.wastegateFlowCfm);
    this.blades = t.blades;
    this.psi0 = 0.35;
    this.H = 0.325; // ψ0 + 2H = 1 at the surge line (peak)
    this.W = t.surgeW ?? 0.2; // surge line at φ = 2W (fraction of the flow scale)
    this.charge = new GasSystem();
    this.charge.initialize(ATM, t.chargeVolumeL / 1000, T_AMBIENT, 0, AIR_INERT, AIR_O2);
    this.charge.setGeometry(Math.sqrt(t.inducerAreaM2), (t.chargeVolumeL / 1000) / Math.sqrt(t.inducerAreaM2), 0, -1);
    this.chargeArea = t.inducerAreaM2 * 2;
    this.bov = t.bov
      ? { k: kCarb(t.bov.flowCfm), openPa: t.bov.openBar * 1e5, open: 0, vent: new GasSystem(), flow: 0, recirculating: !!t.bov.recirculating }
      : null;
    if (this.bov) {
      this.bov.vent.initialize(ATM, 1000, T_AMBIENT);
      this.bov.vent.setGeometry(10, 10, 1, 0);
    }
    this.omega = 0.05 * this.omegaMax;
    this.mdot = 0; // compressor mass flow, kg/s (negative = surge back-flow)
    this.wastegate = 0;
    this.wgCrackPa = t.wastegateCrackBar !== undefined ? t.wastegateCrackBar * 1e5 : 0.1e5;
    this.wgBandPa = t.wastegateBandBar !== undefined ? t.wastegateBandBar * 1e5 : 0.3e5;
    this.wgTau = t.wastegateTau ?? 0.01;
    this.turbineWork = 0; // turbine work this step (J)
    // Sequential twin turbo (e.g. Mazda 13B-REW): the primary runs alone at low RPM; above the
    // switch RPM under load the exhaust and charge control valves open and the (pre-spun) secondary
    // joins. Lumped as one unit whose flow capacity, turbine nozzle, duct and inertia scale up.
    const sq = t.sequential;
    this.sequential = sq
      ? {
          switchRpm: sq.switchRpm,
          hysteresisRpm: sq.hysteresisRpm ?? 500,
          scale: sq.secondaryScale ?? 2,
          tau: sq.valveTauS ?? 0.12,
        }
      : null;
    this.seq = 0; // 0 = primary only, 1 = both turbos
    this.base = { mdotMax: this.mdotMax, turbineK: this.turbineK, J: this.J, ductAL: this.ductAL };
    this.engineRpm = 0;
    this.load = 0;
    // audio state
    // whine −3 dB vs. the first calibration (0.1) to soften the high-RPM whistle
    this.gains = { whine: 0.0708, whoosh: 0.18, chuff: 1.6, thump: 0.35, hiss: 0.25, ...(t.soundMix || {}) };
    // Lift-off flutter (surge chuff + thump) has its own level, independent of whine/whoosh
    this.flutterGain = t.flutterGain ?? 1;
    // Surge pulse tracking: the first chuff of an event is emphasised, later ones fade
    this.reversing = false;
    this.forwardTime = 1;
    this.pulseIndex = 0;
    this.pulseEmphasis = 1;
    this.parts = new Float64Array(5);
    this.phase = 0;
    this.prevMdot = 0;
    this.whoosh = new Svf();
    this.chuff = new Svf();
    this.hiss = new Svf();
    this.thump = 0;
  }

  /** Compressor pressure rise (Pa) at mass flow `mdot` for the current shaft speed. */
  pressureRise(mdot) {
    const sp = Math.max(0.03, this.omega / this.omegaMax);
    const phi = mdot / (sp * this.mdotMax);
    const surgePhi = 2 * this.W;
    let psi;
    if (phi <= surgePhi) {
      // Moore–Greitzer cubic: positive slope ⇒ unstable (surge) region, incl. reverse flow
      const x = phi / this.W - 1;
      psi = this.psi0 + this.H * (1 + 1.5 * x - 0.5 * x * x * x);
    } else {
      // Stable side of the map: falls from the peak to zero rise at choke (φ = 1)
      const y = (phi - surgePhi) / (1 - surgePhi);
      psi = Math.max(-0.6, 1 - y * y);
    }
    return sp * sp * this.maxBoostPa * psi;
  }

  /** Exhaust outlet through turbine nozzle + wastegate (called per fluid sub-step). */
  exhaustOutlet(ex, fdt, outletScale) {
    ex.atm.reset(ATM, T_AMBIENT);
    const pIn = ex.sys.pressure();
    // The lumped collector has no header heat loss; real turbine-inlet EGT tops out ~1,250 K
    const tIn = Math.min(ex.sys.temperature(), 1250);
    const nT = -flowBetween(this.turbineK * outletScale, fdt, ex.atm, ex.sys, 10, ex.collectorArea, 1, 0);
    if (nT > 0 && pIn > ATM) {
      // Turbine extracts work from the expanding gas
      const w = this.etaT * nT * CP_MOLAR * tIn * (1 - Math.pow(ATM / pIn, KAPPA));
      this.turbineWork += w;
    }
    if (this.wastegate > 0.001) {
      ex.atm.reset(ATM, T_AMBIENT);
      flowBetween(this.wastegateK * this.wastegate * outletScale, fdt, ex.atm, ex.sys, 10, ex.collectorArea, 1, 0);
    }
  }

  /** BOV vent (per fluid sub-step). */
  vent(fdt) {
    const b = this.bov;
    if (!b || b.open < 0.002) {
      if (b) b.flow = 0;
      return;
    }
    b.vent.reset(ATM, T_AMBIENT);
    const n = -flowBetween(b.k * b.open, fdt, b.vent, this.charge, 10, this.chargeArea, 1, 0);
    b.flow = Math.max(0, n) / fdt; // mol/s out of the vent
  }

  /** Shaft, compressor duct and charge pipe — once per sim step. Returns turbo audio sample. */
  update(dt, plenumPressure) {
    const ch = this.charge;
    const pCharge = ch.pressure();
    const sq = this.sequential;
    if (sq) {
      const on = this.engineRpm >= sq.switchRpm && this.load > 0.6;
      const off = this.engineRpm < sq.switchRpm - sq.hysteresisRpm || this.load < 0.3;
      const target = on ? 1 : off ? 0 : this.seq >= 0.5 ? 1 : 0;
      this.seq += (target - this.seq) * Math.min(1, dt / sq.tau);
      const s = 1 + (sq.scale - 1) * this.seq;
      this.mdotMax = this.base.mdotMax * s;
      this.turbineK = this.base.turbineK * s;
      this.J = this.base.J * s;
      this.ductAL = this.base.ductAL * s;
    }
    const sp = this.omega / this.omegaMax;

    // Greitzer duct momentum: d(ṁ)/dt = (A/L)·(ΔP_c(ṁ) − (P_charge − P_atm))
    const dP = this.pressureRise(this.mdot) - (pCharge - ATM);
    this.mdot += this.ductAL * dP * dt;
    const mdotLimit = 1.3 * this.mdotMax;
    if (this.mdot > mdotLimit) this.mdot = mdotLimit;
    else if (this.mdot < -mdotLimit) this.mdot = -mdotLimit;

    // Mass into / out of the charge pipe
    const pr = Math.max(1, pCharge / ATM);
    const tOut = T_AMBIENT * (1 + (Math.pow(pr, KAPPA) - 1) / this.etaC);
    const dn = (this.mdot / AIR_MOLAR_MASS) * dt;
    if (dn > 0) ch.gainN(dn, HALF_DOF * R * tOut, 0, AIR_INERT, AIR_O2);
    else if (dn < 0) ch.loseN(Math.min(-dn, 0.5 * ch.n), ch.kineticEnergyPerMol());
    // Intercooler: charge relaxes toward ambient + 15 K
    const tTarget = T_AMBIENT + 15;
    ch.E += (tTarget - ch.temperature()) * HALF_DOF * ch.n * R * Math.min(1, dt / 0.25);

    // Shaft power balance
    const compressorPower =
      this.mdot > 0
        ? (this.mdot * CP_AIR * T_AMBIENT * (Math.pow(pr, KAPPA) - 1)) / this.etaC
        : Math.abs(this.mdot) * CP_AIR * T_AMBIENT * 0.16 * sp; // churning during surge brakes the shaft
    const turbinePower = this.turbineWork / dt;
    this.turbineWork = 0;
    const windage = 2e-9 * this.omega * this.omega * this.omega;
    const torque = (turbinePower - compressorPower - windage) / Math.max(this.omega, 200);
    this.omega += (torque / this.J) * dt;
    if (this.omega < 0) this.omega = 0;
    if (this.omega > 1.08 * this.omegaMax) this.omega = 1.08 * this.omegaMax;

    // Wastegate actuator: opening follows boost error within a spring band; first-order response
    if (this.boostTable) this.targetBoostPa = sampleTable(this.boostTable, this.engineRpm) * 1e5;
    const wgTarget = clamp01((pCharge - ATM - (this.targetBoostPa - this.wgCrackPa)) / this.wgBandPa);
    this.wastegate += (wgTarget - this.wastegate) * Math.min(1, dt / this.wgTau);

    // Blow-off valve: diaphragm opens on charge − manifold pressure (~20 ms)
    if (this.bov) {
      const target = clamp01((pCharge - plenumPressure - this.bov.openPa) / 0.25e5);
      this.bov.open += (target - this.bov.open) * Math.min(1, dt / 0.02);
    }

    // ---- sound (intake side; bypasses the tailpipe impulse response)
    const fs = this.fs;
    const flowN = this.mdot / this.mdotMax;
    // Compressor blade-pass whine + 2nd harmonic
    const bpf = (this.omega / (2 * PI)) * this.blades;
    this.phase += (2 * PI * bpf) / fs;
    if (this.phase > 2 * PI) this.phase -= 2 * PI;
    const whineAmp = Math.max(0, flowN) * sp * sp;
    // Fade each partial out between 0.35·fs and 0.45·fs so nothing aliases past Nyquist
    // (at 48 kHz a 14 kHz whistle's 2nd harmonic is 28 kHz → fully faded)
    const fadeLo = 0.35 * fs;
    const fadeSpan = 0.1 * fs;
    const g1 = clamp01((fadeLo + fadeSpan - bpf) / fadeSpan);
    const g2 = clamp01((fadeLo + fadeSpan - 2 * bpf) / fadeSpan);
    const whine = whineAmp * (g1 * Math.sin(this.phase) + 0.3 * g2 * Math.sin(2 * this.phase));
    // Inlet whoosh: broadband flow noise
    const noise = 2 * Math.random() - 1;
    const whoosh = this.whoosh.f(noise, 1200 + 2600 * sp, 0.8, fs) * Math.abs(flowN) * sp;
    // Surge: reversed flow chuffing out of the inlet + monopole thump (dṁ/dt)
    const dmdt = (this.mdot - this.prevMdot) * fs;
    this.prevMdot = this.mdot;
    // Surge energy scales with the compressor's pressure rise (∝ shaft speed²)
    const surgeScale = sp * sp;
    this.thump += ((dmdt / this.mdotMax / 400) * surgeScale - this.thump) * 0.05;
    const reverse = Math.max(0, -flowN);
    const chuff = this.chuff.f(noise, 700 + 900 * sp, 0.9, fs) * (reverse * 2.2 * surgeScale + Math.abs(this.thump) * 0.6);
    // Count surge pulses (forward → reverse flow). A new event starts after 0.3 s of forward flow.
    if (this.mdot < 0) {
      if (!this.reversing) {
        this.reversing = true;
        this.pulseIndex = this.forwardTime > 0.3 ? 1 : this.pulseIndex + 1;
        this.pulseEmphasis = 1 + 1.5 * Math.pow(0.4, this.pulseIndex - 1); // ×2.5, ×1.6, ×1.24, …
      }
      this.forwardTime = 0;
    } else {
      this.reversing = false;
      this.forwardTime += dt;
    }
    const flutter = this.flutterGain * this.pulseEmphasis;
    // BOV jet
    let hiss = 0;
    if (this.bov && this.bov.flow > 0) {
      // Jet noise needs jet velocity: scale by the pressure drop across the valve
      const jet = Math.min(1.5, this.bov.flow / ((this.mdotMax / AIR_MOLAR_MASS) * 0.35));
      const velocity = Math.min(1.5, Math.sqrt(Math.max(0, pCharge - ATM) / 0.5e5));
      if (this.bov.recirculating) {
        // Diverter returns the charge to the compressor inlet: no open-air jet, only a soft,
        // duct-muffled rush heard through the intake (~−17 dB vs. an atmospheric BOV, lower band)
        hiss = this.hiss.f(noise, 1100, 0.6, fs) * jet * velocity * 0.22;
      } else {
        hiss = this.hiss.f(noise, 3200, 0.7, fs) * jet * velocity * 1.6;
      }
    }
    const g = this.gains;
    this.parts[0] = whine * g.whine;
    this.parts[1] = whoosh * g.whoosh;
    this.parts[2] = chuff * g.chuff * flutter;
    this.parts[3] = this.thump * g.thump * flutter;
    this.parts[4] = hiss * g.hiss;
    const sum = this.parts[0] + this.parts[1] + this.parts[2] + this.parts[3] + this.parts[4];
    return Math.tanh(sum * 1.2) / 1.2; // soft limit transients
  }
}

/**
 * Induction noise (Revify extension; engine-sim only radiates the exhaust).
 * The intake mouth is a monopole source: far-field pressure ∝ dQ/dt, the rate of change of
 * volume flow drawn in from the atmosphere. Q comes from the gas model's own throttle/airbox
 * inflow, so the pulsation (firing orders, runner tuning, ITB snap) is physical; only the gain,
 * band-limiting and a little broadband flow rush are voicing.
 */
class InductionSound {
  constructor(spec, fs) {
    this.fs = fs;
    this.gain = spec.gain;
    this.rushGain = spec.rushGain ?? 0.15;
    this.flowRef = spec.flowRefMolS; // ~WOT redline inflow, normalises the source
    this.prevQ = 0;
    this.lp = new ButterworthLowPass(spec.lowpassHz ?? 2500, fs);
    this.dc = new OnePoleLowPass(35, fs);
    this.rush = new Svf();
  }
  f(qMolS) {
    const q = qMolS / this.flowRef;
    const dq = (q - this.prevQ) * this.fs * 1e-3; // monopole: d(Q)/dt (scaled per ms)
    this.prevQ = q;
    const tone = this.lp.f(dq);
    const toneHp = tone - this.dc.f(tone);
    const noise = 2 * Math.random() - 1;
    const rush = this.rush.f(noise, 1800, 0.7, this.fs) * Math.max(0, q) * this.rushGain;
    const v = Math.tanh((toneHp + rush) * this.gain * 1.4) / 1.4; // soft-limit transients
    return Number.isFinite(v) ? v : 0;
  }
}

class EngineModel {
  constructor(spec, fs) {
    this.fs = fs;
    this.spec = spec;
    const steps = spec.fluidSteps || 2;
    this.fluidSteps = steps;
    this.dt = 1 / fs;
    this.fdt = this.dt / steps;

    const bore = spec.boreMm / 1000;
    const stroke = spec.strokeMm / 1000;
    this.crankR = stroke / 2;
    this.rod = spec.rodMm / 1000;
    this.boreArea = PI * (bore / 2) * (bore / 2);
    this.bore = bore;
    this.stroke = stroke;
    const displacement = this.boreArea * stroke;
    this.chamberVolume = displacement / (spec.compressionRatio - 1);

    // Head flow (CFM @ 28" H2O vs lift in thou) → k tables in metres (piston engines only)
    if (spec.head && spec.cam) {
      this.intakeFlow = spec.head.intakeFlow.map(([l, cfm]) => [l * THOU, k28inH2O(cfm)]);
      this.exhaustFlow = spec.head.exhaustFlow.map(([l, cfm]) => [l * THOU, k28inH2O(cfm)]);
      this.intakeLobe = makeLobe(spec.cam.intakeDur50, spec.cam.intakeLiftThou, spec.cam.gamma);
      this.exhaustLobe = makeLobe(spec.cam.exhaustDur50, spec.cam.exhaustLiftThou, spec.cam.gamma);
      const rad = (d) => (d * PI) / 180;
      // Lobe centres (crank radians from overlap TDC). With cam phasing (VVT) they move from the
      // low-overlap idle position toward the performance position with RPM and load.
      this.intakeCentrePerf = rad(spec.cam.intakeCentreDeg);
      this.exhaustCentrePerf = rad(spec.cam.exhaustCentreDeg);
      this.intakeCentreIdle = rad(spec.cam.idleIntakeCentreDeg ?? spec.cam.intakeCentreDeg);
      this.exhaustCentreIdle = rad(spec.cam.idleExhaustCentreDeg ?? spec.cam.exhaustCentreDeg);
    } else {
      this.intakeCentrePerf = this.exhaustCentrePerf = this.intakeCentreIdle = this.exhaustCentreIdle = 0;
    }
    this.vvt = 0; // 0 = idle phasing, 1 = performance phasing
    this.intakeCentre = this.intakeCentreIdle;
    this.exhaustCentre = this.exhaustCentreIdle;
    this.timing = spec.timing; // [rpm, deg BTDC]

    // Intake plenum
    const it = spec.intake;
    this.plenum = new GasSystem();
    this.plenum.initialize(ATM, it.plenumL / 1000, T_AMBIENT);
    this.plenum.setGeometry(Math.sqrt(it.plenumAreaCm2 * 1e-4), (it.plenumL / 1000) / Math.sqrt(it.plenumAreaCm2 * 1e-4), 0, -1);
    this.plenumArea = it.plenumAreaCm2 * 1e-4;
    this.intakeK = kCarb(it.intakeFlowCfm);
    this.runnerK = kCarb(it.runnerFlowCfm);
    this.intakeVelocityDecay = it.velocityDecay ?? 0.5;
    this.idlePlate = it.idlePlate ?? 0.9965;
    this.intakeAtmosphere = new GasSystem();
    this.intakeAtmosphere.initialize(ATM, 1000, T_AMBIENT);
    this.intakeAtmosphere.setGeometry(100, 100, 1, 0);

    const intakeRunnerArea = it.runnerAreaIn2 * INCH * INCH;
    this.intakeRunnerArea = intakeRunnerArea;
    const exhaustRunnerArea = spec.exhaustRunner.areaIn2 * INCH * INCH;
    this.exhaustRunnerArea = exhaustRunnerArea;

    // Exhaust systems (one collector per system)
    this.exhausts = [];
    for (let e = 0; e < spec.exhaustSystemCount; e++) {
      const sys = new GasSystem();
      const collectorArea = PI * Math.pow((spec.exhaust.collectorDiaIn * INCH) / 2, 2);
      const length = spec.exhaust.lengthIn * INCH;
      sys.initialize(ATM, collectorArea * length, T_AMBIENT);
      sys.setGeometry(length, Math.sqrt(collectorArea), 1, 0);
      const atm = new GasSystem();
      atm.initialize(ATM, 1000, T_AMBIENT);
      atm.setGeometry(10, 10, 1, 0);
      this.exhausts.push({ sys, atm, collectorArea, length, signal: 0 });
    }
    this.outletK = kCarb(spec.exhaust.outletFlowCfm);
    this.primaryK = kCarb(spec.exhaust.primaryFlowCfm);
    this.exhaustVelocityDecay = spec.exhaust.velocityDecay ?? 1;

    // Cylinders
    this.cyls = spec.cylinders.map((c) => {
      const chamber = new GasSystem();
      const height = this.chamberVolume / this.boreArea;
      chamber.initialize(ATM, this.chamberVolume, T_AMBIENT);
      chamber.setGeometry(Math.sqrt(this.boreArea), height, 1, 0);

      const intakeRunner = new GasSystem();
      // Inertial runners keep the tract's air column as a moving slug; the gas volume is the port
      const manifoldRunnerVolume = it.inertialRunner ? 0 : intakeRunnerArea * it.runnerLengthIn * INCH;
      const totalIntakeVolume = it.headRunnerCc * CC + manifoldRunnerVolume;
      intakeRunner.initialize(ATM, totalIntakeVolume, T_AMBIENT);
      intakeRunner.setGeometry(totalIntakeVolume / intakeRunnerArea, Math.sqrt(intakeRunnerArea), 1, 0);

      const exhaustRunner = new GasSystem();
      const tubeLength = (spec.exhaustRunner.primaryLengthIn + c.headerLenIn) * INCH;
      const totalExhaustVolume = spec.exhaustRunner.headRunnerCc * CC + exhaustRunnerArea * tubeLength;
      exhaustRunner.initialize(ATM, totalExhaustVolume, T_AMBIENT);
      exhaustRunner.setGeometry(totalExhaustVolume / exhaustRunnerArea, Math.sqrt(exhaustRunnerArea), 1, 0);

      const exhaustLength = c.headerLenIn * INCH + spec.exhaust.lengthIn * INCH;
      return {
        tdc: (c.tdcDeg * PI) / 180, // compression TDC within the 4π cycle
        exhaust: c.exhaust,
        rotor: c.rotor,
        soundAttenuation: c.soundAttenuation ?? 1,
        exhaustLength,
        delay: new DelayLine(Math.round((exhaustLength / SPEED_OF_SOUND) * fs)),
        chamber,
        intakeRunner,
        exhaustRunner,
        intakeK: 0,
        exhaustK: 0,
        runnerMdot: 0, // kg/s, plenum → port (inertial runners)
        lit: false,
        prevPhase: 0,
        flame: { travelX: 0, travelY: 0, lastVolume: 0, speed: 0, efficiency: 0, gFuel: 0, gO2: 0 },
      };
    });

    // Wankel rotary: each rotor's three working chambers run a full 4-stroke cycle per rotor
    // revolution (1,080° of eccentric shaft) and share that rotor's intake/exhaust ports + runners.
    // Chamber volume is exactly sinusoidal in the chamber phase φ = ⅔·θ_shaft, so the model runs
    // its cycle clock (0..4π) in chamber phase; ports are timed by the rotor flanks, not cams.
    this.rotary = spec.rotary || null;
    this.phaseRatio = this.rotary ? 2 / 3 : 1;
    this.sources = this.cyls; // what writeToSynthesizer listens to (cylinders or rotor ports)
    if (this.rotary) this.setupRotary(spec, fs);

    this.symmetricFlow = !!spec.symmetricFlow;
    this.flowFlip = false;
    this.work = 0; // indicated work accumulator (J)
    this.peakPressure = 0;
    this.displacement = displacement * spec.cylinders.length;
    this.cycleAngle = 0; // 0..4π
    this.omega = 0; // rad/s
    this.omegaFiltered = 0;
    this.rpmTarget = 0;
    this.throttle = 0;
    this.throttlePlate = 0; // actuator position (read by the cam phasers before it is updated)
    // Rev limiter (decided per firing event, sample-accurate)
    const lim = spec.limiter || { type: 'ignition-hard', windowRpm: 0, hysteresisRpm: 160 };
    this.limiterType = lim.type;
    this.limiterWindow = Math.max(1, lim.windowRpm || 0);
    this.limiterHysteresis = lim.hysteresisRpm ?? 160;
    this.limitRpm = Infinity;
    this.hardCut = false;
    this.cutAccumulator = 0;
    this.shiftCut = false;
    this.cutEvents = 0;
    this.fireEvents = 0;
    this.afterfireJ = 0; // energy released by afterfire (diagnostics)
    this.sparkCut = false;
    this.ignitionOn = false;
    this.boostPa = 0;
    this.audioVolume = spec.exhaust.audioVolume;
    this.outletScale = 1;
    this.turbo = spec.turbo ? new Turbocharger(spec.turbo, fs) : null;
    this.turboSignal = 0;
    this.turboGain = spec.turbo ? spec.turbo.soundGain : 0;
    // Variable-length intake runners (sliding tracts): length follows an RPM schedule via an actuator
    const vr = spec.intake.variableRunner;
    this.variableRunner = vr ? { table: vr.table, tau: vr.actuatorTauS ?? 0.3, lengthIn: sampleTable(vr.table, 0), counter: 0 } : null;
    this.headRunnerVolume = spec.intake.headRunnerCc * CC;
    // Inertial (Helmholtz) runners: each tract's air column is a slug with inertance L/A
    this.inertialRunner = !!spec.intake.inertialRunner;
    this.runnerLossZeta = spec.intake.runnerLossZeta ?? 1.6; // entry + bend + wall friction
    this.runnerLengthM = (this.variableRunner ? this.variableRunner.lengthIn : spec.intake.runnerLengthIn) * INCH;
    // Individual throttle bodies: the plate sits in each runner; the plenum is an open airbox
    this.itb = !!spec.intake.itb;
    this.induction = spec.induction && !spec.turbo ? new InductionSound(spec.induction, fs) : null;
    this.intakeSignal = 0;
    this.inflowMol = 0;

    for (const cyl of this.cyls) {
      cyl.chamber.setVolume(this.cylinderVolume(cyl));
    }
  }

  setupRotary(spec, fs) {
    const ro = this.rotary;
    const ph = (shaftDeg) => ((shaftDeg * PI) / 180) * this.phaseRatio; // shaft degrees → chamber phase
    // Port events in shaft degrees from compression TDC: power BDC 270°, overlap TDC 540°, intake BDC 810°
    const port = (p, open, close) => ({
      k: k28inH2O(p.flowCfm),
      open: ph(open),
      close: ph(close),
      ramp: ph(p.rampDeg),
      minRpm: p.openRpm ?? 0,
    });
    this.exhaustPort = port(ro.exhaust, 270 - ro.exhaust.openBbdc, 540 + ro.exhaust.closeAtdc);
    if (ro.exhaust.apexSwept) this.apexSweptPort(this.exhaustPort, ro, ph);
    this.intakePorts = ro.intake.map((p) => port(p, 540 + p.openAtdc, 810 + p.closeAbdc));
    this.secondaryPorts = this.intakePorts.map((p) => (p.minRpm > 0 ? 0 : 1)); // valve positions
    this.heatScale = ro.heatTransferScale ?? 1;
    const it = spec.intake;
    const units = [];
    for (let r = 0; r < ro.rotors; r++) {
      const intakeRunner = new GasSystem();
      const vIn = it.headRunnerCc * CC + this.intakeRunnerArea * it.runnerLengthIn * INCH;
      intakeRunner.initialize(ATM, vIn, T_AMBIENT);
      intakeRunner.setGeometry(vIn / this.intakeRunnerArea, Math.sqrt(this.intakeRunnerArea), 1, 0);
      const exhaustRunner = new GasSystem();
      const headerLen = (spec.exhaustRunner.primaryLengthIn + 0.5 * (r + 1)) * INCH;
      const vEx = spec.exhaustRunner.headRunnerCc * CC + this.exhaustRunnerArea * headerLen;
      exhaustRunner.initialize(ATM, vEx, T_AMBIENT);
      exhaustRunner.setGeometry(vEx / this.exhaustRunnerArea, Math.sqrt(this.exhaustRunnerArea), 1, 0);
      const exhaustLength = 0.5 * (r + 1) * INCH + spec.exhaust.lengthIn * INCH;
      units.push({
        intakeRunner,
        exhaustRunner,
        exhaust: 0,
        soundAttenuation: 1 - 0.02 * r,
        exhaustLength,
        delay: new DelayLine(Math.round((exhaustLength / SPEED_OF_SOUND) * fs)),
        chambers: [],
      });
    }
    for (const cyl of this.cyls) {
      const u = units[cyl.rotor ?? 0];
      u.exhaust = cyl.exhaust;
      cyl.intakeRunner = u.intakeRunner;
      cyl.exhaustRunner = u.exhaustRunner;
      u.chambers.push(cyl);
    }
    this.rotorUnits = units;
    this.sources = units;
  }

  /**
   * Peripheral port uncovered by the apex seals. The leading apex reaches the port's near edge at EO
   * and the trailing apex (120° of rotor behind) clears its far edge at EC, so the timing fixes the
   * port's span on the trochoid: Δα = (EC − EO)/3 − 120°. Open area = ∫ port width over the arc length
   * behind the apex (|dP/dα| = √(9e² + R² + 6eR·cos 2α)); the outline across the housing is a stadium of
   * width/length `apexSwept.widthToLength` (an approximation — the 13B-REW port outline isn't published).
   */
  apexSweptPort(p, ro, ph) {
    const R = ro.generatingRadiusMm;
    const e = ro.eccentricityMm;
    const ex = ro.exhaust;
    const eo = 270 - ex.openBbdc;
    const spanDeg = (ex.openBbdc + 270 + ex.closeAtdc) / 3 - 120;
    const a0 = ((90 + eo / 3 + 60) * PI) / 180; // leading apex at EO (β = 90° + φ/2, apex = β + 60°)
    const span = (spanDeg * PI) / 180;
    const N = 256;
    const arcAt = new Float64Array(N + 1);
    for (let i = 1; i <= N; i++) {
      const a = a0 + (span * (i - 0.5)) / N;
      arcAt[i] = arcAt[i - 1] + Math.sqrt(9 * e * e + R * R + 6 * e * R * Math.cos(2 * a)) * (span / N);
    }
    const L = arcAt[N];
    const W = L * ex.apexSwept.widthToLength;
    const width = (x) => W - L + 2 * Math.sqrt(Math.max(0, (L / 2) ** 2 - (x - L / 2) ** 2));
    const lut = new Float64Array(N + 1);
    for (let i = 1; i <= N; i++) {
      const xm = 0.5 * (arcAt[i - 1] + arcAt[i]);
      lut[i] = lut[i - 1] + width(xm) * (arcAt[i] - arcAt[i - 1]);
    }
    for (let i = 0; i <= N; i++) lut[i] /= lut[N];
    p.ramp = ph(3 * spanDeg); // apex travel across the port, in chamber phase
    p.lut = lut;
  }

  /** Port open fraction (0..1) at chamber phase `rel`: the rotor flank sweeps across the port edges. */
  portOpen(rel, p) {
    if (rel <= p.open || rel >= p.close) return 0;
    const a = Math.min(1, (rel - p.open) / p.ramp, (p.close - rel) / p.ramp);
    if (p.lut) {
      const x = a * (p.lut.length - 1);
      const i = Math.min(p.lut.length - 2, x | 0);
      return p.lut[i] + (p.lut[i + 1] - p.lut[i]) * (x - i);
    }
    return a * a * (3 - 2 * a);
  }

  /** Fluid sub-step for one rotor: its intake runner feeds whichever chambers face the intake port. */
  rotorFlow(u, dt, runnerK) {
    const ex = this.exhausts[u.exhaust];
    const ir = u.intakeRunner;
    const er = u.exhaustRunner;
    flowBetween(runnerK, dt, this.plenum, ir, this.plenumArea, this.intakeRunnerArea, 1, 0);
    ir.dissipateExcessVelocity();
    for (const cyl of u.chambers) {
      const ch = cyl.chamber;
      const volume = ch.V;
      const cylHeight = volume / this.boreArea;
      // Long, thin rotary chamber: high surface/volume (heatTransferScale)
      const surface = (cylHeight * PI * this.bore + this.boreArea * 2) * this.heatScale;
      ch.E += (T_WALL - ch.temperature()) * surface * 100 * dt;
      if (ch.E < 0) ch.E = 0;
      let intakeFlow = 0;
      if (cyl.intakeK > 0) {
        intakeFlow = flowBetween(cyl.intakeK, dt, ir, ch, this.intakeRunnerArea, volume / cylHeight, 1, 0);
        ir.dissipateExcessVelocity();
        ch.dissipateExcessVelocity();
      }
      if (cyl.exhaustK > 0) {
        flowBetween(cyl.exhaustK, dt, ch, er, volume / cylHeight, this.exhaustRunnerArea, 1, 0);
        ch.dissipateExcessVelocity();
        er.dissipateExcessVelocity();
      }
      ch.updateVelocity(dt, 0.5);
      if (Math.abs(intakeFlow) > 1e-9 && cyl.lit) cyl.lit = false;
      if (cyl.lit) this.burn(cyl, volume, dt);
    }
    flowBetween(this.primaryK, dt, er, ex.sys, this.exhaustRunnerArea, ex.collectorArea, 1, 0);
    ir.updateVelocity(dt, this.intakeVelocityDecay);
    er.updateVelocity(dt, this.exhaustVelocityDecay);
    this.afterfire(er, dt);
  }

  /**
   * Inertial runner: the tract's air column accelerates under the plenum–port pressure difference,
   *   d(ṁ)/dt = (A/L)·(P_plenum − P_port − ζ·ṁ|ṁ| / (2ρA²)),
   * and resonates with the cylinder/port volume — the Helmholtz ram tuning that variable-length
   * intakes exploit (long tract → low-RPM peak, short tract → high-RPM peak).
   */
  runnerSlug(cyl, dt, runnerK) {
    const r = cyl.intakeRunner;
    const pl = this.plenum;
    const A = this.intakeRunnerArea;
    const L = Math.max(0.02, this.runnerLengthM);
    const up = cyl.runnerMdot >= 0 ? pl : r;
    const rho = Math.max(0.05, up.mass() / up.V);
    const loss = (this.runnerLossZeta * cyl.runnerMdot * Math.abs(cyl.runnerMdot)) / (2 * rho * A * A);
    cyl.runnerMdot += (A / L) * (pl.pressure() - r.pressure() - loss) * dt;
    // ITB-style throttling isn't used with slugs; cap at choked flow through the tract
    const cMax = A * rho * Math.max(50, up.c());
    if (cyl.runnerMdot > cMax) cyl.runnerMdot = cMax;
    else if (cyl.runnerMdot < -cMax) cyl.runnerMdot = -cMax;
    let dn = (cyl.runnerMdot / AIR_MOLAR_MASS) * dt;
    if (dn > 0) {
      dn = Math.min(dn, 0.5 * pl.n);
      r.gainN(dn, pl.kineticEnergyPerMol(), pl.pFuel, pl.pInert, pl.pO2);
      pl.loseN(dn, pl.kineticEnergyPerMol());
    } else if (dn < 0) {
      const back = Math.min(-dn, 0.5 * r.n);
      pl.gainN(back, r.kineticEnergyPerMol(), r.pFuel, r.pInert, r.pO2);
      r.loseN(back, r.kineticEnergyPerMol());
    }
  }

  /** Resize every intake runner (volume + lumped geometry) for a new tract length. */
  setRunnerLength(lengthIn) {
    if (this.inertialRunner) {
      this.runnerLengthM = lengthIn * INCH; // only the air column's inertance changes
      return;
    }
    const area = this.intakeRunnerArea;
    const volume = this.headRunnerVolume + area * lengthIn * INCH;
    for (const cyl of this.cyls) {
      const r = cyl.intakeRunner;
      if (Math.abs(r.V - volume) < 1e-9) continue;
      r.setVolume(volume);
      r.setGeometry(volume / area, Math.sqrt(area), 1, 0);
    }
  }

  /** Current intake tract length (in), or null without variable runners. */
  runnerLength() {
    return this.variableRunner ? this.variableRunner.lengthIn : null;
  }

  setPipe(pipe) {
    this.outletScale = pipe.outletFlowScale ?? 1;
    this.outletK = kCarb(this.spec.exhaust.outletFlowCfm * this.outletScale);
    this.audioVolume = this.spec.exhaust.audioVolume * (pipe.audioVolumeScale ?? 1);
  }

  cylinderVolume(cyl) {
    const theta = this.cycleAngle - cyl.tdc;
    // Wankel: V = Vmin + ½·Vd·(1 − cos φ) exactly (Vd = 3√3·R·e·b per chamber)
    if (this.rotary) return this.chamberVolume + 0.5 * this.boreArea * this.stroke * (1 - Math.cos(theta));
    // Slider-crank: piston drop from TDC
    const r = this.crankR;
    const l = this.rod;
    const sinT = Math.sin(theta);
    const x = r * Math.cos(theta) + Math.sqrt(l * l - r * r * sinT * sinT);
    return this.chamberVolume + this.boreArea * (r + l - x);
  }

  pistonSpeedMean() {
    return (2 * this.stroke * Math.abs(this.omega) * this.phaseRatio) / (2 * PI);
  }

  timingAdvance() {
    const rpm = (Math.abs(this.omega) * 60) / (2 * PI);
    return ((sampleTable(this.timing, rpm) * PI) / 180) * this.phaseRatio; // table in shaft degrees
  }

  /**
   * Direct/port injection metered to the trapped oxygen at engine-sim's fuel/O2 ratio. Residual
   * fuel from the previous cycle stays on top, exactly as with the original premixed charge.
   */
  injectFuel(cyl) {
    const ch = cyl.chamber;
    const fuel = ch.n * ch.pO2 * FUEL_PER_O2;
    if (fuel > 0) ch.gainN(fuel, ch.kineticEnergyPerMol(), 1, 0, 0);
  }

  /** Unburnt fuel meeting oxygen in a hot exhaust runner ignites (afterfire / limiter bangs). */
  afterfire(r, dt) {
    if (r.pFuel < 1e-5 || r.pO2 < 1e-5) return;
    const T = r.temperature();
    if (T < AFTERFIRE_MIN_T) return;
    const rate = AFTERFIRE_RATE * clamp01((T - AFTERFIRE_MIN_T) / 400);
    const burned = r.react(r.n * Math.min(1, rate * dt), r.pFuel, r.pO2);
    if (burned > 0) {
      const e = burned * FUEL_MOLAR_MASS * FUEL_ENERGY_DENSITY;
      r.E += e;
      this.afterfireJ += e;
    }
  }

  ignite(cyl) {
    const ch = cyl.chamber;
    if (cyl.lit || ch.pFuel === 0) return;
    const afr = ch.pO2 / ch.pFuel;
    const equivalence = afr / FUEL_MOLECULAR_AFR;
    if (equivalence < 0.5 || equivalence > 1.9) return;
    const idealInert = ch.pO2 / 0.7;
    const dilution = ch.pInert / idealInert - 1;
    const turbulence = 0.5 * this.pistonSpeedMean();
    const mixingFactor = 1 - clamp01(turbulence / 2.0) * clamp01(1 - dilution / 10.0);
    const randS = 0.6 * (0.5 + 0.5 * Math.random());
    const effAtt = mixingFactor * randS + (1 - mixingFactor);
    const S_L = Math.max(0.05, laminarBurningVelocity(afr, ch.temperature(), ch.pressure()));
    const f = cyl.flame;
    f.lastVolume = ch.V;
    f.travelX = 0;
    f.travelY = 0;
    f.efficiency = effAtt * (this.spec.fuelMaxEfficiency ?? 0.8);
    f.speed = turbulenceToFlameSpeedRatio(turbulence / S_L) * S_L;
    f.gFuel = ch.pFuel;
    f.gO2 = ch.pO2;
    cyl.lit = true;
  }

  /** One sim step (one audio sample): kinematics, ignition, fluid sub-steps; returns per-exhaust audio input. */
  step() {
    // Crank speed follows the drivetrain smoothly (no zipper at buffer boundaries)
    const target = (this.rpmTarget * 2 * PI) / 60;
    this.omega += (target - this.omega) * 0.0025;
    this.omegaFiltered += (this.omega - this.omegaFiltered) * 0.01;
    const prevCycle = this.cycleAngle;
    this.cycleAngle += this.omega * this.dt * this.phaseRatio;
    if (this.cycleAngle >= 4 * PI) this.cycleAngle -= 4 * PI;

    // Firing events at (TDC − advance): inject fuel, then spark — unless the limiter or a
    // DCT shift cut intervenes (fuel cut: nothing injected; ignition cut: fuel but no spark)
    if (this.ignitionOn && this.omega > 1) {
      const adv = this.timingAdvance();
      const rpmNow = (this.omega * 60) / (2 * PI);
      if (this.limiterType === 'ignition-hard') {
        if (rpmNow >= this.limitRpm) this.hardCut = true;
        else if (rpmNow <= this.limitRpm - this.limiterHysteresis) this.hardCut = false;
      }
      for (const cyl of this.cyls) {
        let sparkAt = cyl.tdc - adv;
        if (sparkAt < 0) sparkAt += 4 * PI;
        const crossed =
          prevCycle <= this.cycleAngle
            ? prevCycle < sparkAt && sparkAt <= this.cycleAngle
            : sparkAt > prevCycle || sparkAt <= this.cycleAngle;
        if (!crossed) continue;
        let fuel = true;
        let spark = !(this.shiftCut || this.sparkCut);
        if (this.limiterType === 'fuel-progressive') {
          // Cylinder-selective injector cut: spread the cut fraction over consecutive events
          const w = this.limiterWindow;
          this.cutAccumulator += clamp01((rpmNow - (this.limitRpm - w)) / w);
          if (this.cutAccumulator >= 1) {
            this.cutAccumulator -= 1;
            fuel = false;
            spark = false;
          }
        } else if (this.hardCut) {
          spark = false; // all-cylinder ignition cut — fuel still arrives
        }
        if (spark) this.fireEvents++;
        else this.cutEvents++;
        if (fuel) this.injectFuel(cyl);
        if (spark) this.ignite(cyl);
      }
    }

    // Sliding intake tracts: update every 32 samples (≈0.7 ms) — far faster than the actuator moves
    if (this.variableRunner && ++this.variableRunner.counter >= 32) {
      const vr = this.variableRunner;
      vr.counter = 0;
      const rpmNow = (Math.abs(this.omega) * 60) / (2 * PI);
      const target = sampleTable(vr.table, rpmNow);
      vr.lengthIn += (target - vr.lengthIn) * Math.min(1, (32 * this.dt) / vr.tau);
      this.setRunnerLength(vr.lengthIn);
    }

    // Cam phasers: ~0.4 s to traverse
    const rpmNow = (Math.abs(this.omega) * 60) / (2 * PI);
    // Load-based phasing (as real VVT maps do): under load the cams advance to the performance
    // position from ~2,000 RPM (early intake closing traps charge); low-overlap idle phasing is
    // kept only at light load and idle.
    const vvtTarget = clamp01((this.throttlePlate - 0.2) / 0.4) * clamp01((rpmNow - 1200) / 800);
    this.vvt += (vvtTarget - this.vvt) * (this.dt / 0.4);
    this.intakeCentre = this.intakeCentreIdle + (this.intakeCentrePerf - this.intakeCentreIdle) * this.vvt;
    this.exhaustCentre = this.exhaustCentreIdle + (this.exhaustCentrePerf - this.exhaustCentreIdle) * this.vvt;

    // Volumes + valve flow coefficients
    const camAngle = this.cycleAngle * 0.5;
    if (this.rotary) {
      // Secondary intake ports: shutter valves open with load above their switch RPM (~0.15 s)
      for (let i = 0; i < this.intakePorts.length; i++) {
        const p = this.intakePorts[i];
        if (p.minRpm <= 0) continue;
        const target = rpmNow >= p.minRpm && this.throttlePlate > 0.5 ? 1 : 0;
        this.secondaryPorts[i] += (target - this.secondaryPorts[i]) * Math.min(1, this.dt / 0.15);
      }
    }
    for (const cyl of this.cyls) {
      const v = this.cylinderVolume(cyl);
      // Indicated work ∮p·dV (used for dyno validation of the breathing model)
      const p = cyl.chamber.pressure();
      this.work += p * (v - cyl.chamber.V);
      if (p > this.peakPressure) this.peakPressure = p;
      cyl.chamber.setVolume(v);
      if (this.rotary) {
        let rel = this.cycleAngle - cyl.tdc;
        if (rel < 0) rel += 4 * PI;
        cyl.exhaustK = this.exhaustPort.k * this.portOpen(rel, this.exhaustPort);
        let k = 0;
        for (let i = 0; i < this.intakePorts.length; i++) {
          const pv = this.secondaryPorts[i];
          if (pv > 0.001) k += this.intakePorts[i].k * pv * this.portOpen(rel, this.intakePorts[i]);
        }
        cyl.intakeK = k;
        continue;
      }
      // Overlap TDC sits 2π after compression TDC; lobe centres are relative to it
      const overlap = cyl.tdc + 2 * PI;
      const exCam = wrapPi(camAngle - 0.5 * (overlap - this.exhaustCentre));
      const inCam = wrapPi(camAngle - 0.5 * (overlap + this.intakeCentre));
      cyl.exhaustK = sampleTable(this.exhaustFlow, lobeLift(this.exhaustLobe, exCam));
      cyl.intakeK = sampleTable(this.intakeFlow, lobeLift(this.intakeLobe, inCam));
    }

    // Drive-by-wire actuator: the plate follows the pedal with a ~40 ms lag (no instant snap)
    this.throttlePlate += (this.throttle - this.throttlePlate) * Math.min(1, this.dt / 0.04);
    // Throttle plate: idle position at 0 pedal, fully open at 1
    const plate = this.idlePlate * (1 - this.throttlePlate);
    const intakeAttenuation = Math.cos((plate * PI) / 2);
    const turbo = this.turbo;
    const fdt = this.fdt;
    for (let s = 0; s < this.fluidSteps; s++) {
      // Exhaust collectors → atmosphere (through the turbine on turbo engines)
      for (const ex of this.exhausts) {
        if (turbo) {
          turbo.exhaustOutlet(ex, fdt, this.outletScale);
        } else {
          ex.atm.reset(ATM, T_AMBIENT);
          flowBetween(this.outletK, fdt, ex.atm, ex.sys, 10, ex.collectorArea, 1, 0);
        }
        ex.sys.dissipateExcessVelocity();
        ex.sys.updateVelocity(fdt, this.exhaustVelocityDecay);
      }
      // Atmosphere (or the turbo charge pipe) → plenum through the throttle
      if (turbo) {
        flowBetween(intakeAttenuation * this.intakeK, fdt, turbo.charge, this.plenum, turbo.chargeArea, this.plenumArea, 0, -1);
        turbo.vent(fdt);
      } else {
        this.intakeAtmosphere.reset(ATM, T_AMBIENT, 0, AIR_INERT, AIR_O2);
        const k = this.itb ? this.intakeK : intakeAttenuation * this.intakeK;
        this.inflowMol += flowBetween(k, fdt, this.intakeAtmosphere, this.plenum, 10, this.plenumArea, 0, -1);
      }
      this.plenum.dissipateExcessVelocity();
      this.plenum.updateVelocity(fdt, this.intakeVelocityDecay);

      const runnerK = this.itb ? intakeAttenuation * this.runnerK : this.runnerK;
      if (this.rotary) for (const u of this.rotorUnits) this.rotorFlow(u, fdt, runnerK);
      else if (this.symmetricFlow) {
        // Cylinders share the plenum and collectors, so a fixed update order gives the first ones a
        // systematic head start (±2 % IMEP on the LFA). Alternating the direction cancels that bias.
        const cs = this.cyls;
        this.flowFlip = !this.flowFlip;
        if (this.flowFlip) for (let c = cs.length - 1; c >= 0; c--) this.chamberFlow(cs[c], fdt, runnerK);
        else for (let c = 0; c < cs.length; c++) this.chamberFlow(cs[c], fdt, runnerK);
      } else for (const cyl of this.cyls) this.chamberFlow(cyl, fdt, runnerK);
    }
    if (turbo) {
      turbo.engineRpm = rpmNow;
      turbo.load = this.throttlePlate;
    }
    this.turboSignal = turbo ? turbo.update(this.dt, this.plenum.pressure()) * this.turboGain : 0;
    const attI = Math.min(Math.abs(this.omegaFiltered), 40) / 40;
    this.intakeSignal = this.induction ? this.induction.f(this.inflowMol / this.dt) * attI * attI * attI : 0;
    this.inflowMol = 0;

    // engine-sim PistonEngineSimulator::writeToSynthesizer
    for (const ex of this.exhausts) ex.signal = 0;
    const att = Math.min(Math.abs(this.omegaFiltered), 40) / 40;
    const att3 = att * att * att;
    const n = this.sources.length;
    for (const cyl of this.sources) {
      const r = cyl.exhaustRunner;
      const pulse =
        att3 *
        1600 *
        (r.pressure() - ATM + 0.1 * r.dynamicPressure(1, 0) + 0.1 * r.dynamicPressure(-1, 0));
      const delayed = cyl.delay.f(pulse);
      this.exhausts[cyl.exhaust].signal +=
        cyl.soundAttenuation * ((this.audioVolume * delayed) / n) * (1 / (cyl.exhaustLength * cyl.exhaustLength));
    }
  }

  chamberFlow(cyl, dt, runnerK) {
    const ch = cyl.chamber;
    const volume = ch.V;
    const cylHeight = volume / this.boreArea;
    const surface = cylHeight * PI * this.bore + this.boreArea * 2;
    ch.E += (T_WALL - ch.temperature()) * surface * 100 * dt;
    if (ch.E < 0) ch.E = 0;

    const ex = this.exhausts[cyl.exhaust];
    if (this.inertialRunner) this.runnerSlug(cyl, dt, runnerK);
    else flowBetween(runnerK, dt, this.plenum, cyl.intakeRunner, this.plenumArea, this.intakeRunnerArea, 1, 0);
    cyl.intakeRunner.dissipateExcessVelocity();
    const intakeFlow = flowBetween(cyl.intakeK, dt, cyl.intakeRunner, ch, this.intakeRunnerArea, volume / cylHeight, 1, 0);
    cyl.intakeRunner.dissipateExcessVelocity();
    ch.dissipateExcessVelocity();
    flowBetween(cyl.exhaustK, dt, ch, cyl.exhaustRunner, volume / cylHeight, this.exhaustRunnerArea, 1, 0);
    ch.dissipateExcessVelocity();
    cyl.exhaustRunner.dissipateExcessVelocity();
    flowBetween(this.primaryK, dt, cyl.exhaustRunner, ex.sys, this.exhaustRunnerArea, ex.collectorArea, 1, 0);
    cyl.intakeRunner.updateVelocity(dt, this.intakeVelocityDecay);
    ch.updateVelocity(dt, 0.5);
    cyl.exhaustRunner.updateVelocity(dt, this.exhaustVelocityDecay);

    if (Math.abs(intakeFlow) > 1e-9 && cyl.lit) cyl.lit = false;
    this.afterfire(cyl.exhaustRunner, dt);

    if (cyl.lit) this.burn(cyl, volume, dt);
  }

  /** engine-sim flame-front propagation through the (cylindrical-equivalent) chamber. */
  burn(cyl, volume, dt) {
    const ch = cyl.chamber;
    {
      const f = cyl.flame;
      const totalX = this.bore / 2;
      const totalY = volume / this.boreArea;
      const expansion = volume / f.lastVolume;
      const lastX = f.travelX;
      const lastY = f.travelY * expansion;
      f.travelX = Math.min(lastX + dt * f.speed, totalX);
      f.travelY = Math.min(lastY + dt * f.speed, totalY);
      if (lastX < f.travelX || lastY < f.travelY) {
        const burned = f.travelX * f.travelX * PI * f.travelY;
        const prevBurned = lastX * lastX * PI * lastY;
        const litVolume = burned - prevBurned;
        const nLit = (litVolume / volume) * ch.n;
        const fuelBurned = ch.react(nLit * f.efficiency, f.gFuel, f.gO2);
        ch.E += fuelBurned * FUEL_MOLAR_MASS * FUEL_ENERGY_DENSITY;
      } else {
        cyl.lit = false;
      }
      f.lastVolume = volume;
    }
  }
}

/** RBJ-cookbook biquad (peaking / high-shelf / low-shelf), direct form I. */
class Biquad {
  constructor(type, f0, gainDb, q, fs) {
    const A = Math.pow(10, gainDb / 40), w = (2 * PI * f0) / fs, c = Math.cos(w), sn = Math.sin(w);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'peak') {
      const al = sn / (2 * q);
      [b0, b1, b2, a0, a1, a2] = [1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A];
    } else {
      const al = (sn / 2) * Math.sqrt((A + 1 / A) * (1 / q - 1) + 2), sq = 2 * Math.sqrt(A) * al;
      if (type === 'highshelf') [b0, b1, b2, a0, a1, a2] = [A * (A + 1 + (A - 1) * c + sq), -2 * A * (A - 1 + (A + 1) * c), A * (A + 1 + (A - 1) * c - sq), A + 1 - (A - 1) * c + sq, 2 * (A - 1 - (A + 1) * c), A + 1 - (A - 1) * c - sq];
      else [b0, b1, b2, a0, a1, a2] = [A * (A + 1 - (A - 1) * c + sq), 2 * A * (A - 1 - (A + 1) * c), A * (A + 1 - (A - 1) * c - sq), A + 1 + (A - 1) * c + sq, -2 * (A - 1 + (A + 1) * c), A + 1 + (A - 1) * c - sq];
    }
    this.b = [b0 / a0, b1 / a0, b2 / a0];
    this.a = [a1 / a0, a2 / a0];
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }
  f(x) {
    const y = this.b[0] * x + this.b[1] * this.x1 + this.b[2] * this.x2 - this.a[0] * this.y1 - this.a[1] * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

// ---------------------------------------------------------------- engine-sim Synthesizer (pre-convolution)
class SynthChannel {
  constructor(fs, p) {
    // Optional per-engine tone correction (linear, so equivalent to reshaping the exhaust IR)
    this.eq = (p.eq || []).map((e) => new Biquad(e.type, e.freqHz, e.gainDb, e.q ?? 0.707, fs));
    this.antialias = new ButterworthLowPass(1900, fs); // input anti-aliasing (engine-sim writeInput)
    this.jitter = new JitterFilter(10, 10000, fs);
    this.jitter.scale = p.jitter;
    this.dc = new OnePoleLowPass(10, fs);
    this.airNoise = new ButterworthLowPass(2000, fs);
    this.prev = 0;
    this.fs = fs;
  }
  f(x, p) {
    for (let i = 0; i < this.eq.length; i++) x = this.eq[i].f(x);
    const fIn = this.jitter.f(this.antialias.f(x));
    const fDc = this.dc.f(fIn);
    const f = fIn - fDc;
    const fP = (fIn - this.prev) * this.fs; // derivative
    this.prev = fIn;
    const r = this.airNoise.f(2 * Math.random() - 1);
    const rMixed = p.airNoise * r + (1 - p.airNoise);
    let v = fP * p.hfGain + f * rMixed * (1 - p.hfGain);
    if (!Number.isFinite(v)) v = 0;
    return v;
  }
}

class EngineSimProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.model = null;
    this.channels = [];
    this.active = true;
    this.params = { hfGain: 0.01, airNoise: 1, jitter: 0.23 };
    this.port.onmessage = (e) => this.onMessage(e.data);
  }

  onMessage(msg) {
    if (msg.type === 'configure') {
      this.model = new EngineModel(msg.spec, sampleRate);
      this.params = { hfGain: msg.spec.synth.hfGain, airNoise: msg.spec.synth.airNoise, jitter: msg.spec.synth.jitter, eq: msg.spec.synth.eq };
      this.channels = this.model.exhausts.map(() => new SynthChannel(sampleRate, this.params));
      if (this.pipe) this.model.setPipe(this.pipe);
    } else if (msg.type === 'pipe') {
      this.pipe = msg.pipe;
      if (this.model) this.model.setPipe(msg.pipe);
    } else if (msg.type === 'params' && this.model) {
      const m = this.model;
      m.rpmTarget = msg.lifecycle === 'off' ? 0 : msg.rpm;
      m.throttle = Math.max(0, Math.min(1, msg.throttle));
      // Shift cuts come from the drivetrain; the rev limiter is decided here per firing event
      m.shiftCut = !!msg.shiftCut;
      m.limitRpm = msg.limitRpm || Infinity;
      m.ignitionOn = msg.lifecycle === 'running';
      m.boostPa = 0; // boost now comes from the simulated turbocharger
    } else if (msg.type === 'active') {
      this.active = !!msg.active;
    } else if (msg.type === 'silence' && this.model) {
      this.model.rpmTarget = 0;
      this.model.omega = 0;
      this.model.omegaFiltered = 0;
      this.model.ignitionOn = false;
    }
  }

  process(_inputs, outputs) {
    // Output 0: exhaust signal in engine-sim units (pre-IR). Output 1: turbo/intake sound (float).
    const exhaustOut = outputs[0][0];
    const turboOut = outputs[1] ? outputs[1][0] : null;
    const m = this.model;
    if (!m || !this.active) {
      exhaustOut.fill(0);
      if (turboOut) turboOut.fill(0);
      return true;
    }
    const chs = this.channels;
    const ex = m.exhausts;
    for (let i = 0; i < exhaustOut.length; i++) {
      m.step();
      let v = 0;
      for (let c = 0; c < chs.length; c++) v += chs[c].f(ex[c].signal, this.params);
      exhaustOut[i] = v;
      if (turboOut) {
        const v = m.turboSignal + m.intakeSignal; // intake-side sources: turbo + induction
        turboOut[i] = Number.isFinite(v) ? v : 0;
      }
    }
    return true;
  }
}

/**
 * Post-convolution stage: engine-sim's final anti-aliasing filter and LevelingFilter, then int16 → float.
 * engine-sim's leveler alone is a fast AGC that makes idle as loud as redline; Revify puts a gentle
 * 2.5:1 compressor in front of it (calibrated per engine to its WOT level) so loudness still follows
 * load, and runs the engine-sim leveler with max gain 1 so it only acts as the final limiter.
 */
class EngineSimLevelerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.aa = new ButterworthLowPass(sampleRate * 0.45, sampleRate);
    this.peak = 30000;
    this.attenuation = 1;
    this.target = 27000; // ~1 dB below engine-sim's 30000: headroom for the turbo channel summed after
    this.maxGain = 1.0;
    this.minGain = 0.00001;
    this.env = 0;
    this.attack = 1 - Math.exp(-1 / (0.005 * sampleRate));
    this.release = 1 - Math.exp(-1 / (0.35 * sampleRate));
    this.setReference(130);
    this.trim = 1; // per-exhaust loudness, applied after the compressor
    this.port.onmessage = (e) => {
      if (e.data && e.data.type === 'reference') this.setReference(e.data.refLevelDb);
      else if (e.data && e.data.type === 'trim') this.trim = Math.pow(10, e.data.db / 20);
    };
  }
  /** refLevelDb: the engine's WOT RMS (dB re int16 full scale) after the impulse response. */
  setReference(refLevelDb) {
    this.ref = 32768 * Math.pow(10, refLevelDb / 20);
    this.floor = this.ref * 1e-4; // −80 dB: below this the compressor stops adding gain
    this.makeup = (32768 * Math.pow(10, -13 / 20)) / this.ref; // WOT RMS → −13 dBFS
  }
  process(inputs, outputs) {
    const input = inputs[0];
    const out = outputs[0];
    const inL = input && input[0];
    const ratioExp = 1 / 2.5 - 1;
    for (let i = 0; i < out[0].length; i++) {
      const x = inL ? inL[i] : 0;
      const s = this.aa.f(Number.isFinite(x) ? x : 0);
      const a = Math.abs(s);
      this.env += (a - this.env) * (a > this.env ? this.attack : this.release);
      const level = Math.max(this.env, this.floor) / this.ref;
      const c = s * Math.pow(level, ratioExp) * this.makeup * this.trim;
      // engine-sim LevelingFilter
      this.peak *= 0.999;
      const ac = Math.abs(c);
      if (ac > this.peak) this.peak = ac;
      let y = 0;
      if (this.peak !== 0) {
        let att = this.target / this.peak;
        if (att < this.minGain) att = this.minGain;
        else if (att > this.maxGain) att = this.maxGain;
        this.attenuation = 0.9 * this.attenuation + 0.1 * att;
        y = c * this.attenuation;
      }
      y = Math.max(-32768, Math.min(32767, y)) / 32768;
      for (let ch = 0; ch < out.length; ch++) out[ch][i] = y;
    }
    return true;
  }
}

if (typeof registerProcessor === 'function') {
  registerProcessor('engine-sim-processor', EngineSimProcessor);
  registerProcessor('engine-sim-leveler', EngineSimLevelerProcessor);
}
if (typeof module !== 'undefined') {
  module.exports = { EngineModel, SynthChannel, Biquad, ButterworthLowPass, EngineSimLevelerProcessor, Turbocharger, InductionSound, k28inH2O, kCarb, ATM };
}
