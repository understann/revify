import { DriverInput } from '../sim/drivetrain';

export interface ControlCallbacks {
  onShiftUp: () => void;
  onShiftDown: () => void;
  onNeutral: () => void;
  onToggleIgnition: () => void;
  onDynoPull?: () => void;
  onToggleAutoClutch?: () => void;
  onFirstInteraction: () => void;
}

/**
 * Unified keyboard + pointer input controller for revving, braking,
 * clutch engagement, and paddle/manual gear shifting.
 */
export class CockpitControls {
  private keys = new Set<string>();
  private pointerThrottle = false;
  private pointerBrake = false;
  private pointerClutch = false;

  // Smooth pedal positions (0..1)
  private throttle = 0;
  private brake = 0;
  private clutch = 0;

  private callbacks: ControlCallbacks;

  private btnThrottle: HTMLElement | null;
  private btnBrake: HTMLElement | null;
  private btnClutch: HTMLElement | null;
  private btnUp: HTMLElement | null;
  private btnDown: HTMLElement | null;
  private btnNeutral: HTMLElement | null;

  constructor(callbacks: ControlCallbacks) {
    this.callbacks = callbacks;

    this.btnThrottle = document.getElementById('pedal-throttle');
    this.btnBrake = document.getElementById('pedal-brake');
    this.btnClutch = document.getElementById('pedal-clutch');
    this.btnUp = document.getElementById('paddle-up');
    this.btnDown = document.getElementById('paddle-down');
    this.btnNeutral = document.getElementById('btn-neutral');

    this.bindKeyboard();
    this.bindPointerControls();
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      // Elements that own their keys (e.g. the dyno chart RPM inspector)
      if (e.target instanceof Element && e.target.closest('[data-keys-local]')) return;

      const code = e.code;
      // Leave browser/OS shortcuts alone (Cmd+R, Ctrl+D, Alt+…); Right Ctrl on its own is downshift
      if (e.metaKey || e.altKey || (e.ctrlKey && code !== 'ControlRight')) return;
      // Enter / Space on a focused button must activate that button, not ignition / clutch
      const onInteractive =
        e.target instanceof Element && e.target.closest('button, a[href], [role="button"], summary');
      if (onInteractive && (code === 'Enter' || code === 'Space' || code === 'NumpadEnter')) return;

      const relevant =
        code === 'KeyW' ||
        code === 'ArrowUp' ||
        code === 'KeyS' ||
        code === 'ArrowDown' ||
        code === 'KeyE' ||
        code === 'ArrowRight' ||
        code === 'ShiftRight' ||
        code === 'KeyQ' ||
        code === 'ArrowLeft' ||
        code === 'ControlRight' ||
        code === 'KeyN' ||
        code === 'Space' ||
        code === 'KeyR' ||
        code === 'KeyD' ||
        code === 'KeyC' ||
        code === 'Enter';

      if (relevant) {
        e.preventDefault();
        this.callbacks.onFirstInteraction();
      }

      if (e.repeat) return;
      this.keys.add(code);

      if (code === 'KeyE' || code === 'ArrowRight' || code === 'ShiftRight') {
        this.flashButton(this.btnUp);
        this.callbacks.onShiftUp();
      } else if (code === 'KeyQ' || code === 'ArrowLeft' || code === 'ControlRight') {
        this.flashButton(this.btnDown);
        this.callbacks.onShiftDown();
      } else if (code === 'KeyN') {
        this.flashButton(this.btnNeutral);
        this.callbacks.onNeutral();
      } else if (code === 'KeyR' || code === 'Enter') {
        this.callbacks.onToggleIgnition();
      } else if (code === 'KeyD') {
        this.callbacks.onDynoPull?.();
      } else if (code === 'KeyC') {
        this.callbacks.onToggleAutoClutch?.();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.pointerThrottle = false;
      this.pointerBrake = false;
      this.pointerClutch = false;
    });
  }

  private bindPointerControls(): void {
    const bindHold = (el: HTMLElement | null, setter: (down: boolean) => void) => {
      if (!el) return;
      const down = (e: Event) => {
        e.preventDefault();
        this.callbacks.onFirstInteraction();
        setter(true);
      };
      const up = () => setter(false);
      el.addEventListener('pointerdown', down);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    };

    bindHold(this.btnThrottle, (v) => (this.pointerThrottle = v));
    bindHold(this.btnBrake, (v) => (this.pointerBrake = v));
    bindHold(this.btnClutch, (v) => (this.pointerClutch = v));

    this.btnUp?.addEventListener('click', () => {
      this.callbacks.onFirstInteraction();
      this.callbacks.onShiftUp();
    });

    this.btnDown?.addEventListener('click', () => {
      this.callbacks.onFirstInteraction();
      this.callbacks.onShiftDown();
    });

    this.btnNeutral?.addEventListener('click', () => {
      this.callbacks.onFirstInteraction();
      this.callbacks.onNeutral();
    });
  }

  private flashButton(el: HTMLElement | null): void {
    if (!el) return;
    el.classList.add('is-pressed');
    window.setTimeout(() => el.classList.remove('is-pressed'), 130);
  }

  public sample(dt: number): DriverInput {
    const wantThrottle =
      this.pointerThrottle || this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const wantBrake =
      this.pointerBrake || this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const wantClutch = this.pointerClutch || this.keys.has('Space');

    // Crisp progressive pedal ramps (fast GT3 ITB throttle response)
    const throttleTarget = wantThrottle ? 1 : 0;
    const throttleRate = wantThrottle ? 8.5 : 11.0;
    this.throttle += (throttleTarget - this.throttle) * Math.min(1, dt * throttleRate);
    if (this.throttle < 0.005 && !wantThrottle) this.throttle = 0;

    const brakeTarget = wantBrake ? 1 : 0;
    this.brake += (brakeTarget - this.brake) * Math.min(1, dt * 10.0);
    if (this.brake < 0.005 && !wantBrake) this.brake = 0;

    // Clutch goes down fast but comes back up at a steady ~0.9 s, so the bite point can be fed in
    if (wantClutch) {
      this.clutch += (1 - this.clutch) * Math.min(1, dt * 14.0);
    } else {
      this.clutch = Math.max(0, this.clutch - dt / 0.9);
    }

    this.btnThrottle?.classList.toggle('is-pressed', wantThrottle);
    this.btnBrake?.classList.toggle('is-pressed', wantBrake);
    this.btnClutch?.classList.toggle('is-pressed', wantClutch);

    return {
      throttle: this.throttle,
      brake: this.brake,
      clutch: this.clutch,
    };
  }
}
