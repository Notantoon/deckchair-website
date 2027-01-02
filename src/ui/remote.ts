import { live, TEMP_MAX, TEMP_MIN } from '../config';
import { clamp } from '../math';
import type { Remote, RemoteButton } from '../scene/remote';
import type { Stage } from '../scene/stage';

const ACTIONS: Record<RemoteButton, { label: string; run(): void }> = {
  heat: { label: 'Heat on or off', run: () => (live.heat = !live.heat) },
  power: {
    label: 'Everything on or off',
    run() {
      const on = live.heat || live.screen || live.sides || live.mist > 0;
      Object.assign(live, { heat: !on, screen: !on, sides: !on, mist: on ? 0 : 1, shutter: on ? 0 : 0.5 });
    },
  },
  screen: { label: 'Screen on or off', run: () => (live.screen = !live.screen) },
  shadeUp: { label: 'Close the canopy a step', run: () => (live.shutter = clamp(live.shutter + 0.125)) },
  warmer: {
    label: 'Warmer',
    run() {
      live.temp = live.heat ? Math.min(TEMP_MAX, live.temp + 1) : live.temp;
      live.heat = true;
    },
  },
  shadeDown: { label: 'Open the canopy a step', run: () => (live.shutter = clamp(live.shutter - 0.125)) },
  cooler: {
    label: 'Cooler',
    run() {
      live.temp = live.heat ? Math.max(TEMP_MIN, live.temp - 1) : live.temp;
      live.heat = true;
    },
  },
  mist: { label: 'Mist: off, low, high', run: () => (live.mist = ((live.mist + 1) % 3) as 0 | 1 | 2) },
  sides: { label: 'Side screens up or down', run: () => (live.sides = !live.sides) },
};

/**
 * The remote is a 3D object, but its buttons are real HTML buttons laid exactly
 * over the modelled ones, so touch, keyboard and screen readers all work.
 */
export function setupRemote() {
  const box = document.querySelector<HTMLElement>('#remote-keys')!;
  const status = document.querySelector<HTMLElement>('#remote-status')!;
  let model: Remote | null = null;

  const describe = () => {
    const canopy = live.shutter === 0 ? 'open' : live.shutter === 1 ? 'closed' : `${Math.round(live.shutter * 100)}% closed`;
    status.textContent = `Canopy ${canopy}, sides ${live.sides ? 'down' : 'up'}, mist ${['off', 'low', 'high'][live.mist]}, mattress ${live.heat ? `${live.temp} °C` : 'off'}, screen ${live.screen ? 'on' : 'off'}.`;
  };
  describe();

  const keys = (Object.keys(ACTIONS) as RemoteButton[]).map((id) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', ACTIONS[id].label);
    b.title = ACTIONS[id].label;
    b.addEventListener('click', () => {
      ACTIONS[id].run();
      model?.push(id);
      model?.draw();
      describe();
    });
    box.append(b);
    return [id, b] as const;
  });
  box.toggleAttribute('data-off', true);

  return {
    connect(remote: Remote | null) {
      model = remote;
      if (!remote) box.remove();
    },
    place(stage: Stage, on: boolean) {
      if (box.hasAttribute('data-off') === on) box.toggleAttribute('data-off', !on);
      if (!on) return;
      const w = stage.renderer.domElement.clientWidth, h = stage.renderer.domElement.clientHeight;
      for (const [id, b] of keys) {
        const r = stage.remote.rect(id, stage.camera, w, h);
        b.style.transform = `translate(${r.x.toFixed(1)}px, ${r.y.toFixed(1)}px)`;
        b.style.width = `${r.w.toFixed(1)}px`;
        b.style.height = `${r.h.toFixed(1)}px`;
      }
    },
  };
}
