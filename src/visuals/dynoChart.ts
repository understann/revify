import { EngineId, EngineProfile, rpmToHorsepower, sampleMaxTorqueNm } from '../sim/specs';
import { DYNO_SAMPLE_STEP_RPM, DynoMeasurement } from '../sim/drivetrain';

export type DynoBasis = 'crank' | 'wheel';

export interface DynoSample {
  rpm: number;
  torqueNm: number; // measured crank torque
}

export interface DynoRun {
  samples: DynoSample[];
  transmissionLabel: string;
  gear: number;
  gearRatio: number;
}

export interface DynoPeaks {
  torqueNm: number;
  torqueRpm: number;
  power: number;
  powerRpm: number;
}

export interface DynoInspection {
  rpm: number;
  current: { torqueNm: number; power: number } | null;
  previous: { torqueNm: number; power: number } | null;
  pinned: boolean;
}

// Validated (dark surface #0e0e0e): lightness band, CVD ΔE 25.8, contrast ≥ 3:1.
const COLOR_CURRENT = '#F5701A';
const COLOR_PREVIOUS = '#2FA4E7';
const SURFACE = '#0e0e0e';
const GRID = 'rgba(255, 255, 255, 0.07)';
const AXIS = 'rgba(255, 255, 255, 0.22)';
const LIMITER = 'rgba(225, 38, 28, 0.55)';
const TEXT_MUTED = '#b3b3b3';
const TEXT_PRIMARY = '#ffffff';
const FONT = '600 11px Inter, -apple-system, sans-serif';
const FONT_BOLD = '700 12px Inter, -apple-system, sans-serif';

const MAX_HISTORY = 6;

type Metric = 'torque' | 'power';

interface ChartSurface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  metric: Metric;
}

function niceStep(range: number, targetTicks: number): number {
  const raw = range / targetTicks;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const nice = norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10;
  return nice * mag;
}

function torqueAt(samples: readonly DynoSample[], rpm: number): number | null {
  if (samples.length < 2 || rpm < samples[0].rpm || rpm > samples[samples.length - 1].rpm) return null;
  // Samples sit on a fixed RPM grid, so index directly.
  const i = Math.min(samples.length - 2, Math.floor((rpm - samples[0].rpm) / DYNO_SAMPLE_STEP_RPM));
  const a = samples[i];
  const b = samples[i + 1];
  const k = (rpm - a.rpm) / (b.rpm - a.rpm);
  return a.torqueNm + (b.torqueNm - a.torqueNm) * Math.max(0, Math.min(1, k));
}

/**
 * Chassis-dyno sheet: two aligned small-multiple charts (torque, power) sharing one RPM axis.
 * The live pull draws as it's measured; only completed pulls enter the history and can become
 * the comparison baseline. History is kept per engine for the session.
 */
export class DynoChart {
  private surfaces: ChartSurface[];
  private profile: EngineProfile | null = null;
  private history = new Map<EngineId, DynoRun[]>();
  private live: DynoRun | null = null;
  private basis: DynoBasis = 'crank';

  private smoothedTorque = 0;
  private runCorrection = 1; // run-to-run variance (air temp, heat soak, strap tension)

  private xMin = 1000;
  private xMax = 9000;
  private yMax: Record<Metric, number> = { torque: 500, power: 500 };

  private inspectRpm: number | null = null;
  private pinned = false;
  private onInspect: ((info: DynoInspection | null) => void) | null = null;

  private padL = 48;
  private padR = 16;
  private padT = 16;
  private padB = 40;

  constructor(torqueCanvas: HTMLCanvasElement, powerCanvas: HTMLCanvasElement, keyTarget: HTMLElement) {
    this.surfaces = [this.makeSurface(torqueCanvas, 'torque'), this.makeSurface(powerCanvas, 'power')];
    for (const s of this.surfaces) this.bindPointer(s);
    this.bindKeyboard(keyTarget);
    const ro = new ResizeObserver(() => this.resize());
    for (const s of this.surfaces) ro.observe(s.canvas);
    this.resize();
  }

