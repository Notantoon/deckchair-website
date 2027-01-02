import './style.css';
import { config, heatLevel, live } from './config';
import { clamp, damp, ramp } from './math';
import { Stage } from './scene/stage';
import { at, poseAt, SECTIONS, type Pose } from './story';
import { setupConfigurator } from './ui/configurator';
import { setupRemote } from './ui/remote';

declare const __MODEL_BYTES__: number;

const $ = <T extends Element = HTMLElement>(q: string) => document.querySelector<T>(q)!;
const body = document.body;
const sky = $('#sky');
const clock = $('#clock');
const canvas = $<HTMLCanvasElement>('#stage');
const loader = $('#loader');
const themeColor = $<HTMLMetaElement>('meta[name="theme-color"]');
const panel = $('#panel');
const sections = SECTIONS.map((id) => document.getElementById(id)!);
const shows = sections.map((s) => [...s.querySelectorAll<HTMLElement>('.pin')]);
const links = [...document.querySelectorAll<HTMLAnchorElement>('.nav-links a')];
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const EVERYTHING = { shutter: true, sides: true, mist: true, fridge: true, heat: true, remote: true, mount: 'screen' } as const;

// ------------------------------------------------- scroll position to timeline

let marks: { start: number; end: number }[] = [];
let specsTop = Infinity;
/** On portrait screens the chair stays pinned above the options. */
const stacked = matchMedia('(max-aspect-ratio: 95/100)');
function measure() {
  // The pins are sized in svh, so unlike innerHeight they ignore a collapsing address bar.
  const vh = shows[0][0].offsetHeight;
  marks = sections.map((s) => {
    const start = s.offsetTop;
    return { start, end: Math.max(start + 1, start + s.offsetHeight - vh) };
  });
  specsTop = $('#specs').offsetTop;
}

function timeline(y: number) {
  for (let i = marks.length - 1; i >= 0; i--) {
    const { start, end } = marks[i];
    if (y < start && i > 0) continue;
    if (y <= end || i === marks.length - 1) return 2 * i + clamp((y - start) / (end - start));
    return 2 * i + 1 + clamp((y - end) / (marks[i + 1].start - end));
  }
  return 0;
}

// ------------------------------------------------------------------- interface

/** Orbit added by hand in the configurator; springs home when you leave it. */
const orbit = { spin: 0, tilt: 0, toSpin: 0, toTilt: 0, night: false };
let configuring = false;

const remote = setupRemote();
setupConfigurator({
  onChange(part) {
    // Turn the chair so that the part you just changed is in view.
    const view = { mount: 84, shutter: 66, sides: -6, fridge: 22, mist: 14, heat: 12, remote: 34 }[part];
    if (configuring) {
      orbit.toSpin += ((view - orbit.toSpin + 540) % 360) - 180;
      orbit.toTilt = part === 'heat' || part === 'remote' ? -14 : 0;
    }
  },
  onLight(night) {
    orbit.night = night;
    body.classList.toggle('night', night);
  },
  onTurn(by) {
    orbit.toSpin += by;
  },
});

{
  let id = -1, x = 0, y = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (!configuring || id !== -1) return;
    id = e.pointerId;
    [x, y] = [e.clientX, e.clientY];
    canvas.setPointerCapture(id);
    canvas.style.cursor = 'grabbing';
    $('#drag-hint').classList.add('used');
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    orbit.toSpin += (e.clientX - x) * 0.32;
    // On touch, vertical movement belongs to the page.
    if (e.pointerType === 'mouse') orbit.toTilt = clamp(orbit.toTilt - (e.clientY - y) * 0.2, -42, 10);
    [x, y] = [e.clientX, e.clientY];
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    id = -1;
    canvas.style.cursor = '';
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
}

const menu = $<HTMLButtonElement>('.nav-menu');
const setMenu = (open: boolean) => {
  body.classList.toggle('menu-open', open);
  menu.setAttribute('aria-expanded', String(open));
};
menu.addEventListener('click', () => setMenu(!body.classList.contains('menu-open')));
links.forEach((a) => a.addEventListener('click', () => setMenu(false)));
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && body.classList.contains('menu-open')) {
    setMenu(false);
    menu.focus();
  }
});

