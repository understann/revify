import './styles/main.css';
import {
  AcousticSpace,
  ENGINE_LIST,
  EXHAUST_PIPES,
  EXHAUST_PIPE_LIST,
  EngineId,
  EngineProfile,
  ExhaustPipeId,
  TransmissionMode,
} from './sim/specs';
import { EngineDrivetrain } from './sim/drivetrain';
import { MultiEngineAudio } from './audio/engineAudio';
import { EngineTachometer } from './visuals/tachometer';
import { MultiEngineVisualizer } from './visuals/engineCutaway';
import { CockpitControls } from './ui/controls';

function wireSegmentedControl<T extends string>(
  containerId: string,
  onChange: (value: T) => void
): void {
  const container = document.getElementById(containerId);
  if (!container) return;

  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('.seg-btn'));
  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const value = btn.dataset.value as T | undefined;
      if (!value) return;
      for (const b of buttons) b.classList.toggle('is-active', b === btn);
      onChange(value);
    });
  }
}

function formatOrderLabel(n: number): string {
  return n === 3 ? '3rd' : `${n}th`;
}

function renderGarageAndSidebar(
  onSelectEngine: (id: EngineId) => void
): (activeId: EngineId | null) => void {
  const grid = document.getElementById('garage-grid');
  const sidebarList = document.getElementById('sidebar-library');

  if (grid) {
    grid.innerHTML = '';
    for (const eng of ENGINE_LIST) {
      const card = document.createElement('article');
      card.className = 'engine-card';
      card.dataset.engineId = eng.id;
      card.innerHTML = `
        <div class="engine-artwork" style="background: linear-gradient(135deg, ${eng.accentColor} 0%, ${eng.redlineColor} 100%);">
          <span class="artwork-code">${eng.make} · ${eng.redlineRpm.toLocaleString()} RPM</span>
          <span class="artwork-layout">${eng.displacementLabel}</span>
          <button type="button" class="card-play-fab" aria-label="Open ${eng.model} cockpit">▶</button>
        </div>
        <div class="engine-card-head">
          <span class="engine-card-make">${eng.aspirationLabel}</span>
          <h2 class="engine-card-model">${eng.model}</h2>
        </div>
        <p class="engine-card-desc">${eng.garageSummary}</p>
        <div class="engine-specs-grid">
          <div class="spec-row">
            <span class="spec-label">Peak Output</span>
            <span class="spec-val">${eng.peakOutputLabel}</span>
          </div>
          <div class="spec-row">
            <span class="spec-label">Peak Torque</span>
            <span class="spec-val">${eng.peakTorqueLabel}</span>
          </div>
          <div class="spec-row">
            <span class="spec-label">Firing Order</span>
            <span class="spec-val">${eng.firingOrderLabel}</span>
          </div>
          <div class="spec-row">
            <span class="spec-label">Gearbox</span>
            <span class="spec-val">${eng.transmissions.dct.label}</span>
          </div>
        </div>
      `;
      card.addEventListener('click', () => onSelectEngine(eng.id));
      grid.appendChild(card);
    }
  }

  const sidebarButtons = new Map<EngineId, HTMLButtonElement>();
  if (sidebarList) {
    sidebarList.innerHTML = '';
    for (const eng of ENGINE_LIST) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'library-item';
      btn.dataset.engineId = eng.id;
      btn.innerHTML = `
        <span class="library-thumb" style="background: linear-gradient(135deg, ${eng.accentColor}, ${eng.redlineColor});">${eng.tachBadge.slice(0, 4)}</span>
        <span class="library-item-meta">
          <span class="library-item-title">${eng.model}</span>
          <span class="library-item-sub">${eng.displacementLabel} · ${eng.redlineRpm.toLocaleString()} RPM</span>
        </span>
      `;
      btn.addEventListener('click', () => onSelectEngine(eng.id));
      sidebarList.appendChild(btn);
      sidebarButtons.set(eng.id, btn);
    }
  }

  return (activeId: EngineId | null) => {
    for (const [id, btn] of sidebarButtons.entries()) {
      btn.classList.toggle('is-active', id === activeId);
    }
  };
}

