import { DrivetrainSnapshot } from '../sim/drivetrain';

export class EngineTachometer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private displayRpm = 0;
  private width = 360;
  private height = 360;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D context for tachometer');
    this.ctx = ctx;
    this.resize();
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(240, rect.width || 340);
    this.height = Math.max(240, rect.height || 340);
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  public render(snap: DrivetrainSnapshot, timeMs: number): void {
    const p = snap.profile;
    this.displayRpm += (snap.rpm - this.displayRpm) * 0.28;

    const ctx = this.ctx;
    const cx = this.width * 0.5;
    const cy = this.height * 0.52;
    const radius = Math.min(this.width, this.height) * 0.43;

    ctx.clearRect(0, 0, this.width, this.height);

    const startAngle = (135 * Math.PI) / 180;
    const endAngle = (405 * Math.PI) / 180;
    const totalSweep = endAngle - startAngle;
    const rpmToAngle = (r: number) =>
      startAngle + (Math.max(0, Math.min(p.maxDisplayRpm, r)) / p.maxDisplayRpm) * totalSweep;

    // Outer machined bezel
    const bezelGrad = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    bezelGrad.addColorStop(0, '#2C303A');
    bezelGrad.addColorStop(0.5, '#171920');
    bezelGrad.addColorStop(1, '#262A33');

    ctx.beginPath();
    ctx.arc(cx, cy, radius + 8, 0, Math.PI * 2);
    ctx.fillStyle = bezelGrad;
    ctx.fill();

    // Inner dial face
    const faceGrad = ctx.createRadialGradient(cx, cy - radius * 0.2, radius * 0.08, cx, cy, radius);
    faceGrad.addColorStop(0, '#181B22');
    faceGrad.addColorStop(0.75, '#0E1015');
    faceGrad.addColorStop(1, '#090A0D');

    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = faceGrad;
    ctx.fill();

    // Base track ring
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.88, startAngle, endAngle);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Redline arc (9,000 -> 10,000 for GT3, 9,500 -> 10,000 for 12Cilindri)
    const redStart = rpmToAngle(p.redlineRpm);
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.88, redStart, endAngle);
    ctx.strokeStyle = p.redlineColor;
    ctx.lineWidth = 6;
    ctx.stroke();

    // Pre-redline warning arc
    const warnStart = rpmToAngle(p.warnRpm);
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.88, warnStart, redStart);
    ctx.strokeStyle = 'rgba(245, 196, 0, 0.72)';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Active RPM progress arc
    if (this.displayRpm > 50) {
      const curAngle = rpmToAngle(this.displayRpm);
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 0.88, startAngle, curAngle);
      ctx.strokeStyle =
        this.displayRpm >= p.redlineRpm - 180
          ? p.redlineColor
          : this.displayRpm >= p.shiftLightStartRpm
          ? p.accentColor
          : 'rgba(244, 244, 240, 0.45)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // Tick marks & numerals
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let rpm = 0; rpm <= p.maxDisplayRpm; rpm += 250) {
      const angle = rpmToAngle(rpm);
      const isMajor = rpm % 1000 === 0;
      const isMid = rpm % 500 === 0 && !isMajor;
      const isRed = rpm >= p.redlineRpm;

      const outerR = radius * 0.85;
      const innerR = isMajor ? radius * 0.72 : isMid ? radius * 0.77 : radius * 0.80;

      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * innerR, cy + Math.sin(angle) * innerR);
      ctx.lineTo(cx + Math.cos(angle) * outerR, cy + Math.sin(angle) * outerR);
      ctx.strokeStyle = isRed
        ? p.redlineColor
        : isMajor
        ? '#F4F4F0'
        : 'rgba(244, 244, 240, 0.35)';
      ctx.lineWidth = isMajor ? 2.4 : 1.2;
      ctx.stroke();

      if (isMajor) {
        const labelR = radius * 0.59;
        const lx = cx + Math.cos(angle) * labelR;
        const ly = cy + Math.sin(angle) * labelR;
        ctx.font = `700 ${Math.round(radius * 0.13)}px "Barlow", sans-serif`;
        ctx.fillStyle = isRed ? p.redlineColor : '#F4F4F0';
        ctx.fillText(String(rpm / 1000), lx, ly);
      }
    }

    // Engine badge on upper dial
    ctx.font = `700 ${Math.round(radius * 0.084)}px "Barlow", sans-serif`;
    ctx.fillStyle = p.accentColor;
    ctx.fillText(p.tachBadge, cx, cy - radius * 0.31);
    ctx.font = `500 ${Math.round(radius * 0.064)}px "Inter", sans-serif`;
    ctx.fillStyle = '#8D939E';
    ctx.fillText('1/min × 1000', cx, cy - radius * 0.21);

    // Progressive Shift-Light LEDs across top bezel
    const ledCount = 11;
    const ledArcStart = (-132 * Math.PI) / 180;
    const ledArcEnd = (-48 * Math.PI) / 180;
    const flashOn = Math.floor(timeMs / 65) % 2 === 0;
    const atShiftPoint = this.displayRpm >= p.shiftLightFlashRpm;
    const ledSpan = p.shiftLightFlashRpm - p.shiftLightStartRpm;

    for (let i = 0; i < ledCount; i++) {
      const frac = i / (ledCount - 1);
      const a = ledArcStart + frac * (ledArcEnd - ledArcStart);
      const lx = cx + Math.cos(a) * (radius + 1.5);
      const ly = cy + Math.sin(a) * (radius + 1.5);

      const threshold = p.shiftLightStartRpm + frac * ledSpan;
      const lit = atShiftPoint ? flashOn : this.displayRpm >= threshold;

      let color = '#22C55E';
      if (i >= 4 && i <= 7) color = p.accentColor;
      if (i >= 8) color = p.redlineColor;

      ctx.beginPath();
      ctx.arc(lx, ly, 3.6, 0, Math.PI * 2);
      if (lit) {
        ctx.fillStyle = color;
        ctx.shadowColor = color;
        ctx.shadowBlur = 10;
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.1)';
        ctx.shadowBlur = 0;
      }
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    // Digital readout inset
    const boxW = radius * 0.72;
    const boxH = radius * 0.44;
    const boxX = cx - boxW / 2;
    const boxY = cy + radius * 0.26;

    ctx.fillStyle = 'rgba(11, 12, 15, 0.92)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, 6);
    ctx.fill();
    ctx.stroke();

    // Gear Display
    const gearText = snap.gear === 0 ? 'N' : String(snap.gear);
    ctx.font = `800 ${Math.round(radius * 0.24)}px "Barlow", sans-serif`;
    ctx.fillStyle = snap.gear === 0 ? '#8D939E' : snap.sparkCut ? p.redlineColor : p.accentColor;
    ctx.fillText(gearText, cx - boxW * 0.24, boxY + boxH * 0.52);

    ctx.beginPath();
    ctx.moveTo(cx - boxW * 0.03, boxY + 8);
    ctx.lineTo(cx - boxW * 0.03, boxY + boxH - 8);
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.stroke();

    // Speed & Exact RPM
    ctx.textAlign = 'right';
    ctx.font = `700 ${Math.round(radius * 0.145)}px "Barlow", sans-serif`;
    ctx.fillStyle = '#F4F4F0';
    ctx.fillText(`${Math.round(snap.speedKmh)}`, boxX + boxW - 10, boxY + boxH * 0.38);

    ctx.font = `500 ${Math.round(radius * 0.068)}px "Inter", sans-serif`;
    ctx.fillStyle = '#8D939E';
    ctx.fillText('km/h', boxX + boxW - 10, boxY + boxH * 0.63);

    ctx.font = `600 ${Math.round(radius * 0.072)}px "Inter", sans-serif`;
    ctx.fillStyle = this.displayRpm >= p.redlineRpm - 180 ? p.redlineColor : '#B8BEC9';
    ctx.fillText(`${Math.round(this.displayRpm)} rpm`, boxX + boxW - 10, boxY + boxH * 0.85);
    ctx.textAlign = 'center';

    // Needle
    const needleAngle = rpmToAngle(this.displayRpm);
    const isNearRed = this.displayRpm >= p.redlineRpm - 150;
    const needleColor = isNearRed ? p.redlineColor : p.layout === 'v12' ? '#DC143C' : p.accentColor;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(needleAngle);

    ctx.beginPath();
    ctx.moveTo(-radius * 0.14, -2.5);
    ctx.lineTo(radius * 0.82, -1.0);
    ctx.lineTo(radius * 0.82, 1.0);
    ctx.lineTo(-radius * 0.14, 2.5);
    ctx.closePath();
    ctx.fillStyle = needleColor;
    ctx.shadowColor = isNearRed ? 'rgba(225,38,28,0.65)' : 'rgba(245,196,0,0.45)';
    ctx.shadowBlur = 12;
    ctx.fill();
    ctx.restore();

    // Center cap
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.095, 0, Math.PI * 2);
    ctx.fillStyle = '#252932';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.038, 0, Math.PI * 2);
    ctx.fillStyle = '#0B0C0F';
    ctx.fill();
  }
}