  public setInspectListener(fn: (info: DynoInspection | null) => void): void {
    this.onInspect = fn;
  }

  private makeSurface(canvas: HTMLCanvasElement, metric: Metric): ChartSurface {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D context for dyno chart');
    return { canvas, ctx, width: 600, height: 220, metric };
  }

  private rpmFromClientX(s: ChartSurface, clientX: number): number | null {
    const rect = s.canvas.getBoundingClientRect();
    const k = (clientX - rect.left - this.padL) / (rect.width - this.padL - this.padR);
    if (k < 0 || k > 1) return null;
    return this.xMin + k * (this.xMax - this.xMin);
  }

  private bindPointer(s: ChartSurface): void {
    let lastPointerType = 'mouse';
    s.canvas.addEventListener('pointerdown', (e) => {
      lastPointerType = e.pointerType;
    });
    s.canvas.addEventListener('pointermove', (e) => {
      if (this.pinned || e.pointerType === 'touch') return;
      this.setInspect(this.rpmFromClientX(s, e.clientX));
    });
    s.canvas.addEventListener('pointerleave', (e) => {
      if (this.pinned || e.pointerType === 'touch') return;
      this.setInspect(null);
    });
    // Click / tap pins the readout at that RPM; clicking again releases it.
    s.canvas.addEventListener('click', (e) => {
      const rpm = this.rpmFromClientX(s, e.clientX);
      const isTouch = lastPointerType === 'touch';
      if (this.pinned && (rpm === null || !isTouch || Math.abs(rpm - (this.inspectRpm ?? 0)) < 60)) {
        this.pinned = false;
        this.setInspect(isTouch ? null : rpm);
        return;
      }
      if (rpm === null) return;
      this.pinned = true;
      this.setInspect(rpm);
    });
  }