let shownSection = -1;
function updatePage(u: number) {
  const i = Math.min(SECTIONS.length - 1, Math.floor((u + 0.5) / 2));
  if (i !== shownSection) {
    shownSection = i;
    body.dataset.ink = sections[i].dataset.ink;
    body.classList.toggle('at-top', i === 0);
    body.classList.toggle('solid', SECTIONS[i] === 'configure');
    const here = ({ fridge: 'mist', sides: 'shade' } as Record<string, string>)[SECTIONS[i]] ?? SECTIONS[i];
    links.forEach((a) => (a.hash === `#${here}` ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
  }
  // Copy is gone before the sky changes colour, and back once it has settled.
  shows.forEach((els, n) => {
    const into = n === 0 ? 1 : ramp(0.62, 0.95, u - (2 * n - 1));
    const out = 1 - ramp(0.06, 0.4, u - (2 * n + 1));
    const v = Math.min(into, out).toFixed(3);
    for (const el of els) {
      if (el.dataset.show === v) continue;
      el.dataset.show = v;
      el.style.setProperty('--show', v);
      // Unseen copy stays available to screen readers, but not to the mouse.
      el.classList.toggle('off', v === '0.000');
      el.classList.toggle('leaving', u > 2 * n + 1);
    }
  });
  configuring = u > at('configure') - 0.5;
}

const two = (n: number) => String(n).padStart(2, '0');
function showTime(hour: number) {
  const minutes = Math.round((hour * 60) / 5) * 5;
  const t = `${two(Math.floor(minutes / 60) % 24)}:${two(minutes % 60)}`;
  if (clock.textContent !== t) clock.textContent = t;
}

// ----------------------------------------------------------------------- start

measure();
updatePage(timeline(scrollY));

async function start() {
  let stage: Stage;
  try {
    stage = new Stage(canvas);
    await Promise.all([
      stage.load('./models/deckchair-web.glb', (bytes) => loader.style.setProperty('--loaded', String(clamp(bytes / __MODEL_BYTES__)))),
      document.fonts.load('600 20px "Archivo Variable"', 'Méridienne').catch(() => null),
    ]);
  } catch (error) {
    // No WebGL, or the model did not arrive: the page still works as text and a picture.
    console.warn('3D view unavailable', error);
    document.documentElement.classList.add('no-3d');
    loader.remove();
    const img = new Image();
    img.src = './poster.jpg';
    img.alt = 'The Méridienne lounger';
    img.className = 'poster';
    body.prepend(img);
    remote.connect(null);
    addEventListener('scroll', () => updatePage(timeline(scrollY)), { passive: true });
    addEventListener('resize', measure);
    return;
  }
  stage.remote.draw();
  remote.connect(stage.remote);

  const pose = {} as Pose;
  let last = performance.now();
  let first = true;
  let css = '';
  let resting = false;
  let isDocked = false;
  let isParting = false;
  let lastRequest = '';

  const frame = (t: number) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.25, (t - last) / 1000);
    last = t;
    const y = scrollY;
    const u = timeline(y);
    updatePage(u);
    const docked = stacked.matches && y >= marks[marks.length - 1].start - 1;
    if (docked !== isDocked) body.classList.toggle('docked', (isDocked = docked));
    const parting = docked && y > specsTop - innerHeight * 0.52;
    if (parting !== isParting) body.classList.toggle('parting', (isParting = parting));
    if (y > specsTop && !first) return; // the chair is fully covered

    // Nothing asked for and nothing left to settle: let the device rest.
    const request = JSON.stringify([y, orbit.toSpin, orbit.toTilt, orbit.night, config, live, stage.size, stage.version]);
    if (resting && request === lastRequest) return;
    lastRequest = request;
    // With reduced motion, each section is one still view.
    poseAt(calm.matches ? Math.floor((u + 0.5) / 2) * 2 + (u < 1 ? 0 : 0.9) : u, pose);

    const onRemote = u > at('remote') - 0.35 && u < at('remote') + 1.4;
    if (onRemote) {
      pose.shutter = live.shutter;
      pose.mist = live.mist / 2;
      pose.heat = live.heat ? heatLevel(live.temp) : 0;
      pose.screen = +live.screen;
      pose.far = +live.sides;
      pose.near = live.sides ? 0.4 : 0;
    }
    if (configuring) {
      Object.assign(pose, { shutter: 0.72, mist: 0.6, heat: 0.9, door: 0.9, screen: 1, far: 1, near: 0.3, fold: 0, tray: 1, back: 47 });
      if (orbit.night) pose.hour = 22.5;
      if (stage.narrow) {
        // The pinned view is short, so on wider tablets its height sets the distance.
        pose.dist *= Math.max(1, (2.2 * innerWidth) / innerHeight / (0.86 * pose.narrow));
      } else {
        // Centre the chair in whatever width the options panel leaves free.
        const taken = panel.offsetWidth / innerWidth;
        pose.ox = -taken / 2;
        pose.dist *= Math.max(1, 0.98 / ((innerWidth * (1 - taken)) / innerHeight));
      }
    } else {
      orbit.toSpin = Math.round(orbit.toSpin / 360) * 360;
      orbit.toTilt = 0;
    }
    if (u > 0.3) stage.entrance = 1; // the reader is already on the way
    const rate = calm.matches ? 1e3 : 7;
    orbit.spin = damp(orbit.spin, orbit.toSpin, rate, dt);
    orbit.tilt = damp(orbit.tilt, orbit.toTilt, rate, dt);

    const settled = stage.render({ pose, config: configuring ? config : { ...config, ...EVERYTHING }, spin: orbit.spin, tilt: orbit.tilt }, dt, first || calm.matches);
    resting = settled && Math.abs(orbit.spin - orbit.toSpin) + Math.abs(orbit.tilt - orbit.toTilt) < 0.01;
    if (stage.sky.css !== css) sky.style.background = css = stage.sky.css;
    showTime(stage.now.hour);
    if (resting) themeColor.content = body.classList.contains('solid') ? '#f2f2ee' : stage.sky.top;
    remote.place(stage, stage.now.held > 0.96 && onRemote);
    if (first) {
      first = false;
      if (u < 0.5 && !calm.matches) stage.enter();
      body.classList.add('ready');
      setTimeout(() => loader.remove(), 800);
    }
  };
  const resize = () => {
    measure();
    stage.resize();
  };
  new ResizeObserver(resize).observe(canvas);
  new ResizeObserver(measure).observe($('#main'));
  requestAnimationFrame(frame);
  if (import.meta.env.DEV) Object.assign(window, { stage, orbit });
}
start();
