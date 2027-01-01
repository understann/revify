import './styles/main.css';
import {
  AcousticSpace,
  ENGINE_LIST,
  EXHAUST_PIPE_LIST,
  EngineId,
  EngineProfile,
  ExhaustPipeId,
  TransmissionMode,
  formatOrderLabel,
} from './sim/specs';
import { EngineDrivetrain } from './sim/drivetrain';
import { MultiEngineAudio, SoundModel } from './audio/engineAudio';
import { EngineTachometer } from './visuals/tachometer';
import { MultiEngineVisualizer } from './visuals/engineCutaway';
import { CockpitControls } from './ui/controls';
import { DynoBasis, DynoChart, DynoInspection } from './visuals/dynoChart';

/**
 * Wires a segmented toggle. Re-selecting the active option is a no-op, and `onChange`
 * may return false to refuse the change (the selection then stays where it was).
 */
function wireSegmentedControl<T extends string>(
  containerId: string,
  onChange: (value: T) => boolean | void
): void {
  const container = document.getElementById(containerId);
  if (!container) return;

  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('.seg-btn'));
  const sync = (active: HTMLButtonElement) => {
    for (const b of buttons) {
      b.classList.toggle('is-active', b === active);
      b.setAttribute('aria-pressed', String(b === active));
    }
  };
  const initial = buttons.find((b) => b.classList.contains('is-active'));
  if (initial) sync(initial);
  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const value = btn.dataset.value as T | undefined;
      if (!value || btn.classList.contains('is-active')) return;
      if (onChange(value) === false) return;
      sync(btn);
    });
  }
}