function bootstrap(): void {
  const garageView = document.getElementById('garage-view');
  const cockpitView = document.getElementById('cockpit-view');
  const backBtn = document.getElementById('back-to-garage');
  const navHome = document.getElementById('nav-home');
  const pipeSelect = document.getElementById('pipe-select') as HTMLSelectElement | null;

  const tachCanvas = document.getElementById('tach-canvas') as HTMLCanvasElement | null;
  const engineCanvas = document.getElementById('engine-canvas') as HTMLCanvasElement | null;
  const spectrumCanvas = document.getElementById('spectrum-canvas') as HTMLCanvasElement | null;
  if (!tachCanvas || !engineCanvas || !spectrumCanvas || !garageView || !cockpitView) {
    throw new Error('Missing required DOM elements');
  }

  const drivetrain = new EngineDrivetrain();
  const audio = new MultiEngineAudio();
  const tach = new EngineTachometer(tachCanvas);
  const visualizer = new MultiEngineVisualizer(engineCanvas, spectrumCanvas);

  let activeView: 'garage' | 'cockpit' = 'garage';
  let activePipe: ExhaustPipeId = 'akrapovic-ti';

  // DOM references
  const brandTitle = document.getElementById('brand-title');
  const brandSub = document.getElementById('brand-sub');
  const gearboxDctBtn = document.getElementById('gearbox-dct-btn');
  const gearboxManualBtn = document.getElementById('gearbox-manual-btn');
  const cutawayTitle = document.getElementById('cutaway-title');
  const spectrumTitle = document.getElementById('spectrum-title');
  const telemIntakeLabel = document.getElementById('telem-intake-label');

  // Bottom Spotify Player Bar refs
  const playerCover = document.getElementById('player-cover');
  const playerTitle = document.getElementById('player-title');
  const playerSub = document.getElementById('player-sub');
  const playerDownshift = document.getElementById('player-downshift');
  const playerUpshift = document.getElementById('player-upshift');
  const ignitionBtn = document.getElementById('ignition-btn') as HTMLButtonElement | null;
  const ignitionIcon = document.getElementById('ignition-icon');
  const scrubberRpm = document.getElementById('scrubber-rpm');
  const scrubberMax = document.getElementById('scrubber-max');
  const scrubberFill = document.getElementById('scrubber-fill');

  const statusText = document.getElementById('engine-status-text');
  const telemPower = document.getElementById('telem-power');
  const telemTorque = document.getElementById('telem-torque');
  const telemFlap = document.getElementById('telem-flap');
  const telemFreq = document.getElementById('telem-freq');
  const spectrumOrders = document.getElementById('spectrum-orders');
  const barThrottle = document.getElementById('bar-throttle') as HTMLElement | null;
  const barBrake = document.getElementById('bar-brake') as HTMLElement | null;
  const barClutch = document.getElementById('bar-clutch') as HTMLElement | null;
  const pedalClutch = document.getElementById('pedal-clutch') as HTMLElement | null;
  const keybarClutch = document.getElementById('keybar-clutch') as HTMLElement | null;
  const volumeSlider = document.getElementById('volume-slider') as HTMLInputElement | null;

  if (pipeSelect) {
    pipeSelect.innerHTML = '';
    for (const pipe of EXHAUST_PIPE_LIST) {
      const opt = document.createElement('option');
      opt.value = pipe.id;
      opt.textContent = pipe.name;
      if (pipe.id === activePipe) opt.selected = true;
      pipeSelect.appendChild(opt);
    }
    pipeSelect.addEventListener('change', () => {
      activePipe = pipeSelect.value as ExhaustPipeId;
      audio.setExhaustPipe(activePipe);
      if (playerSub) playerSub.textContent = EXHAUST_PIPES[activePipe].name;
    });
  }

  const applyEngineUI = (profile: EngineProfile) => {
    document.body.dataset.engine = profile.id;
    if (brandTitle) brandTitle.textContent = profile.brandTitle;
    if (brandSub) brandSub.textContent = profile.brandSub;
    if (gearboxDctBtn) gearboxDctBtn.textContent = profile.transmissions.dct.label;
    if (gearboxManualBtn) gearboxManualBtn.textContent = profile.transmissions.manual.label;
    if (cutawayTitle) cutawayTitle.textContent = profile.cutawayTitle;
    if (telemIntakeLabel) telemIntakeLabel.textContent = profile.intakeLabel;

    if (playerCover) {
      playerCover.textContent = profile.tachBadge.slice(0, 4);
      playerCover.style.background = `linear-gradient(135deg, ${profile.accentColor}, ${profile.redlineColor})`;
    }
    if (playerTitle) playerTitle.textContent = `${profile.make} ${profile.model}`;
    if (playerSub) playerSub.textContent = EXHAUST_PIPES[activePipe].name;
    if (scrubberMax) scrubberMax.textContent = profile.redlineRpm.toLocaleString();

    const [o1, o2, o3] = profile.harmonicOrders;
    if (spectrumTitle) {
      spectrumTitle.textContent = `Exhaust Harmonic Spectrum (${formatOrderLabel(o1)} · ${formatOrderLabel(o2)} · ${formatOrderLabel(o3)} Order)`;
    }
  };

  const ensureAudioReady = () => {
    void audio.ensureStarted().catch((err) => {
      console.error('Failed to start Web Audio:', err);
    });
  };

  let setSidebarActive: (id: EngineId | null) => void = () => {};

  const enterCockpit = (engineId: EngineId) => {
    ensureAudioReady();
    drivetrain.stopEngine();
    const profile = drivetrain.setEngine(engineId);
    audio.setEngine(profile);
    audio.setExhaustPipe(activePipe);
    applyEngineUI(profile);
    setSidebarActive(engineId);
    navHome?.classList.remove('is-active');

    activeView = 'cockpit';
    garageView.classList.add('is-hidden');
    cockpitView.classList.remove('is-hidden');

    requestAnimationFrame(() => {
      tach.resize();
      visualizer.resize();
    });
  };

  const returnToGarage = () => {
    drivetrain.stopEngine();
    audio.stopImmediately();
    activeView = 'garage';
    cockpitView.classList.add('is-hidden');
    garageView.classList.remove('is-hidden');
    setSidebarActive(null);
    navHome?.classList.add('is-active');
    if (scrubberFill) scrubberFill.style.width = '0%';
    if (scrubberRpm) scrubberRpm.textContent = '0';
    ignitionBtn?.classList.remove('is-running');
    if (ignitionIcon) ignitionIcon.textContent = '▶';
  };

  setSidebarActive = renderGarageAndSidebar(enterCockpit);
  backBtn?.addEventListener('click', returnToGarage);
  navHome?.addEventListener('click', returnToGarage);

  const toggleIgnition = () => {
    if (activeView === 'garage') {
      // Pressing Play from the Garage opens the default Porsche GT3 cockpit and starts it!
      enterCockpit(drivetrain.profile.id);
      drivetrain.toggleIgnition();
      return;
    }
    ensureAudioReady();
    drivetrain.toggleIgnition();
  };

  ignitionBtn?.addEventListener('click', toggleIgnition);
  playerUpshift?.addEventListener('click', () => {
    if (activeView === 'cockpit') drivetrain.shiftUp();
  });
  playerDownshift?.addEventListener('click', () => {
    if (activeView === 'cockpit') drivetrain.shiftDown();
  });

  volumeSlider?.addEventListener('input', () => {
    audio.setVolume(parseFloat(volumeSlider.value));
  });

  wireSegmentedControl<TransmissionMode>('transmission-toggle', (mode) => {
    drivetrain.setTransmission(mode);
    const isManual = mode === 'manual';
    pedalClutch?.classList.toggle('is-hidden', !isManual);
    keybarClutch?.classList.toggle('is-dim', !isManual);
  });

  wireSegmentedControl<AcousticSpace>('space-toggle', (space) => {
    audio.setAcousticSpace(space);
  });

  keybarClutch?.classList.add('is-dim');

  const controls = new CockpitControls({
    onShiftUp: () => {
      if (activeView === 'cockpit') drivetrain.shiftUp();
    },
    onShiftDown: () => {
      if (activeView === 'cockpit') drivetrain.shiftDown();
    },
    onNeutral: () => {
      if (activeView === 'cockpit') drivetrain.setNeutral();
    },
    onToggleIgnition: toggleIgnition,
    onFirstInteraction: () => {
      if (activeView === 'cockpit') ensureAudioReady();
    },
  });

  const handleResize = () => {
    if (activeView === 'cockpit') {
      tach.resize();
      visualizer.resize();
    }
  };
  window.addEventListener('resize', handleResize);

  const freqBuffer = new Uint8Array(1024);
  let lastTime = performance.now();
  let uiTickAccum = 0;

  function frame(now: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    if (activeView === 'cockpit') {
      const driverInput = controls.sample(dt);
      const snap = drivetrain.step(dt, driverInput);

      audio.update(snap);

      tach.render(snap, now);
      visualizer.renderEngine(snap, dt, activePipe);

      const hasAudio = audio.getFrequencyData(freqBuffer);
      visualizer.renderSpectrum(freqBuffer, audio.getSampleRate(), snap.rpm, snap.profile, hasAudio);

      if (barThrottle) barThrottle.style.width = `${Math.round(snap.effectiveThrottle * 100)}%`;
      if (barBrake) barBrake.style.width = `${Math.round(snap.brake * 100)}%`;
      if (barClutch) barClutch.style.width = `${Math.round(snap.clutch * 100)}%`;

      // Live Spotify-style RPM Scrubber Bar
      const rpmPct = Math.min(100, (snap.rpm / snap.profile.redlineRpm) * 100);
      if (scrubberFill) {
        scrubberFill.style.width = `${rpmPct.toFixed(1)}%`;
        scrubberFill.classList.toggle('is-redline', snap.rpm >= snap.profile.warnRpm);
      }

      uiTickAccum += dt;
      if (uiTickAccum >= 0.066) {
        uiTickAccum = 0;
        const p = snap.profile;

        const isOn = snap.lifecycle !== 'off';
        ignitionBtn?.classList.toggle('is-running', isOn);
        if (ignitionIcon) {
          ignitionIcon.textContent = isOn ? '■' : '▶';
        }
        if (scrubberRpm) {
          scrubberRpm.textContent = Math.round(snap.rpm).toLocaleString();
        }

        if (statusText) {
          if (snap.lifecycle === 'off') {
            statusText.textContent = 'Ignition Off · Press R or Play';
          } else if (snap.lifecycle === 'cranking') {
            statusText.textContent = `Starter Cranking · ${p.displacementLabel}`;
          } else if (snap.sparkCut) {
            statusText.textContent = `${p.redlineRpm.toLocaleString()} RPM Hard Ignition Cut`;
          } else {
            const modeLabel = p.transmissions[snap.transmission].shortLabel;
            statusText.textContent = `Running · ${modeLabel} · ${snap.gear === 0 ? 'Neutral' : `Gear ${snap.gear}`}`;
          }
        }

        if (telemPower) telemPower.textContent = `${Math.round(snap.powerHp)} ${p.powerUnit}`;
        if (telemTorque) telemTorque.textContent = `${Math.round(snap.torqueNm)} Nm`;
        if (telemFlap) telemFlap.textContent = snap.intakeStageLabel;

        const [o1, o2, o3] = p.harmonicOrders;
        const f1 = (snap.rpm / 60) * o1;
        const f2 = (snap.rpm / 60) * o2;
        const f3 = (snap.rpm / 60) * o3;

        if (telemFreq) telemFreq.textContent = `${Math.round(f1)} Hz`;
        if (spectrumOrders) {
          spectrumOrders.textContent = `${formatOrderLabel(o1)}: ${Math.round(f1)} Hz · ${formatOrderLabel(o2)}: ${Math.round(f2)} Hz · ${formatOrderLabel(o3)}: ${Math.round(f3)} Hz`;
        }
      }
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

bootstrap();
