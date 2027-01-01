import { EXHAUST_PIPES, EngineProfile, ExhaustPipeId, formatOrderLabel } from '../sim/specs';
import { DrivetrainSnapshot } from '../sim/drivetrain';

interface ExhaustPulseParticle {
  bank: 'left' | 'right';
  progress: number;
  intensity: number;
  isPop: boolean;
}

/**
 * Multi-Engine High-DPI Mechanical Cutaway & Live Harmonic Spectrum Visualizer.
 * Supports:
 * - Porsche 992 GT3 4.0L Boxer-6 (6 opposed pistons, 3-into-1 headers + X-pipe)
 * - Ferrari 12Cilindri F140HD 65° V12 (12 pistons, 6-into-1 equal-length headers)
 * - Lamborghini Temerario L411 90° Hot-V Twin-Turbo Flat-Plane V8 (8 pistons + spinning twin turbos)
 */
export class MultiEngineVisualizer {
  private engineCanvas: HTMLCanvasElement;
  private engineCtx: CanvasRenderingContext2D;
  private spectrumCanvas: HTMLCanvasElement;
  private spectrumCtx: CanvasRenderingContext2D;

  private eWidth = 600;
  private eHeight = 380;
  private sWidth = 600;
  private sHeight = 110;

  private visualCrankDeg = 0;
  private turboSpinRad = 0;
  private surgeFlash = 0;
  private prevCylLocalDeg = new Float32Array(12);
  private exhaustParticles: ExhaustPulseParticle[] = [];
  private collectorGlow = 0;
  private lastEngineId = '';

  constructor(engineCanvas: HTMLCanvasElement, spectrumCanvas: HTMLCanvasElement) {
    this.engineCanvas = engineCanvas;
    this.spectrumCanvas = spectrumCanvas;
    const eCtx = engineCanvas.getContext('2d');
    const sCtx = spectrumCanvas.getContext('2d');
    if (!eCtx || !sCtx) throw new Error('Could not initialize 2D canvas contexts');
    this.engineCtx = eCtx;
    this.spectrumCtx = sCtx;
    this.resize();
  }