const fmtRpm = (rpm: number) => `${(Math.round(rpm / 10) * 10).toLocaleString()} RPM`;
const fmtExactRpm = (rpm: number) => `${Math.round(rpm).toLocaleString()} RPM`;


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

  const dynoPanel = document.getElementById('dyno-panel');
  const dynoCharts = document.getElementById('dyno-charts');
  const dynoTorqueCanvas = document.getElementById('dyno-torque-canvas') as HTMLCanvasElement | null;
  const dynoPowerCanvas = document.getElementById('dyno-power-canvas') as HTMLCanvasElement | null;
  if (!dynoPanel || !dynoCharts || !dynoTorqueCanvas || !dynoPowerCanvas) {
    throw new Error('Missing dyno DOM elements');
  }
  const dyno = new DynoChart(dynoTorqueCanvas, dynoPowerCanvas, dynoCharts);
  const byId = (id: string) => document.getElementById(id);
  const dynoTitle = byId('dyno-title');
  const dynoStatus = byId('dyno-status');
  const dynoAnnouncer = byId('dyno-announcer');
  const dynoProgressFill = byId('dyno-progress-fill');
  const dynoPullBtn = byId('dyno-pull-btn') as HTMLButtonElement | null;
  const dynoPullLabel = byId('dyno-pull-label');
  const dynoClearBtn = byId('dyno-clear-btn') as HTMLButtonElement | null;
  const dynoIgnitionBtn = byId('dyno-ignition-btn') as HTMLButtonElement | null;
  const dynoIgnitionLabel = byId('dyno-ignition-label');
  const dynoTorqueTitle = byId('dyno-torque-title');
  const dynoPowerTitle = byId('dyno-power-title');
  const dynoPeakPowerLabel = byId('dyno-peak-power-label');
  const dynoPeakPower = byId('dyno-peak-power');
  const dynoPeakPowerRpm = byId('dyno-peak-power-rpm');
  const dynoPeakTorqueLabel = byId('dyno-peak-torque-label');
  const dynoPeakTorque = byId('dyno-peak-torque');
  const dynoPeakTorqueRpm = byId('dyno-peak-torque-rpm');
  const dynoLive = byId('dyno-live');
  const dynoLiveSub = byId('dyno-live-sub');
  const dynoGear = byId('dyno-gear');
  const dynoGearSub = byId('dyno-gear-sub');
  const dynoLegendCurrent = byId('dyno-legend-current');
  const dynoLegendPrevious = byId('dyno-legend-previous');
  const dynoInspect = byId('dyno-inspect');
  const transmissionButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#transmission-toggle .seg-btn')
  );
  const dynoInspectHint = dynoInspect?.innerHTML ?? '';
  let dynoMode = false;

  const announceDyno = (message: string) => {
    if (dynoAnnouncer) dynoAnnouncer.textContent = message;
  };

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

  const ignitionBtn = document.getElementById('ignition-btn') as HTMLButtonElement | null;
  const ignitionLabel = document.getElementById('ignition-label');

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
    if (dynoTitle) dynoTitle.textContent = `Dyno Sheet · ${profile.make} ${profile.model}`;
    dyno.setEngine(profile, drivetrain.getDynoStartRpm());
    updateDynoLabels();

    const [o1, o2, o3] = profile.harmonicOrders;
    if (spectrumTitle) {
      spectrumTitle.textContent = `Exhaust Harmonic Spectrum (${formatOrderLabel(o1)} · ${formatOrderLabel(o2)} · ${formatOrderLabel(o3)} Order)`;
    }
  };

  function updateDynoLabels(): void {
    const basisLabel = dyno.getBasis() === 'wheel' ? 'simulated wheel' : 'simulated crank';
    const unit = drivetrain.profile.powerUnit;
    if (dynoTorqueTitle) dynoTorqueTitle.textContent = `Torque (Nm) · ${basisLabel}`;
    if (dynoPowerTitle) dynoPowerTitle.textContent = `Power (${unit}) · ${basisLabel}`;
    const short = dyno.getBasis();
    if (dynoPeakPowerLabel) dynoPeakPowerLabel.textContent = `Peak Power · ${short}`;
    if (dynoPeakTorqueLabel) dynoPeakTorqueLabel.textContent = `Peak Torque · ${short}`;

    const { current, previous } = dyno.getPeaks();
    const delta = (a: number, b: number | undefined, u: string) => {
      if (b === undefined) return '';
      const d = Math.round(a - b);
      return ` · ${d >= 0 ? '+' : '−'}${Math.abs(d)} ${u} vs prev`;
    };
    if (dynoPeakPower) dynoPeakPower.textContent = current ? `${Math.round(current.power)} ${unit}` : '—';
    if (dynoPeakPowerRpm) {
      dynoPeakPowerRpm.textContent = current
        ? `@ ${fmtExactRpm(current.powerRpm)}${delta(current.power, previous?.power, unit)}`
        : 'No runs yet';
    }
    if (dynoPeakTorque) dynoPeakTorque.textContent = current ? `${Math.round(current.torqueNm)} Nm` : '—';
    if (dynoPeakTorqueRpm) {
      dynoPeakTorqueRpm.textContent = current
        ? `@ ${fmtExactRpm(current.torqueRpm)}${delta(current.torqueNm, previous?.torqueNm, 'Nm')}`
        : 'No runs yet';
    }
  }

  dyno.setInspectListener((info: DynoInspection | null) => {
    if (!dynoInspect) return;
    if (!info || (!info.current && !info.previous)) {
      dynoInspect.innerHTML = info
        ? `<span class="dyno-inspect-rpm">${fmtRpm(info.rpm)}</span><span class="dyno-inspect-hint">No data at this RPM</span>`
        : dynoInspectHint;
      return;
    }
    const unit = drivetrain.profile.powerUnit;
    const row = (cls: string, name: string, v: { torqueNm: number; power: number }) =>
      `<span class="dyno-inspect-row ${cls}"><i aria-hidden="true"></i>${name}: ${Math.round(v.torqueNm)} Nm · ${Math.round(v.power)} ${unit}</span>`;
    dynoInspect.innerHTML =
      `<span class="dyno-inspect-rpm">${fmtRpm(info.rpm)}${info.pinned ? ' · pinned' : ''}</span>` +
      (info.current ? row('current', 'This run', info.current) : '') +
      (info.previous ? row('previous', 'Previous', info.previous) : '');
  });

  const setDynoMode = (on: boolean) => {
    if (on === dynoMode) return;
    dynoMode = on;
    drivetrain.setDynoMode(on);
    if (!on) {
      dyno.discardRun();
      for (const b of transmissionButtons) {
        b.disabled = false;
        b.title = '';
      }
    }
    dynoPanel.classList.toggle('is-hidden', !on);
    cockpitView.classList.toggle('is-dyno', on);
    announceDyno(on ? 'Dyno mode. Car strapped to the rollers.' : 'Drive mode.');
    if (on) {
      requestAnimationFrame(() => {
        dyno.resize();
        tach.resize();
        visualizer.resize();
      });
    }
  };

  const startDynoPull = () => {
    if (activeView !== 'cockpit' || !dynoMode) return;
    ensureAudioReady();
    if (drivetrain.isDynoRunActive()) {
      drivetrain.abortDynoPull();
    } else if (drivetrain.lifecycle !== 'running') {
      announceDyno('Start the engine before running a pull.');
    } else if (drivetrain.startDynoPull()) {
      const spec = drivetrain.profile.transmissions[drivetrain.transmission];
      const gear = drivetrain.getDynoGear();
      dyno.beginRun({ transmissionLabel: spec.label, gear, gearRatio: spec.gears[gear - 1] });
      announceDyno(`Pull started in gear ${gear}.`);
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
    if (profile.defaultPipe) {
      activePipe = profile.defaultPipe;
      if (pipeSelect) pipeSelect.value = activePipe;
    }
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
    ignitionBtn?.classList.remove('is-running');
    if (ignitionLabel) ignitionLabel.textContent = 'Start Engine';
  };

  setSidebarActive = renderGarageAndSidebar(enterCockpit);
  backBtn?.addEventListener('click', returnToGarage);
  navHome?.addEventListener('click', returnToGarage);

  const toggleIgnition = () => {
    if (activeView !== 'cockpit') return;
    ensureAudioReady();
    drivetrain.toggleIgnition();
  };

  ignitionBtn?.addEventListener('click', toggleIgnition);
  dynoIgnitionBtn?.addEventListener('click', toggleIgnition);

  volumeSlider?.addEventListener('input', () => {
    audio.setVolume(parseFloat(volumeSlider.value));
  });

  const clutchGroup = document.getElementById('clutch-group');
  // Mouse clicks must not leave a button focused: a focused button swallows Space (clutch) and
  // Enter. Cancelling mousedown skips the focus step but still fires the click; Tab focus still works.
  document.addEventListener('mousedown', (e) => {
    if (e.target instanceof Element && e.target.closest('button')) e.preventDefault();
  });
  wireSegmentedControl<TransmissionMode>('transmission-toggle', (mode) => {
    if (!drivetrain.setTransmission(mode)) return false; // gearbox locked during a dyno run
    const isManual = mode === 'manual';
    pedalClutch?.classList.toggle('is-hidden', !isManual);
    clutchGroup?.classList.toggle('is-hidden', !isManual);
  });

  wireSegmentedControl<'auto' | 'pedal'>('clutch-toggle', (mode) => {
    drivetrain.setAutoClutch(mode === 'auto');
  });
  const toggleAutoClutch = () => {
    if (activeView !== 'cockpit' || drivetrain.transmission !== 'manual') return;
    document.querySelector<HTMLButtonElement>('#clutch-toggle .seg-btn:not(.is-active)')?.click();
  };

  wireSegmentedControl<'drive' | 'dyno'>('mode-toggle', (mode) => setDynoMode(mode === 'dyno'));
  dynoPullBtn?.addEventListener('click', startDynoPull);
  dynoClearBtn?.addEventListener('click', () => {
    if (drivetrain.isDynoRunActive()) return;
    dyno.clear();
    updateDynoLabels();
    announceDyno('Dyno runs cleared.');
  });
  wireSegmentedControl<DynoBasis>('dyno-basis-toggle', (basis) => {
    dyno.setBasis(basis);
    updateDynoLabels();
  });

  wireSegmentedControl<SoundModel>('sound-toggle', (model) => {
    audio.setSoundModel(model);
  });

  wireSegmentedControl<AcousticSpace>('space-toggle', (space) => {
    audio.setAcousticSpace(space);
  });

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
    onDynoPull: startDynoPull,
    onToggleAutoClutch: toggleAutoClutch,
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

      if (snap.dyno.samples.length) dyno.addSamples(snap.dyno.samples);
      if (snap.dyno.outcome === 'complete' && dyno.isRecording()) {
        dyno.commitRun();
        updateDynoLabels();
        const peaks = dyno.getPeaks().current;
        if (peaks) {
          announceDyno(
            `Pull complete. ${Math.round(peaks.power)} ${snap.profile.powerUnit} at ${fmtExactRpm(peaks.powerRpm)}, ` +
              `${Math.round(peaks.torqueNm)} newton metres at ${fmtExactRpm(peaks.torqueRpm)}.`
          );
        }
      } else if (snap.dyno.outcome === 'aborted' && dyno.isRecording()) {
        dyno.discardRun();
        announceDyno('Pull aborted. Partial trace discarded.');
      }
      if (dynoMode) dyno.render(snap.dyno.phase === 'pull' ? snap.rpm : null);

      if (barThrottle) barThrottle.style.width = `${Math.round(snap.effectiveThrottle * 100)}%`;
      if (barBrake) barBrake.style.width = `${Math.round(snap.brake * 100)}%`;
      if (barClutch) barClutch.style.width = `${Math.round(snap.clutch * 100)}%`;

      uiTickAccum += dt;
      if (uiTickAccum >= 0.066) {
        uiTickAccum = 0;
        const p = snap.profile;

        const isOn = snap.lifecycle !== 'off';
        ignitionBtn?.classList.toggle('is-running', isOn);
        if (ignitionLabel) {
          ignitionLabel.textContent =
            snap.lifecycle === 'cranking'
              ? 'Cranking...'
              : isOn
              ? 'Stop Engine'
              : 'Start Engine';
        }

        if (statusText) {
          if (snap.notice && !dynoMode) {
            statusText.textContent = snap.notice;
          } else if (snap.lifecycle === 'off' && snap.stalled) {
            statusText.textContent = 'Stalled · Clutch in (Space) or Neutral (N), then R';
          } else if (snap.lifecycle === 'off') {
            statusText.textContent = 'Ignition Off · Press R or Start Engine';
          } else if (snap.lifecycle === 'cranking') {
            statusText.textContent = `Starter Cranking · ${p.displacementLabel}`;
          } else if (snap.limiterCut > 0 && !snap.shiftCut) {
            const stationary = snap.limitRpm < p.limiterCutRpm;
            const kind = p.limiter.type === 'fuel-progressive' ? 'Fuel Cut' : 'Hard Ignition Cut';
            statusText.textContent = stationary
              ? `Stationary Limiter · ${snap.limitRpm.toLocaleString()} RPM ${kind}`
              : `${snap.limitRpm.toLocaleString()} RPM ${kind}`;
          } else if (dynoMode) {
            statusText.textContent = `On Dyno · ${snap.gear === 0 ? 'Neutral' : `Gear ${snap.gear} locked`}`;
          } else {
            const modeLabel =
              p.transmissions[snap.transmission].shortLabel +
              (snap.transmission === 'manual' ? (snap.autoClutch ? ' · Auto-clutch' : ' · Pedal clutch') : '');
            statusText.textContent = `Running · ${modeLabel} · ${snap.gear === 0 ? 'Neutral' : `Gear ${snap.gear}`}`;
          }
        }

        if (dynoMode) {
          const d = snap.dyno;
          const ph = d.phase;
          const running = snap.lifecycle === 'running';
          const runActive = ph === 'settle' || ph === 'pull' || ph === 'coast';
          const sweep = `${d.startRpm.toLocaleString()} → ${d.endRpm.toLocaleString()} RPM`;
          if (dynoStatus) {
            dynoStatus.textContent =
              snap.lifecycle === 'cranking'
                ? 'Cranking…'
                : !running
                ? 'Engine off · press Start Engine (R) first'
                : ph === 'settle'
                ? `Strapped in · holding ${d.startRpm.toLocaleString()} RPM · D aborts`
                : ph === 'pull'
                ? `Wide-open throttle · ${Math.round(snap.rpm).toLocaleString()} / ${d.endRpm.toLocaleString()} RPM · D aborts`
                : ph === 'coast'
                ? d.lastOutcome === 'aborted'
                  ? 'Pull aborted · coasting down…'
                  : 'Pull complete · coasting down…'
                : `Ready · D starts a ${sweep} sweep in gear ${d.plannedGear}`;
          }
          if (dynoProgressFill) {
            const prog =
              ph === 'pull'
                ? (snap.rpm - d.startRpm) / (d.endRpm - d.startRpm)
                : (ph === 'coast' || ph === 'ready') && d.lastOutcome === 'complete'
                ? 1
                : 0;
            dynoProgressFill.style.width = `${Math.round(Math.max(0, Math.min(1, prog)) * 100)}%`;
          }
          if (dynoPullBtn) {
            dynoPullBtn.disabled = !running || ph === 'coast';
            dynoPullBtn.classList.toggle('is-running', ph === 'settle' || ph === 'pull');
          }
          if (dynoPullLabel) {
            dynoPullLabel.textContent =
              ph === 'settle' || ph === 'pull' ? 'Abort Pull' : ph === 'coast' ? 'Coasting…' : 'Start Pull';
          }
          dynoIgnitionBtn?.classList.toggle('is-running', isOn);
          if (dynoIgnitionLabel) {
            dynoIgnitionLabel.textContent =
              snap.lifecycle === 'cranking' ? 'Cranking…' : isOn ? 'Stop Engine' : 'Start Engine';
          }
          if (dynoClearBtn) dynoClearBtn.disabled = runActive || dyno.completedRunCount() === 0;
          for (const b of transmissionButtons) {
            b.disabled = runActive;
            b.title = runActive ? 'Gearbox is locked during a dyno pull' : '';
          }
          dynoLegendCurrent?.classList.toggle('is-hidden', !dyno.hasCurrent());
          dynoLegendPrevious?.classList.toggle('is-hidden', !dyno.hasPrevious());

          const eff = dyno.getBasis() === 'wheel' ? p.drivetrainEfficiency : 1;
          if (dynoLive) dynoLive.textContent = `${Math.round(snap.rpm).toLocaleString()} RPM`;
          if (dynoLiveSub) {
            dynoLiveSub.textContent = `${Math.round(snap.torqueNm * eff)} Nm · ${Math.round(snap.powerHp * eff)} ${p.powerUnit}`;
          }
          const gears = p.transmissions[snap.transmission].gears;
          if (d.engagedGear > 0) {
            if (dynoGear) dynoGear.textContent = `Gear ${d.engagedGear}`;
            if (dynoGearSub) {
              dynoGearSub.textContent = `${gears[d.engagedGear - 1].toFixed(3)}:1 · ${Math.round(snap.speedKmh)} km/h`;
            }
          } else {
            if (dynoGear) dynoGear.textContent = 'Neutral';
            if (dynoGearSub) {
              dynoGearSub.textContent = `Pulls in gear ${d.plannedGear} (${gears[d.plannedGear - 1].toFixed(3)}:1)`;
            }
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