  private bindKeyboard(target: HTMLElement): void {
    target.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 500 : 100;
      let next: number | null = null;
      const base = this.inspectRpm ?? this.xMin + (this.xMax - this.xMin) / 2;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = base - step;
      else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = base + step;
      else if (e.key === 'Home') next = this.xMin;
      else if (e.key === 'End') next = this.xMax;
      else if (e.key === 'Escape') {
        this.pinned = false;
        this.setInspect(null);
        e.preventDefault();
        e.stopPropagation();
        return;
      } else return;
      e.preventDefault();
      e.stopPropagation();
      this.pinned = true;
      this.setInspect(Math.max(this.xMin, Math.min(this.xMax, Math.round(next / 50) * 50)));
    });
    target.addEventListener('blur', () => {
      this.pinned = false;
      this.setInspect(null);
    });
  }

  private setInspect(rpm: number | null): void {
    this.inspectRpm = rpm;
    this.emitInspect();
  }

  private emitInspect(): void {
    if (!this.onInspect) return;
    const rpm = this.inspectRpm;
    if (rpm === null) {
      this.onInspect(null);
      return;
    }
    const { current, previous } = this.displayedRuns();
    const valuesAt = (run: DynoRun | null) => {
      if (!run) return null;
      const t = torqueAt(run.samples, rpm);
      if (t === null) return null;
      const tb = this.applyBasis(t);
      return { torqueNm: tb, power: rpmToHorsepower(rpm, tb) };
    };
    this.onInspect({ rpm, current: valuesAt(current), previous: valuesAt(previous), pinned: this.pinned });
  }

  public resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const s of this.surfaces) {
      const rect = s.canvas.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue; // hidden
      s.width = rect.width;
      s.height = rect.height;
      s.canvas.width = Math.round(s.width * dpr);
      s.canvas.height = Math.round(s.height * dpr);
      s.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  /** Fix axes from the engine's spec curve so the chart doesn't rescale mid-pull. */
  public setEngine(profile: EngineProfile, startRpm: number): void {
    this.profile = profile;
    this.live = null;
    this.pinned = false;
    this.inspectRpm = null;
    this.xMin = Math.floor((startRpm - 200) / 500) * 500;
    this.xMax = Math.ceil((profile.limiterCutRpm + 100) / 500) * 500;
    this.rescaleY();
    this.emitInspect();
  }

  public setBasis(basis: DynoBasis): void {
    this.basis = basis;
    this.emitInspect();
  }

  public getBasis(): DynoBasis {
    return this.basis;
  }

  private applyBasis(crankTorqueNm: number): number {
    return this.basis === 'wheel' && this.profile
      ? crankTorqueNm * this.profile.drivetrainEfficiency
      : crankTorqueNm;
  }

  /** Axes come from the crank spec curve and don't change with basis, so crank vs wheel compare visually. */
  private rescaleY(): void {
    const profile = this.profile;
    if (!profile) return;
    let maxT = 0;
    let maxP = 0;
    for (let r = this.xMin; r <= this.xMax; r += 50) {
      const t = sampleMaxTorqueNm(profile, r);
      maxT = Math.max(maxT, t);
      maxP = Math.max(maxP, rpmToHorsepower(r, t));
    }
    const headroom = 1.18;
    const tStep = niceStep(maxT * headroom, 5);
    const pStep = niceStep(maxP * headroom, 5);
    this.yMax = {
      torque: Math.ceil((maxT * headroom) / tStep) * tStep,
      power: Math.ceil((maxP * headroom) / pStep) * pStep,
    };
  }

  private runs(): DynoRun[] {
    if (!this.profile) return [];
    let list = this.history.get(this.profile.id);
    if (!list) {
      list = [];
      this.history.set(this.profile.id, list);
    }
    return list;
  }

  public completedRunCount(): number {
    return this.runs().length;
  }

  public clear(): void {
    this.runs().length = 0;
    this.live = null;
    this.emitInspect();
  }

  public beginRun(meta: Omit<DynoRun, 'samples'>): void {
    this.live = { ...meta, samples: [] };
    this.smoothedTorque = 0;
    this.runCorrection = 1 + (Math.random() - 0.5) * 0.024;
  }

  /** A pull reached the limiter: keep it as the latest run. */
  public commitRun(): void {
    if (!this.live) return;
    if (this.live.samples.length > 10) {
      const list = this.runs();
      list.push(this.live);
      if (list.length > MAX_HISTORY) list.shift();
    }
    this.live = null;
    this.emitInspect();
  }

  /** A pull was interrupted: throw the partial trace away, the baseline is untouched. */
  public discardRun(): void {
    this.live = null;
    this.emitInspect();
  }

  public isRecording(): boolean {
    return this.live !== null;
  }

  /** Fixed-RPM-grid measurements from the sim. Load-cell noise + damping are per sample, not per frame. */
  public addSamples(samples: readonly DynoMeasurement[]): void {
    if (!this.live) return;
    for (const m of samples) {
      const noisy = m.torqueNm * this.runCorrection * (1 + (Math.random() - 0.5) * 0.014);
      this.smoothedTorque = this.smoothedTorque === 0 ? noisy : this.smoothedTorque * 0.6 + noisy * 0.4;
      this.live.samples.push({ rpm: m.rpm, torqueNm: this.smoothedTorque });
    }
  }

  private displayedRuns(): { current: DynoRun | null; previous: DynoRun | null } {
    const list = this.runs();
    if (this.live) return { current: this.live, previous: list[list.length - 1] ?? null };
    return { current: list[list.length - 1] ?? null, previous: list[list.length - 2] ?? null };
  }

  private peaksOf(run: DynoRun | null): DynoPeaks | null {
    if (!run || run.samples.length < 2) return null;
    const best: DynoPeaks = { torqueNm: 0, torqueRpm: 0, power: 0, powerRpm: 0 };
    for (const s of run.samples) {
      const t = this.applyBasis(s.torqueNm);
      const p = rpmToHorsepower(s.rpm, t);
      if (t > best.torqueNm) {
        best.torqueNm = t;
        best.torqueRpm = s.rpm;
      }
      if (p > best.power) {
        best.power = p;
        best.powerRpm = s.rpm;
      }
    }
    return best;
  }

  /** Peaks of completed runs only — a live or aborted trace never counts. */
  public getPeaks(): { current: DynoPeaks | null; previous: DynoPeaks | null } {
    const list = this.runs();
    return {
      current: this.peaksOf(list[list.length - 1] ?? null),
      previous: this.peaksOf(list[list.length - 2] ?? null),
    };
  }

  public getLatestRun(): DynoRun | null {
    const list = this.runs();
    return list[list.length - 1] ?? null;
  }

  public hasCurrent(): boolean {
    return this.displayedRuns().current !== null;
  }

  public hasPrevious(): boolean {
    return this.displayedRuns().previous !== null;
  }

  public render(liveRpm: number | null): void {
    for (const s of this.surfaces) this.renderSurface(s, liveRpm);
  }

  private renderSurface(s: ChartSurface, liveRpm: number | null): void {
    const { ctx, width, height, metric } = s;
    const unit = metric === 'torque' ? 'Nm' : this.profile?.powerUnit ?? 'PS';
    const x0 = this.padL;
    const x1 = width - this.padR;
    const y0 = height - this.padB;
    const y1 = this.padT;
    const yMax = this.yMax[metric];
    const xToPx = (rpm: number) => x0 + ((rpm - this.xMin) / (this.xMax - this.xMin)) * (x1 - x0);
    const yToPx = (v: number) => y0 - (v / yMax) * (y0 - y1);
    const valueOf = (smp: DynoSample) => {
      const t = this.applyBasis(smp.torqueNm);
      return metric === 'torque' ? t : rpmToHorsepower(smp.rpm, t);
    };

    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = SURFACE;
    ctx.fillRect(0, 0, width, height);

    // Recessive grid + y labels
    ctx.font = FONT;
    ctx.lineWidth = 1;
    const yStep = niceStep(yMax, height < 200 ? 4 : 5);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let v = 0; v <= yMax + 0.001; v += yStep) {
      const y = Math.round(yToPx(v)) + 0.5;
      ctx.strokeStyle = v === 0 ? AXIS : GRID;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
      ctx.stroke();
      ctx.fillStyle = TEXT_MUTED;
      ctx.fillText(`${Math.round(v)}`, x0 - 8, y);
    }
    ctx.save();
    ctx.translate(11, (y0 + y1) / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.fillText(unit, 0, 0);
    ctx.restore();

    // X ticks: density follows available width (≥ ~64px between labels)
    const span = this.xMax - this.xMin;
    const maxTicks = Math.max(2, Math.floor((x1 - x0) / 64));
    const xStep = [500, 1000, 2000, 2500, 5000].find((st) => span / st <= maxTicks) ?? 5000;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let r = Math.ceil(this.xMin / xStep) * xStep; r <= this.xMax; r += xStep) {
      const x = Math.round(xToPx(r)) + 0.5;
      ctx.strokeStyle = GRID;
      ctx.beginPath();
      ctx.moveTo(x, y1);
      ctx.lineTo(x, y0);
      ctx.stroke();
      ctx.fillStyle = TEXT_MUTED;
      ctx.fillText(r.toLocaleString(), x, y0 + 7);
    }
    ctx.fillText('Engine speed (RPM)', (x0 + x1) / 2, y0 + 23);

    // Limiter marker + label
    if (this.profile) {
      const xr = Math.round(xToPx(this.profile.limiterCutRpm)) + 0.5;
      ctx.strokeStyle = LIMITER;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(xr, y1);
      ctx.lineTo(xr, y0);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = TEXT_MUTED;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText('Limiter', xr - 4, y1 + 2);
    }

    const { current, previous } = this.displayedRuns();

    if (!current && !previous) {
      ctx.fillStyle = TEXT_MUTED;
      ctx.font = FONT_BOLD;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('No runs yet', (x0 + x1) / 2, (y0 + y1) / 2 - 9);
      ctx.font = FONT;
      ctx.fillText('Start the engine, then press Start Pull (D)', (x0 + x1) / 2, (y0 + y1) / 2 + 9);
      return;
    }

    // Series: previous (dashed) under current (solid)
    this.drawSeries(ctx, previous, COLOR_PREVIOUS, true, xToPx, yToPx, valueOf);
    this.drawSeries(ctx, current, COLOR_CURRENT, false, xToPx, yToPx, valueOf);

    // Live pull cursor
    if (liveRpm !== null && this.live && liveRpm >= this.xMin) {
      const x = xToPx(Math.min(this.xMax, liveRpm));
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y1);
      ctx.lineTo(x, y0);
      ctx.stroke();
      const last = this.live.samples[this.live.samples.length - 1];
      if (last) this.drawDot(ctx, xToPx(last.rpm), yToPx(valueOf(last)), COLOR_CURRENT);
    }

    // Peak marker + direct label (completed run only)
    if (!this.live && current) {
      const peaks = this.peaksOf(current);
      if (peaks) {
        const rpm = metric === 'torque' ? peaks.torqueRpm : peaks.powerRpm;
        const val = metric === 'torque' ? peaks.torqueNm : peaks.power;
        const px = xToPx(rpm);
        const py = yToPx(val);
        this.drawDot(ctx, px, py, COLOR_CURRENT);
        const label = `Peak ${Math.round(val)} ${unit} @ ${rpm.toLocaleString()}`;
        ctx.font = FONT_BOLD;
        const tw = ctx.measureText(label).width;
        const lx = Math.max(x0 + 4, Math.min(x1 - tw - 4, px - tw / 2));
        const ly = py - 24 < y1 ? py + 10 : py - 24;
        ctx.fillStyle = 'rgba(14, 14, 14, 0.85)';
        ctx.fillRect(lx - 4, ly - 2, tw + 8, 17);
        ctx.fillStyle = TEXT_PRIMARY;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(label, lx, ly);
      }
    }

    // Inspect crosshair (values are shown in the shared DOM readout, not on the canvas)
    if (this.inspectRpm !== null) {
      const rpm = this.inspectRpm;
      const x = Math.round(xToPx(rpm)) + 0.5;
      ctx.strokeStyle = this.pinned ? 'rgba(255, 255, 255, 0.7)' : 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y1);
      ctx.lineTo(x, y0);
      ctx.stroke();
      for (const [run, color] of [
        [previous, COLOR_PREVIOUS],
        [current, COLOR_CURRENT],
      ] as const) {
        if (!run) continue;
        const t = torqueAt(run.samples, rpm);
        if (t === null) continue;
        const tb = this.applyBasis(t);
        this.drawDot(ctx, x, yToPx(metric === 'torque' ? tb : rpmToHorsepower(rpm, tb)), color);
      }
    }
  }

  private drawSeries(
    ctx: CanvasRenderingContext2D,
    run: DynoRun | null,
    color: string,
    dashed: boolean,
    xToPx: (r: number) => number,
    yToPx: (v: number) => number,
    valueOf: (s: DynoSample) => number
  ): void {
    if (!run || run.samples.length < 2) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (dashed) ctx.setLineDash([6, 5]);
    ctx.beginPath();
    run.samples.forEach((smp, i) => {
      const x = xToPx(smp.rpm);
      const y = yToPx(valueOf(smp));
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();
  }

  private drawDot(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = SURFACE;
    ctx.stroke();
  }
}
