import { EXHAUST_PIPES, EngineProfile, ExhaustPipeId } from '../sim/specs';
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
    const isI6 = p.layout === 'inline6-turbo';

    if (isI6) {
      this.renderInline6Turbo(ctx, w, h, snap, dt, pipeId, boostNorm);
      return;
    }

    const rows = isV12 ? 6 : isV8 ? 4 : 3;
    const cx = w * 0.5;
    const blockTop = h * 0.08;
    const blockBottom = isV12 ? h * 0.72 : isV8 ? h * 0.69 : h * 0.66;
    const blockH = blockBottom - blockTop;
    const rowSpacing = blockH / rows;

    const crankR = Math.min(w * (isV12 ? 0.032 : isV8 ? 0.038 : 0.042), isV12 ? 16 : isV8 ? 19 : 22);
    const rodLen = Math.min(w * (isV12 ? 0.13 : isV8 ? 0.138 : 0.145), isV12 ? 66 : isV8 ? 72 : 76);
    const boreH = Math.min(rowSpacing * (isV12 ? 0.72 : isV8 ? 0.66 : 0.62), isV12 ? 27 : isV8 ? 36 : 46);
    const pistonW = Math.min(w * (isV12 ? 0.036 : isV8 ? 0.041 : 0.045), isV12 ? 19 : isV8 ? 22 : 24);
    const cylOuterDist = crankR + rodLen + pistonW * 0.85;
    const cylInnerDist = crankR * 1.45;

    // Central crankcase / Hot-V valley
    const caseW = crankR * (isV8 ? 3.5 : 3.1);
    ctx.fillStyle = isV12 ? '#1A1619' : isV8 ? '#151A16' : '#171A21';
    ctx.strokeStyle = isV12
      ? 'rgba(220, 20, 60, 0.28)'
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
    ctx.lineWidth = isV12 ? 5.5 : 6.5;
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
      isV12
        ? compact ? 'BANK 1 (1–6)' : 'BANK 1 · CYL 1–6'
        : isV8
        ? compact ? 'BANK 1 (1–4)' : 'BANK 1 · CYL 1–4'
        : 'BANK 1 · CYL 1-2-3',
      12,
      blockTop - 10
    );
    if (isV12 || isV8) {
      ctx.textAlign = 'center';
      ctx.fillStyle = p.accentColor;
      ctx.fillText(isV12 ? '65° V12' : compact ? 'HOT-V V8' : '90° HOT-V TWIN-TURBO', cx, blockTop - 10);
      ctx.fillStyle = '#8D939E';
    }
    ctx.textAlign = 'right';
    ctx.fillText(
      isV12
        ? compact ? 'BANK 2 (7–12)' : 'BANK 2 · CYL 7–12'
        : isV8
        ? compact ? 'BANK 2 (5–8)' : 'BANK 2 · CYL 5–8'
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
        if (!snap.sparkCut && this.exhaustParticles.length < (isV12 ? 72 : 54)) {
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
      const pinY = rowY + crankR * sinT * (isV12 ? 0.34 : 0.40);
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
      ctx.lineWidth = isV12 ? 1.2 : 1.4;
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
      ctx.arc(sparkX, rowY, isV12 ? 2 : 2.4, 0, Math.PI * 2);
      ctx.fillStyle = sparkFlash > 0.1 ? '#FFFFFF' : '#525866';
      ctx.fill();

      if (sparkFlash > 0.08) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(sparkX - dir * 3, rowY, (isV12 ? 8 : 9.5) * sparkFlash, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 245, 190, ${(sparkFlash * 0.85).toFixed(2)})`;
        ctx.shadowColor = p.accentColor;
        ctx.shadowBlur = 12;
        ctx.fill();
        ctx.restore();
      }

      ctx.strokeStyle = isV12 ? '#B2BAC6' : '#9BA3B0';
      ctx.lineWidth = isV12 ? 3.2 : 3.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pinX, pinY);
      ctx.lineTo(pistonX, rowY);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(pinX, pinY, isV12 ? 3.4 : 4.2, 0, Math.PI * 2);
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
      ctx.arc(pistonX, rowY, isV12 ? 2.2 : 2.8, 0, Math.PI * 2);
      ctx.fillStyle = '#2B303B';
      ctx.fill();

      const numX = headX + dir * (isV12 ? 15 : 16);
      ctx.font = `700 ${isV12 ? 10.5 : 11.5}px "Barlow", sans-serif`;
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
    const xPipeY = isV12 ? h * 0.87 : h * 0.84;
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
    ctx.lineWidth = isV12 ? 5.2 : 6;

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

  private renderInline6Turbo(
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

    const crankX = w * 0.42;
    const blockTop = h * 0.09;
    const blockBottom = h * 0.84;
    const blockH = blockBottom - blockTop;
    const rowSpacing = blockH / 6;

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
    ctx.strokeStyle = 'rgba(255, 106, 0, 0.30)';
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
    ctx.fillText(compact ? 'INLINE-6 (1–6)' : '2JZ-GTE INLINE-6 · CYL 1–6', 12, blockTop - 11);
    ctx.textAlign = 'right';
    ctx.fillStyle = this.surgeFlash > 0.1 ? '#FF6A00' : '#8D939E';
    ctx.fillText(
      this.surgeFlash > 0.1 ? 'STUTUTU · COMPRESSOR SURGE' : 'BIG SINGLE TURBO · NO BOV',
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
    for (let r = 0; r < 6; r++) {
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
      '#FF6A00'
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
      ctx.fillStyle = '#FF6A00';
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
    ctx.fillText(`6-INTO-1 BIG TURBO · ${pipe.shortName}`, 12, h - 8);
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
      const fmt = (n: number) => (n === 3 ? '3rd' : `${n}th`);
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