  public resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const eRect = this.engineCanvas.getBoundingClientRect();
    this.eWidth = Math.max(300, eRect.width || 560);
    this.eHeight = Math.max(240, eRect.height || 340);
    this.engineCanvas.width = Math.round(this.eWidth * dpr);
    this.engineCanvas.height = Math.round(this.eHeight * dpr);
    this.engineCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const sRect = this.spectrumCanvas.getBoundingClientRect();
    this.sWidth = Math.max(260, sRect.width || 560);
    this.sHeight = Math.max(76, sRect.height || 96);
    this.spectrumCanvas.width = Math.round(this.sWidth * dpr);
    this.spectrumCanvas.height = Math.round(this.sHeight * dpr);
    this.spectrumCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private drawTurboImpeller(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    spinRad: number,
    boostNorm: number,
    accent: string
  ): void {
    ctx.save();
    ctx.translate(x, y);

    // Turbine housing with heat glow under boost
    ctx.beginPath();
    ctx.arc(0, 0, r + 2.5, 0, Math.PI * 2);
    ctx.fillStyle = '#12141A';
    ctx.strokeStyle =
      boostNorm > 0.25
        ? `rgba(245, 130, 32, ${(0.35 + boostNorm * 0.65).toFixed(2)})`
        : 'rgba(255, 255, 255, 0.2)';
    ctx.lineWidth = 1.6;
    if (boostNorm > 0.35) {
      ctx.shadowColor = '#F58220';
      ctx.shadowBlur = 10 * boostNorm;
    }
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Spinning compressor blades (8 blades)
    ctx.rotate(spinRad);
    ctx.strokeStyle = boostNorm > 0.3 ? accent : '#9BA3B0';
    ctx.lineWidth = 1.6;
    for (let b = 0; b < 8; b++) {
      const a = (b * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(
        Math.cos(a + 0.35) * r * 0.55,
        Math.sin(a + 0.35) * r * 0.55,
        Math.cos(a) * (r - 1),
        Math.sin(a) * (r - 1)
      );
      ctx.stroke();
    }

    // Center turbine nut
    ctx.beginPath();
    ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = '#F4F4F0';
    ctx.fill();
    ctx.restore();
  }

  public renderEngine(snap: DrivetrainSnapshot, dt: number, pipeId: ExhaustPipeId): void {
    const p = snap.profile;
    const pipe = EXHAUST_PIPES[pipeId];

    if (this.lastEngineId !== p.id) {
      this.lastEngineId = p.id;
      this.exhaustParticles.length = 0;
      this.prevCylLocalDeg.fill(0);
      this.collectorGlow = 0;
    }

    const ctx = this.engineCtx;
    const w = this.eWidth;
    const h = this.eHeight;

    const visualRpm =
      snap.rpm <= 450
        ? snap.rpm
        : 450 + Math.pow((snap.rpm - 450) / (p.redlineRpm - 450), 0.72) * 1650;
    this.visualCrankDeg = (this.visualCrankDeg + (visualRpm / 60) * 360 * dt) % 720;

    // Advance turbo impeller spin speed
    const boostNorm = p.maxBoostBar > 0 ? Math.min(1, snap.boostBar / p.maxBoostBar) : 0;
    if (snap.lifecycle !== 'off') {
      const turboSpinRate = 3.5 + (snap.rpm / p.redlineRpm) * 10 + boostNorm * 22;
      this.turboSpinRad = (this.turboSpinRad + turboSpinRate * dt) % (Math.PI * 2);
    }

    for (const ev of snap.events) {
      if (ev.type === 'overrun_pop' || ev.type === 'upshift_bark') {
        this.exhaustParticles.push({
          bank: Math.random() > 0.5 ? 'left' : 'right',
          progress: 0.15,
          intensity: 1.0,
          isPop: true,
        });
        this.collectorGlow = Math.min(1, this.collectorGlow + 0.65);
      } else if (ev.type === 'compressor_surge') {
        this.surgeFlash = 1.0;
      }
    }
    this.surgeFlash = Math.max(0, this.surgeFlash - dt * 1.9);

    ctx.clearRect(0, 0, w, h);

    // Blueprint grid
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
    ctx.lineWidth = 1;
    const gridStep = 28;
    for (let gx = (w * 0.5) % gridStep; gx < w; gx += gridStep) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }
    for (let gy = (h * 0.5) % gridStep; gy < h; gy += gridStep) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    const isV12 = p.layout === 'v12';
    const isV8 = p.layout === 'v8-hotv';
    const isInline = p.layout === 'inline6-turbo' || p.layout === 'inline4-turbo';

    if (isInline) {
      this.renderInlineTurbo(ctx, w, h, snap, dt, pipeId, boostNorm);
      return;
    }
    if (p.layout === 'rotary2') {
      this.renderRotary(ctx, w, h, snap, pipeId, boostNorm, dt);
      return;
    }

    // V10 shares the V12's compact sizing (5 rows per bank)
    const isV10 = p.layout === 'v10';
    const dense = isV12 || isV10;
    const rows = isV12 ? 6 : isV10 ? 5 : isV8 ? 4 : 3;
    const cx = w * 0.5;
    const blockTop = h * 0.08;
    const blockBottom = dense ? h * 0.72 : isV8 ? h * 0.69 : h * 0.66;
    const blockH = blockBottom - blockTop;
    const rowSpacing = blockH / rows;

    const crankR = Math.min(w * (dense ? 0.032 : isV8 ? 0.038 : 0.042), dense ? 16 : isV8 ? 19 : 22);
    const rodLen = Math.min(w * (dense ? 0.13 : isV8 ? 0.138 : 0.145), dense ? 66 : isV8 ? 72 : 76);
    const boreH = Math.min(rowSpacing * (dense ? 0.72 : isV8 ? 0.66 : 0.62), dense ? 27 : isV8 ? 36 : 46);
    const pistonW = Math.min(w * (dense ? 0.036 : isV8 ? 0.041 : 0.045), dense ? 19 : isV8 ? 22 : 24);
    const cylOuterDist = crankR + rodLen + pistonW * 0.85;
    const cylInnerDist = crankR * 1.45;

    // Central crankcase / Hot-V valley
    const caseW = crankR * (isV8 ? 3.5 : 3.1);
    ctx.fillStyle = isV12 ? '#1A1619' : isV10 ? '#14181F' : isV8 ? '#151A16' : '#171A21';
    ctx.strokeStyle = isV12
      ? 'rgba(220, 20, 60, 0.28)'
      : isV10
      ? 'rgba(96, 165, 250, 0.28)'
      : isV8
      ? 'rgba(163, 230, 53, 0.26)'
      : 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(cx - caseW * 0.5, blockTop - 8, caseW, blockH + 16, 10);
    ctx.fill();
    ctx.stroke();

    // Central crankshaft main spine
    ctx.strokeStyle = '#4B5263';
    ctx.lineWidth = dense ? 5.5 : 6.5;
    ctx.beginPath();
    ctx.moveTo(cx, blockTop - 3);
    ctx.lineTo(cx, blockBottom + 3);
    ctx.stroke();

    // Bank labels pinned to outer edges (compact on narrow mobile canvases)
    const compact = w < 420;
    ctx.font = `600 ${compact ? 10 : 11}px "Inter", sans-serif`;
    ctx.fillStyle = '#8D939E';
    ctx.textAlign = 'left';
    ctx.fillText(
      dense || isV8
        ? compact ? `BANK 1 (1–${rows})` : `BANK 1 · CYL 1–${rows}`
        : 'BANK 1 · CYL 1-2-3',
      12,
      blockTop - 10
    );
    if (dense || isV8) {
      ctx.textAlign = 'center';
      ctx.fillStyle = p.accentColor;
      ctx.fillText(isV12 ? '65° V12' : isV10 ? '72° V10' : compact ? 'HOT-V V8' : '90° HOT-V TWIN-TURBO', cx, blockTop - 10);
      ctx.fillStyle = '#8D939E';
    }
    ctx.textAlign = 'right';
    ctx.fillText(
      dense || isV8
        ? compact ? `BANK 2 (${rows + 1}–${2 * rows})` : `BANK 2 · CYL ${rows + 1}–${2 * rows}`
        : 'BANK 2 · CYL 4-5-6',
      w - 12,
      blockTop - 10
    );

    const isRunning = snap.lifecycle === 'running';
    const isCranking = snap.lifecycle === 'cranking';

    // Draw all 6, 8, or 12 cylinders
    for (let i = 0; i < p.cylinders.length; i++) {
      const cyl = p.cylinders[i];
      const isLeft = cyl.bank === 'left';
      const dir = isLeft ? -1 : 1;
      const rowY = blockTop + rowSpacing * (cyl.bankIndex + 0.5);

      let localDeg = this.visualCrankDeg - cyl.firingAngle;
      if (localDeg < 0) localDeg += 720;

      if ((isRunning || isCranking) && this.prevCylLocalDeg[i] < 140 && localDeg >= 140) {
        if (!snap.sparkCut && this.exhaustParticles.length < (dense ? 72 : 54)) {
          this.exhaustParticles.push({
            bank: cyl.bank,
            progress: 0,
            intensity: 0.35 + Math.max(0, snap.load) * 0.65,
            isPop: false,
          });
        }
      }
      this.prevCylLocalDeg[i] = localDeg;

      const thetaRad = (localDeg * Math.PI) / 180;
      const rOverL = crankR / rodLen;
      const sinT = Math.sin(thetaRad);
      const cosT = Math.cos(thetaRad);

      const pinX = cx + dir * crankR * cosT;
      const pinY = rowY + crankR * sinT * (dense ? 0.34 : 0.40);
      const pistonDist =
        crankR * cosT + rodLen * Math.sqrt(Math.max(0.01, 1 - rOverL * rOverL * sinT * sinT));
      const pistonX = cx + dir * pistonDist;

      const headX = cx + dir * cylOuterDist;
      const sleeveInnerX = cx + dir * cylInnerDist;
      const sleeveLeft = Math.min(headX, sleeveInnerX);
      const sleeveW = Math.abs(headX - sleeveInnerX);

      let chamberColor = 'rgba(255,255,255,0.03)';
      let sparkFlash = 0;

      if (isRunning || isCranking) {
        if (localDeg < 180) {
          const burnFade = Math.max(0, 1 - localDeg / 165);
          const powerIntensity = snap.sparkCut ? 0.12 : (0.35 + snap.effectiveThrottle * 0.65) * burnFade;
          chamberColor = `rgba(255, ${Math.round(110 + burnFade * 125)}, 28, ${(0.18 + powerIntensity * 0.72).toFixed(2)})`;
          if (localDeg < 26 && !snap.sparkCut) {
            sparkFlash = 1 - localDeg / 26;
          }
        } else if (localDeg < 360) {
          const exFade = Math.sin(((localDeg - 180) / 180) * Math.PI);
          chamberColor = `rgba(225, 38, 28, ${(0.1 + exFade * 0.36).toFixed(2)})`;
        } else if (localDeg < 540) {
          const inFade = Math.sin(((localDeg - 360) / 180) * Math.PI);
          chamberColor = `rgba(56, 189, 248, ${(0.1 + inFade * (0.24 + snap.effectiveThrottle * 0.3)).toFixed(2)})`;
        } else {
          const compProgress = (localDeg - 540) / 180;
          chamberColor = `rgba(245, 196, 0, ${(0.08 + compProgress * 0.34).toFixed(2)})`;
        }
      }

      ctx.fillStyle = '#0D0F14';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
      ctx.lineWidth = dense ? 1.2 : 1.4;
      ctx.beginPath();
      ctx.roundRect(sleeveLeft, rowY - boreH * 0.5, sleeveW, boreH, 3);
      ctx.fill();

      const pistonCrownX = pistonX + dir * (pistonW * 0.5);
      const chamberLeft = Math.min(headX, pistonCrownX);
      const chamberW = Math.max(2, Math.abs(headX - pistonCrownX));
      ctx.fillStyle = chamberColor;
      ctx.fillRect(chamberLeft, rowY - boreH * 0.44, chamberW, boreH * 0.88);
      ctx.stroke();

      const sparkX = headX - dir * 3;
      ctx.beginPath();
      ctx.arc(sparkX, rowY, dense ? 2 : 2.4, 0, Math.PI * 2);
      ctx.fillStyle = sparkFlash > 0.1 ? '#FFFFFF' : '#525866';
      ctx.fill();

      if (sparkFlash > 0.08) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(sparkX - dir * 3, rowY, (dense ? 8 : 9.5) * sparkFlash, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 245, 190, ${(sparkFlash * 0.85).toFixed(2)})`;
        ctx.shadowColor = p.accentColor;
        ctx.shadowBlur = 12;
        ctx.fill();
        ctx.restore();
      }

      ctx.strokeStyle = dense ? '#B2BAC6' : '#9BA3B0';
      ctx.lineWidth = dense ? 3.2 : 3.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pinX, pinY);
      ctx.lineTo(pistonX, rowY);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(pinX, pinY, dense ? 3.4 : 4.2, 0, Math.PI * 2);
      ctx.fillStyle = p.accentColor;
      ctx.fill();

      ctx.fillStyle = '#D2D7DF';
      ctx.strokeStyle = '#1E222B';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(pistonX - pistonW * 0.5, rowY - boreH * 0.42, pistonW, boreH * 0.84, 2.5);
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(pistonX, rowY, dense ? 2.2 : 2.8, 0, Math.PI * 2);
      ctx.fillStyle = '#2B303B';
      ctx.fill();

      const numX = headX + dir * (dense ? 15 : 16);
      ctx.font = `700 ${dense ? 10.5 : 11.5}px "Barlow", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = sparkFlash > 0.15 ? p.accentColor : '#8D939E';
      ctx.fillText(String(cyl.id), numX, rowY);
    }

    // Draw Twin Hot-V Turbochargers inside the center valley for the Lamborghini Temerario!
    if (isV8) {
      const turboR = Math.min(caseW * 0.34, 15);
      const tY1 = blockTop + blockH * 0.30;
      const tY2 = blockTop + blockH * 0.70;
      this.drawTurboImpeller(ctx, cx, tY1, turboR, this.turboSpinRad, boostNorm, p.accentColor);
      this.drawTurboImpeller(ctx, cx, tY2, turboR, -this.turboSpinRad, boostNorm, p.accentColor);
    }

    // Exhaust Headers & Collector
    const headerYStart = blockBottom + 8;
    const xPipeY = dense ? h * 0.87 : h * 0.84;
    const tailY = h * 0.96;
    const leftPipeX = cx - cylOuterDist * 0.58;
    const rightPipeX = cx + cylOuterDist * 0.58;

    this.collectorGlow = Math.max(0, this.collectorGlow - dt * 2.4);
    const heatGlow = snap.exhaustHeat * Math.min(1, pipe.exhaustBright * 0.65);

    // Pipe tint subtly reflects metallurgy (Titanium cool blue-silver, Inconel gold-heat, Stainless warm steel)
    let pipeStroke: string;
    if (pipeId === 'akrapovic-ti') {
      pipeStroke = `rgba(${Math.round(125 + heatGlow * 95)}, ${Math.round(145 + heatGlow * 25)}, ${Math.round(185 - heatGlow * 35)}, 0.82)`;
    } else if (pipeId === 'kline-inconel') {
      pipeStroke = `rgba(${Math.round(165 + heatGlow * 90)}, ${Math.round(145 + heatGlow * 15)}, ${Math.round(115 - heatGlow * 65)}, 0.84)`;
    } else {
      pipeStroke = `rgba(${Math.round(130 + heatGlow * 125)}, ${Math.round(135 - heatGlow * 35)}, ${Math.round(145 - heatGlow * 110)}, 0.72)`;
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = pipeStroke;
    ctx.lineWidth = dense ? 5.2 : 6;

    if (pipeId === 'hpipe-touring') {
      // H-Pipe visual geometry: two parallel bank pipes joined by a horizontal balance bridge
      ctx.beginPath();
      ctx.moveTo(leftPipeX, headerYStart);
      ctx.lineTo(leftPipeX * 0.75 + cx * 0.25, tailY);
      ctx.moveTo(rightPipeX, headerYStart);
      ctx.lineTo(rightPipeX * 0.75 + cx * 0.25, tailY);
      ctx.moveTo(leftPipeX * 0.85 + cx * 0.15, xPipeY);
      ctx.lineTo(rightPipeX * 0.85 + cx * 0.15, xPipeY);
      ctx.stroke();
    } else {
      // X-Pipe / Collector crossover geometry
      ctx.beginPath();
      ctx.moveTo(leftPipeX, headerYStart);
      ctx.quadraticCurveTo(leftPipeX, xPipeY - 8, cx, xPipeY);
      ctx.lineTo(cx + 22, tailY);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(rightPipeX, headerYStart);
      ctx.quadraticCurveTo(rightPipeX, xPipeY - 8, cx, xPipeY);
      ctx.lineTo(cx - 22, tailY);
      ctx.stroke();
    }

    const junctionGlow = Math.min(1, heatGlow * 0.55 + this.collectorGlow * 0.65);
    if (junctionGlow > 0.08 && (isRunning || this.collectorGlow > 0.05)) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, xPipeY, 13, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(245, 130, 32, ${(junctionGlow * 0.45).toFixed(2)})`;
      ctx.shadowColor = '#F58220';
      ctx.shadowBlur = 16;
      ctx.fill();
      ctx.restore();
    }

    // Active real-world exhaust pipe label
    ctx.font = '600 10.5px "Inter", sans-serif';
    ctx.fillStyle = '#8D939E';
    ctx.textAlign = 'left';
    ctx.fillText(pipe.shortName, 12, tailY - 2);

    // Exhaust pulse particles
    const pulseSpeed = 1.65 + (snap.rpm / p.redlineRpm) * 4.0;
    for (let idx = this.exhaustParticles.length - 1; idx >= 0; idx--) {
      const pt = this.exhaustParticles[idx];
      pt.progress += dt * pulseSpeed;
      if (pt.progress >= 1) {
        this.exhaustParticles.splice(idx, 1);
        continue;
      }

      const t = pt.progress;
      let px: number;
      let py: number;
      const startX = pt.bank === 'left' ? leftPipeX : rightPipeX;

      if (pipeId === 'hpipe-touring') {
        const endX = startX * 0.75 + cx * 0.25;
        px = startX + (endX - startX) * t;
        py = headerYStart + (tailY - headerYStart) * t;
      } else {
        const endX = pt.bank === 'left' ? cx + 22 : cx - 22;
        if (t < 0.62) {
          const u = t / 0.62;
          const inv = 1 - u;
          const ctrlY = xPipeY - 8;
          px = inv * inv * startX + 2 * inv * u * startX + u * u * cx;
          py = inv * inv * headerYStart + 2 * inv * u * ctrlY + u * u * xPipeY;
        } else {
          const u = (t - 0.62) / 0.38;
          px = cx + (endX - cx) * u;
          py = xPipeY + (tailY - xPipeY) * u;
        }
      }

      ctx.beginPath();
      ctx.arc(px, py, pt.isPop ? 5.2 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = pt.isPop
        ? `rgba(255, 220, 90, ${(1 - t).toFixed(2)})`
        : `rgba(245, 130, 32, ${((1 - t) * pt.intensity * 0.9).toFixed(2)})`;
      ctx.fill();
    }
  }

  /** Inline single-turbo engines (2JZ inline-6, K20C1 inline-4): one row per cylinder. */
  private renderInlineTurbo(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    snap: DrivetrainSnapshot,
    dt: number,
    pipeId: ExhaustPipeId,
    boostNorm: number
  ): void {
    const p = snap.profile;
    const pipe = EXHAUST_PIPES[pipeId];
    const compact = w < 420;

    const n = p.cylinders.length;
    const isI6 = n === 6;
    const crankX = w * 0.42;
    const blockTop = h * 0.09;
    const blockBottom = h * (isI6 ? 0.84 : 0.74);
    const blockH = blockBottom - blockTop;
    const rowSpacing = blockH / n;
    const accent = p.accentColor;
    const accentRgb = [1, 3, 5].map((k) => parseInt(accent.slice(k, k + 2), 16)).join(', ');

    const crankR = Math.min(w * 0.032, 16);
    const rodLen = Math.min(w * 0.135, 68);
    const boreH = Math.min(rowSpacing * 0.72, 28);
    const pistonW = Math.min(w * 0.038, 20);
    const cylOuterDist = crankR + rodLen + pistonW * 0.85;
    const cylInnerDist = crankR * 1.45;
    const headX = crankX - cylOuterDist;

    // Inline-6 cast-iron block crankcase
    const caseW = crankR * 2.9;
    ctx.fillStyle = '#191614';
    ctx.strokeStyle = `rgba(${accentRgb}, 0.30)`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(crankX - caseW * 0.5, blockTop - 8, caseW, blockH + 16, 10);
    ctx.fill();
    ctx.stroke();

    // Crankshaft spine
    ctx.strokeStyle = '#525968';
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(crankX, blockTop - 3);
    ctx.lineTo(crankX, blockBottom + 3);
    ctx.stroke();

    // Header labels
    ctx.font = `600 ${compact ? 10 : 11}px "Inter", sans-serif`;
    ctx.fillStyle = '#8D939E';
    ctx.textAlign = 'left';
    ctx.fillText(
      compact ? `INLINE-${n} (1–${n})` : isI6 ? '2JZ-GTE INLINE-6 · CYL 1–6' : `${p.tachBadge} INLINE-${n} · CYL 1–${n}`,
      12,
      blockTop - 11
    );
    ctx.textAlign = 'right';
    ctx.fillStyle = this.surgeFlash > 0.1 ? '#FF6A00' : '#8D939E';
    ctx.fillText(
      this.surgeFlash > 0.1
        ? 'STUTUTU · COMPRESSOR SURGE'
        : p.turboStyle === 'single-surge'
        ? 'BIG SINGLE TURBO · NO BOV'
        : compact
        ? 'SINGLE TURBO'
        : 'SINGLE TURBO · RECIRC VALVE',
      w - 12,
      blockTop - 11
    );

    const turboX = Math.min(w - 58, crankX + Math.max(88, w * 0.25));
    const turboY = blockTop + blockH * 0.44;
    const turboR = Math.min(32, w * 0.068);

    // 6-into-1 tubular exhaust manifold runners sweeping into the Big Single Turbo
    const heatGlow = snap.exhaustHeat * Math.min(1, pipe.exhaustBright * 0.65);
    const manifoldStroke = `rgba(${Math.round(145 + heatGlow * 110)}, ${Math.round(125 - heatGlow * 20)}, ${Math.round(110 - heatGlow * 80)}, 0.72)`;
    ctx.strokeStyle = manifoldStroke;
    ctx.lineWidth = 3.2;
    for (let r = 0; r < n; r++) {
      const rowY = blockTop + rowSpacing * (r + 0.5);
      ctx.beginPath();
      ctx.moveTo(crankX + caseW * 0.5, rowY);
      ctx.quadraticCurveTo(crankX + (turboX - crankX) * 0.55, rowY, turboX - turboR * 0.85, turboY);
      ctx.stroke();
    }

    // Thick 4-inch single downpipe exiting bottom of turbo
    ctx.strokeStyle = manifoldStroke;
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(turboX, turboY + turboR);
    ctx.lineTo(turboX, h * 0.94);
    ctx.stroke();

    // Big Single Snail Turbocharger housing + spinning billet wheel
    this.drawTurboImpeller(
      ctx,
      turboX,
      turboY,
      turboR,
      this.turboSpinRad * (this.surgeFlash > 0.15 ? -0.5 : 1),
      Math.max(boostNorm, this.surgeFlash),
      accent
    );

    // Boost / Surge ring pulse around turbo on STUTUTU
    if (this.surgeFlash > 0.05) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(turboX, turboY, turboR + 6 + (1 - this.surgeFlash) * 14, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 106, 0, ${(this.surgeFlash * 0.85).toFixed(2)})`;
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.restore();
    }

    // Draw all 6 inline cylinders (Cyl 1..6) on the left of crankshaft
    const isRunning = snap.lifecycle === 'running';
    const isCranking = snap.lifecycle === 'cranking';

    for (let i = 0; i < p.cylinders.length; i++) {
      const cyl = p.cylinders[i];
      const rowY = blockTop + rowSpacing * (cyl.bankIndex + 0.5);

      let localDeg = this.visualCrankDeg - cyl.firingAngle;
      if (localDeg < 0) localDeg += 720;

      if ((isRunning || isCranking) && this.prevCylLocalDeg[i] < 140 && localDeg >= 140) {
        if (!snap.sparkCut && this.exhaustParticles.length < 40) {
          this.exhaustParticles.push({
            bank: 'left',
            progress: 0,
            intensity: 0.4 + Math.max(0, snap.load) * 0.6,
            isPop: false,
          });
        }
      }
      this.prevCylLocalDeg[i] = localDeg;

      const thetaRad = (localDeg * Math.PI) / 180;
      const rOverL = crankR / rodLen;
      const sinT = Math.sin(thetaRad);
      const cosT = Math.cos(thetaRad);

      const pinX = crankX - crankR * cosT;
      const pinY = rowY + crankR * sinT * 0.34;
      const pistonDist =
        crankR * cosT + rodLen * Math.sqrt(Math.max(0.01, 1 - rOverL * rOverL * sinT * sinT));
      const pistonX = crankX - pistonDist;

      const sleeveInnerX = crankX - cylInnerDist;
      const sleeveLeft = Math.min(headX, sleeveInnerX);
      const sleeveW = Math.abs(headX - sleeveInnerX);

      let chamberColor = 'rgba(255,255,255,0.03)';
      let sparkFlash = 0;

      if (isRunning || isCranking) {
        if (localDeg < 180) {
          const burnFade = Math.max(0, 1 - localDeg / 165);
          const powerIntensity = snap.sparkCut ? 0.12 : (0.35 + snap.effectiveThrottle * 0.65) * burnFade;
          chamberColor = `rgba(255, ${Math.round(110 + burnFade * 125)}, 28, ${(0.18 + powerIntensity * 0.72).toFixed(2)})`;
          if (localDeg < 26 && !snap.sparkCut) sparkFlash = 1 - localDeg / 26;
        } else if (localDeg < 360) {
          const exFade = Math.sin(((localDeg - 180) / 180) * Math.PI);
          chamberColor = `rgba(225, 38, 28, ${(0.1 + exFade * 0.36).toFixed(2)})`;
        } else if (localDeg < 540) {
          const inFade = Math.sin(((localDeg - 360) / 180) * Math.PI);
          chamberColor = `rgba(56, 189, 248, ${(0.1 + inFade * (0.24 + snap.effectiveThrottle * 0.3)).toFixed(2)})`;
        } else {
          const compProgress = (localDeg - 540) / 180;
          chamberColor = `rgba(245, 196, 0, ${(0.08 + compProgress * 0.34).toFixed(2)})`;
        }
      }

      ctx.fillStyle = '#0D0F14';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.roundRect(sleeveLeft, rowY - boreH * 0.5, sleeveW, boreH, 3);
      ctx.fill();

      const pistonCrownX = pistonX - pistonW * 0.5;
      const chamberLeft = Math.min(headX, pistonCrownX);
      const chamberW = Math.max(2, Math.abs(headX - pistonCrownX));
      ctx.fillStyle = chamberColor;
      ctx.fillRect(chamberLeft, rowY - boreH * 0.44, chamberW, boreH * 0.88);
      ctx.stroke();

      const sparkX = headX + 3;
      ctx.beginPath();
      ctx.arc(sparkX, rowY, 2, 0, Math.PI * 2);
      ctx.fillStyle = sparkFlash > 0.1 ? '#FFFFFF' : '#525866';
      ctx.fill();

      if (sparkFlash > 0.08) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(sparkX + 3, rowY, 8.5 * sparkFlash, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 245, 190, ${(sparkFlash * 0.85).toFixed(2)})`;
        ctx.shadowColor = '#FF6A00';
        ctx.shadowBlur = 12;
        ctx.fill();
        ctx.restore();
      }

      ctx.strokeStyle = '#B2BAC6';
      ctx.lineWidth = 3.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pinX, pinY);
      ctx.lineTo(pistonX, rowY);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(pinX, pinY, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();

      ctx.fillStyle = '#D2D7DF';
      ctx.strokeStyle = '#1E222B';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(pistonX - pistonW * 0.5, rowY - boreH * 0.42, pistonW, boreH * 0.84, 2.5);
      ctx.fill();
      ctx.stroke();

      ctx.font = '700 11px "Barlow", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = sparkFlash > 0.15 ? '#FF6A00' : '#8D939E';
      ctx.fillText(String(cyl.id), headX - 15, rowY);
    }

    // Animated exhaust pulses traveling down the 4-inch downpipe
    const pulseSpeed = 1.8 + (snap.rpm / p.redlineRpm) * 4.2;
    for (let idx = this.exhaustParticles.length - 1; idx >= 0; idx--) {
      const pt = this.exhaustParticles[idx];
      pt.progress += dt * pulseSpeed;
      if (pt.progress >= 1) {
        this.exhaustParticles.splice(idx, 1);
        continue;
      }
      const py = turboY + turboR + (h * 0.94 - (turboY + turboR)) * pt.progress;
      ctx.beginPath();
      ctx.arc(turboX, py, pt.isPop ? 5.2 : 3.4, 0, Math.PI * 2);
      ctx.fillStyle = pt.isPop
        ? `rgba(255, 220, 90, ${(1 - pt.progress).toFixed(2)})`
        : `rgba(255, 106, 0, ${((1 - pt.progress) * pt.intensity * 0.9).toFixed(2)})`;
      ctx.fill();
    }

    // Active pipe label at bottom left
    ctx.font = '600 10.5px "Inter", sans-serif';
    ctx.fillStyle = '#8D939E';
    ctx.textAlign = 'left';
    ctx.fillText(isI6 ? `6-INTO-1 BIG TURBO · ${pipe.shortName}` : `${n}-INTO-1 TURBO · ${pipe.shortName}`, 12, h - 8);
  }

  /**
   * Twin-rotor Wankel cutaway. Each rotor's apexes trace the epitrochoid
   *   x = e·cos 3α + R·cos α,  y = e·sin 3α + R·sin α,
   * with the rotor centre orbiting the eccentric shaft (radius e) and the rotor turning at ⅓ shaft
   * speed. A face's flank-midpoint direction β sets its stroke: chamber phase = 2·(β − 90°).
   */
  private renderRotary(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    snap: DrivetrainSnapshot,
    pipeId: ExhaustPipeId,
    boostNorm: number,
    dt: number
  ): void {
    const p = snap.profile;
    const pipe = EXHAUST_PIPES[pipeId];
    const compact = w < 420;
    const rotors = p.rotors ?? 2;
    const isRunning = snap.lifecycle === 'running';
    const isActive = isRunning || snap.lifecycle === 'cranking';

    const R = Math.min(w / (rotors * 2.9), h * 0.27);
    const e = R * (15 / 105);
    const cy = h * 0.4;
    const turboY = h * 0.84;
    const exitY = h - 4;

    ctx.font = `600 ${compact ? 10 : 11}px "Inter", sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#8D939E';
    ctx.fillText(compact ? '13B TWIN-ROTOR' : '13B-REW TWIN-ROTOR · 2 × 654 cc', 12, 16);
    const switchRpm = p.sequentialTurboRpm ?? Infinity;
    const twin = isRunning && snap.rpm >= switchRpm && snap.effectiveThrottle > 0.6;
    ctx.textAlign = 'right';
    ctx.fillStyle = twin ? p.accentColor : '#8D939E';
    ctx.fillText(twin ? 'SEQUENTIAL · TWIN TURBO' : 'SEQUENTIAL · PRIMARY ONLY', w - 12, 16);

    // Flank bulge (Bézier control radius): flank crown at 0.7·R, just inside the housing waist at TDC
    const FLANK = 0.9;
    const pt = (cx: number, a: number) => ({
      x: cx + e * Math.cos(3 * a) + R * Math.cos(a),
      y: cy - (e * Math.sin(3 * a) + R * Math.sin(a)), // math y-up → canvas
    });
    const heat = snap.exhaustHeat * Math.min(1, pipe.exhaustBright * 0.65);
    const manifold = `rgba(${Math.round(145 + heat * 110)}, ${Math.round(125 - heat * 20)}, ${Math.round(110 - heat * 80)}, 0.72)`;
    const primaryX = w * 0.5 - R * 0.75;
    const secondaryX = w * 0.5 + R * 0.75;

    for (let r = 0; r < rotors; r++) {
      const cx = w * (r + 0.5) / rotors;
      // Shaft angle for this rotor (rotor 2 is phased 180°); +90° so rotor 1 fires at crank 0°
      const theta = ((this.visualCrankDeg + r * (360 / rotors) + 90) * Math.PI) / 180;

      // Exhaust runner (peripheral port, bottom-left) → primary turbo
      ctx.strokeStyle = manifold;
      ctx.lineWidth = 3.2;
      const port = pt(cx, (215 * Math.PI) / 180);
      ctx.beginPath();
      ctx.moveTo(port.x, port.y);
      ctx.quadraticCurveTo(port.x - R * 0.1, turboY - R * 0.2, primaryX, turboY);
      ctx.stroke();

      // Housing (trochoid surface)
      ctx.beginPath();
      for (let k = 0; k <= 96; k++) {
        const q = pt(cx, (k / 96) * Math.PI * 2);
        if (k === 0) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      }
      ctx.closePath();
      ctx.fillStyle = '#0D0F14';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Ports: side intake (bottom-right, drawn as a window) and peripheral exhaust (bottom-left)
      const intake = pt(cx, (305 * Math.PI) / 180);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.fillRect(intake.x - R * 0.12, intake.y - R * 0.2, R * 0.12, R * 0.12);
      ctx.fillStyle = 'rgba(225, 38, 28, 0.6)';
      ctx.fillRect(port.x - 3, port.y - 3, 6, 6);

      // Rotor centre orbits the shaft; apexes at ⅓ shaft angle
      const rc = { x: cx + e * Math.cos(theta), y: cy - e * Math.sin(theta) };
      const apexAngle = (i: number) => theta / 3 + (i * 2 * Math.PI) / 3;
      let sparkFlash = 0;
      for (let i = 0; i < 3; i++) {
        const a0 = apexAngle(i);
        const a1 = apexAngle(i + 1);
        const mid = a0 + Math.PI / 3;
        // Chamber phase of this face (0 = compression TDC at the plugs)
        let phase = 2 * ((mid * 180) / Math.PI - 90);
        phase = ((phase % 720) + 720) % 720;
        let color = 'rgba(255,255,255,0.03)';
        if (isActive) {
          if (phase < 180) {
            const burn = Math.max(0, 1 - phase / 165);
            const intensity = snap.sparkCut ? 0.12 : (0.35 + snap.effectiveThrottle * 0.65) * burn;
            color = `rgba(255, ${Math.round(110 + burn * 125)}, 28, ${(0.18 + intensity * 0.72).toFixed(2)})`;
            if (phase < 30 && !snap.sparkCut) sparkFlash = Math.max(sparkFlash, 1 - phase / 30);
          } else if (phase < 360) {
            color = `rgba(225, 38, 28, ${(0.1 + Math.sin(((phase - 180) / 180) * Math.PI) * 0.36).toFixed(2)})`;
          } else if (phase < 540) {
            color = `rgba(56, 189, 248, ${(0.1 + Math.sin(((phase - 360) / 180) * Math.PI) * (0.24 + snap.effectiveThrottle * 0.3)).toFixed(2)})`;
          } else {
            color = `rgba(245, 196, 0, ${(0.08 + ((phase - 540) / 180) * 0.34).toFixed(2)})`;
          }
          // Peripheral exhaust port opens (≈130° of chamber phase): pulse into the manifold
          const key = r * 3 + i;
          if (isRunning && this.prevCylLocalDeg[key] < 130 && phase >= 130 && !snap.sparkCut && this.exhaustParticles.length < 40) {
            this.exhaustParticles.push({ bank: r === 0 ? 'left' : 'right', progress: 0, intensity: 0.4 + Math.max(0, snap.load) * 0.6, isPop: false });
          }
          this.prevCylLocalDeg[key] = phase;
        }
        // Working chamber: housing arc between the apexes, back along the rotor flank
        ctx.beginPath();
        for (let k = 0; k <= 24; k++) {
          const q = pt(cx, a0 + ((a1 - a0) * k) / 24);
          if (k === 0) ctx.moveTo(q.x, q.y);
          else ctx.lineTo(q.x, q.y);
        }
        const ctrl = { x: rc.x + R * FLANK * Math.cos(mid), y: rc.y - R * FLANK * Math.sin(mid) };
        const A0 = { x: rc.x + R * Math.cos(a0), y: rc.y - R * Math.sin(a0) };
        ctx.quadraticCurveTo(ctrl.x, ctrl.y, A0.x, A0.y);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      }

      // Rotor body (three convex flanks)
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const a0 = apexAngle(i);
        const a1 = apexAngle(i + 1);
        const mid = a0 + Math.PI / 3;
        const A0 = { x: rc.x + R * Math.cos(a0), y: rc.y - R * Math.sin(a0) };
        const A1 = { x: rc.x + R * Math.cos(a1), y: rc.y - R * Math.sin(a1) };
        if (i === 0) ctx.moveTo(A0.x, A0.y);
        ctx.quadraticCurveTo(rc.x + R * FLANK * Math.cos(mid), rc.y - R * FLANK * Math.sin(mid), A1.x, A1.y);
      }
      ctx.closePath();
      ctx.fillStyle = '#C9CED6';
      ctx.fill();
      ctx.strokeStyle = '#1E222B';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      // Apex seals
      ctx.fillStyle = p.accentColor;
      for (let i = 0; i < 3; i++) {
        const a = apexAngle(i);
        ctx.beginPath();
        ctx.arc(rc.x + R * Math.cos(a), rc.y - R * Math.sin(a), 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
      // Rotor internal gear, stationary gear and eccentric shaft
      ctx.strokeStyle = '#6B7280';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(rc.x, rc.y, R * 0.34, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.22, 0, Math.PI * 2);
      ctx.fillStyle = '#3A3F4B';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(rc.x, rc.y, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = p.accentColor;
      ctx.fill();

      // Leading + trailing spark plugs at the top (minor-axis) waist
      for (const dx of [-R * 0.16, R * 0.16]) {
        const plugX = cx + dx;
        const plugY = cy - (R - e) - 4;
        ctx.beginPath();
        ctx.arc(plugX, plugY, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = sparkFlash > 0.1 ? '#FFFFFF' : '#525866';
        ctx.fill();
        if (sparkFlash > 0.08) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(plugX, plugY + 4, 8 * sparkFlash, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255, 245, 190, ${(sparkFlash * 0.85).toFixed(2)})`;
          ctx.shadowColor = '#FF6A00';
          ctx.shadowBlur = 12;
          ctx.fill();
          ctx.restore();
        }
      }
      ctx.font = '700 11px "Barlow", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = sparkFlash > 0.15 ? p.accentColor : '#8D939E';
      ctx.fillText(`ROTOR ${r + 1}`, cx, cy + R - e + 16);
    }

    // Sequential turbos: the primary always spins; the secondary is pre-spun and joins under load
    const turboR = Math.min(24, w * 0.05);
    ctx.strokeStyle = manifold;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(primaryX, turboY);
    ctx.lineTo(secondaryX, turboY);
    ctx.moveTo(w * 0.5, turboY);
    ctx.lineTo(w * 0.5, exitY);
    ctx.stroke();
    this.drawTurboImpeller(ctx, primaryX, turboY, turboR, this.turboSpinRad, boostNorm, p.accentColor);
    this.drawTurboImpeller(ctx, secondaryX, turboY, turboR, twin ? this.turboSpinRad * 0.97 : this.turboSpinRad * 0.25, twin ? boostNorm : 0, p.accentColor);
    ctx.font = `600 ${compact ? 9 : 10}px "Inter", sans-serif`;
    ctx.fillStyle = '#8D939E';
    ctx.textAlign = 'center';
    ctx.fillText('PRIMARY', primaryX, turboY - turboR - 6);
    ctx.fillStyle = twin ? p.accentColor : '#8D939E';
    ctx.fillText('SECONDARY', secondaryX, turboY - turboR - 6);

    // Exhaust pulses down the downpipe
    const pulseSpeed = 1.8 + (snap.rpm / p.redlineRpm) * 4.2;
    for (let idx = this.exhaustParticles.length - 1; idx >= 0; idx--) {
      const pt2 = this.exhaustParticles[idx];
      pt2.progress += dt * pulseSpeed;
      if (pt2.progress >= 1) {
        this.exhaustParticles.splice(idx, 1);
        continue;
      }
      const py = turboY + (exitY - turboY) * pt2.progress;
      ctx.beginPath();
      ctx.arc(w * 0.5, py, pt2.isPop ? 5.2 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = pt2.isPop
        ? `rgba(255, 220, 90, ${(1 - pt2.progress).toFixed(2)})`
        : `rgba(242, 194, 48, ${((1 - pt2.progress) * pt2.intensity * 0.9).toFixed(2)})`;
      ctx.fill();
    }

    ctx.font = '600 10.5px "Inter", sans-serif';
    ctx.fillStyle = '#8D939E';
    ctx.textAlign = 'left';
    ctx.fillText(compact ? pipe.shortName.split(' ')[0] : `PERIPHERAL EXHAUST PORTS · ${pipe.shortName}`, 12, h - 8);
  }

  public renderSpectrum(
    freqData: Uint8Array,
    sampleRate: number,
    rpm: number,
    profile: EngineProfile,
    hasAudio: boolean
  ): void {
    const ctx = this.spectrumCtx;
    const w = this.sWidth;
    const h = this.sHeight;

    ctx.clearRect(0, 0, w, h);

    const maxHz = profile.spectrumMaxHz;
    const nyquist = sampleRate * 0.5;
    const maxBin = Math.min(freqData.length - 1, Math.floor((maxHz / nyquist) * freqData.length));

    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    for (let y = h * 0.25; y < h; y += h * 0.25) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    if (hasAudio && maxBin > 0) {
      const barCount = Math.min(96, maxBin);
      const barW = w / barCount;

      for (let b = 0; b < barCount; b++) {
        const binIdx = Math.floor((b / barCount) * maxBin);
        const val = freqData[binIdx] / 255;
        const barH = Math.max(2, val * (h - 14));
        const x = b * barW;

        const grad = ctx.createLinearGradient(0, h - barH, 0, h);
        grad.addColorStop(0, val > 0.72 ? profile.redlineColor : profile.accentColor);
        grad.addColorStop(1, 'rgba(245, 196, 0, 0.12)');
        ctx.fillStyle = grad;
        ctx.fillRect(x + 1, h - barH, Math.max(1, barW - 2), barH);
      }
    }

    if (rpm > 150) {
      const [o1, o2, o3] = profile.harmonicOrders;
      const fmt = formatOrderLabel;
      const orders = [
        { label: fmt(o1), mult: o1, color: profile.accentColor },
        { label: fmt(o2), mult: o2, color: '#38BDF8' },
        { label: fmt(o3), mult: o3, color: profile.redlineColor },
      ];

      ctx.font = '600 10px "Inter", sans-serif';
      ctx.textAlign = 'center';

      for (const ord of orders) {
        const hz = (rpm / 60) * ord.mult;
        if (hz > maxHz) continue;
        const x = (hz / maxHz) * w;

        ctx.strokeStyle = ord.color;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x, 14);
        ctx.lineTo(x, h);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = ord.color;
        ctx.fillText(ord.label, Math.min(w - 16, Math.max(16, x)), 10);
      }
    }
  }
}
