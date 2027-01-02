import { ADDONS, CLOTHS, config, euros, FRAMES, MOUNTS, TOGGLES, total, type Cloth, type Finish, type Frame, type Mount, type Toggle } from '../config';
import { lerp, ramp } from '../math';

const calm = matchMedia('(prefers-reduced-motion: reduce)');

interface Hooks {
  onChange(part: Toggle | 'mount'): void;
  onLight(night: boolean): void;
  onTurn(by: number): void;
}

const option = (id: Toggle) => /* html */ `
  <label class="option">
    <span><b>${ADDONS[id].name}</b><small id="${id}-detail">${ADDONS[id].detail}</small></span>
    <span class="price">${euros(ADDONS[id].price)}</span>
    <input class="switch" type="checkbox" role="switch" name="${id}" aria-describedby="${id}-detail" />
  </label>`;

const mount = /* html */ `
  <fieldset class="option">
    <span id="mount-label"><b>Screen mount</b><small>Fits any VESA 100 monitor</small></span>
    <span class="price" id="mount-price"></span>
    <div class="segmented" role="radiogroup" aria-labelledby="mount-label">
      ${(Object.keys(MOUNTS) as Mount[]).map((m) => `<label><input type="radio" name="mount" value="${m}" /><span>${MOUNTS[m].name}</span></label>`).join('')}
    </div>
  </fieldset>`;

/** A row of colours, all at no extra cost. */
const finish = (name: 'frame' | 'cloth', title: string, all: Record<string, Finish>) => /* html */ `
  <fieldset class="finish">
    <legend><b>${title}</b> <span id="${name}-name"></span></legend>
    <div class="swatches">
      ${Object.entries(all).map(([id, f]) => `<label style="--c: ${f.color}"><input type="radio" name="${name}" value="${id}" aria-label="${f.name}${f.cool ? ', stays cooler in the sun' : ''}" /><span></span></label>`).join('')}
    </div>
  </fieldset>`;

export function setupConfigurator(hooks: Hooks) {
  const form = document.querySelector<HTMLFormElement>('#panel')!;
  const sum = document.querySelector<HTMLOutputElement>('#total')!;
  const ticker = document.querySelector<HTMLElement>('#sum')!;
  const add = document.querySelector<HTMLButtonElement>('#add')!;
  const note = document.querySelector<HTMLElement>('#note')!;
  const idle = note.textContent!;

  form.querySelector('#options')!.innerHTML = [option('shutter'), option('sides'), option('mist'), option('fridge'), mount, option('heat'), option('remote')].join('');
  form.querySelector('#finishes')!.innerHTML = finish('frame', 'Frame', FRAMES) + finish('cloth', 'Cushions', CLOTHS);
  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  for (const id of TOGGLES) input(id).checked = config[id];
  (form.elements.namedItem('mount') as RadioNodeList).value = config.mount;

  const label = () => {
    for (const [name, f] of [['frame', FRAMES[config.frame]], ['cloth', CLOTHS[config.cloth]]] as const)
      form.querySelector(`#${name}-name`)!.textContent = f.name;
  };
  (form.elements.namedItem('frame') as RadioNodeList).value = config.frame;
  (form.elements.namedItem('cloth') as RadioNodeList).value = config.cloth;
  label();

  // The price counts to its new value; screen readers get the final one at once.
  let shown = total(config);
  let counting = 0;
  const count = (to: number) => {
    cancelAnimationFrame(counting);
    const from = shown, begin = performance.now();
    const tick = (t: number) => {
      const k = calm.matches ? 1 : ramp(0, 420, t - begin);
      shown = Math.round(lerp(from, to, k));
      ticker.textContent = euros(shown);
      if (k < 1) counting = requestAnimationFrame(tick);
    };
    tick(begin);
    if (from !== to || calm.matches) counting = requestAnimationFrame(tick);
  };
  const show = () => {
    sum.value = euros(total(config));
    count(total(config));
    form.querySelector('#mount-price')!.textContent = config.mount === 'none' ? '' : euros(MOUNTS[config.mount].price);
  };
  show();

  form.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    add.textContent = 'Add to cart';
    note.textContent = idle;
    if (el.name === 'frame' || el.name === 'cloth') {
      if (el.name === 'frame') config.frame = el.value as Frame;
      else config.cloth = el.value as Cloth;
      label();
      return;
    }
    if (el.name === 'mount') config.mount = el.value as Mount;
    else config[el.name as Toggle] = el.checked;
    show();
    hooks.onChange(el.name as Toggle | 'mount');
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const extras = [...TOGGLES.filter((k) => config[k]).map((k) => ADDONS[k].name.toLowerCase()), ...(config.mount === 'none' ? [] : [MOUNTS[config.mount].name])];
    add.textContent = 'Added to cart';
    note.textContent = `One Méridienne in ${FRAMES[config.frame].name.toLowerCase()} and ${CLOTHS[config.cloth].name.toLowerCase()} ${extras.length ? `with ${new Intl.ListFormat('en-GB').format(extras)}` : 'with no add-ons'}, ${euros(total(config))}. It is a demo, so that is as far as it goes.`;
  });

  document.querySelectorAll<HTMLInputElement>('input[name="light"]').forEach((el) => el.addEventListener('change', () => hooks.onLight(el.value === 'night')));
  document.querySelectorAll<HTMLButtonElement>('[data-turn]').forEach((el) => el.addEventListener('click', () => hooks.onTurn(Number(el.dataset.turn))));
}
