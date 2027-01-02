import { Color, MathUtils, Vector3 } from 'three';
import { clamp, lerp } from '../math';

/** The light and backdrop at a given hour. Colours are sRGB hex. */
interface Hour {
  h: number;
  sky: [top: string, horizon: string, ground: string];
  sun: { color: string; power: number; az: number; el: number };
  fill: { sky: string; ground: string; power: number };
  env: number;
  rim: number;
  shadow: number;
  disc: { color: string; glow: string; size: number; x: number; y: number };
}

const HOURS: Hour[] = [
  { h: 8.5, sky: ['#bcd0d8', '#eef0ea', '#d3d8d3'], sun: { color: '#ffe9cf', power: 2.6, az: 62, el: 34 }, fill: { sky: '#dfeaf0', ground: '#b9b8ae', power: 1.1 }, env: 0.85, rim: 0.12, shadow: 0.26, disc: { color: '#fffdf6', glow: '#fff4dc', size: 0.05, x: 0.14, y: 0.42 } },
  { h: 12, sky: ['#d9e6e2', '#fbf6e4', '#e9e2cd'], sun: { color: '#fff6e4', power: 4.2, az: 78, el: 74 }, fill: { sky: '#f3f3ea', ground: '#d8cdb2', power: 1.2 }, env: 0.9, rim: 0.1, shadow: 0.4, disc: { color: '#ffffff', glow: '#fffbe8', size: 0.06, x: 0.42, y: 0.1 } },
  { h: 14, sky: ['#a9cad6', '#e8ede3', '#d3cfbd'], sun: { color: '#fff3dc', power: 3.8, az: 100, el: 62 }, fill: { sky: '#dbe9ee', ground: '#cbbf9f', power: 1.1 }, env: 0.9, rim: 0.12, shadow: 0.36, disc: { color: '#ffffff', glow: '#fff9e2', size: 0.055, x: 0.6, y: 0.12 } },
  { h: 16, sky: ['#0d4678', '#22658d', '#235674'], sun: { color: '#fff0d2', power: 3.6, az: 118, el: 48 }, fill: { sky: '#8fc4e2', ground: '#4b7c98', power: 1.3 }, env: 0.8, rim: 1.4, shadow: 0.42, disc: { color: '#fdf6df', glow: '#4a8db1', size: 0.05, x: 0.72, y: 0.2 } },
  { h: 17, sky: ['#19507f', '#2f7196', '#2b5d7b'], sun: { color: '#ffeccb', power: 3.5, az: 112, el: 42 }, fill: { sky: '#93c2dc', ground: '#4f7a92', power: 1.3 }, env: 0.78, rim: 1.3, shadow: 0.42, disc: { color: '#fdf3d8', glow: '#5a94b2', size: 0.05, x: 0.9, y: 0.15 } },
  // The sun has gone round to the far side, where it shines through a side screen.
  { h: 18.2, sky: ['#7f97a8', '#ecd5b2', '#c9b08c'], sun: { color: '#ffcf95', power: 4.0, az: 258, el: 25 }, fill: { sky: '#d6cbbd', ground: '#b8966f', power: 2.0 }, env: 1.15, rim: 0.9, shadow: 0.44, disc: { color: '#fff6df', glow: '#ffe3ae', size: 0.075, x: 0.9, y: 0.2 } },
  { h: 19.6, sky: ['#3a2546', '#b04a3e', '#43263a'], sun: { color: '#ff9a5c', power: 3.0, az: 384, el: 13 }, fill: { sky: '#8a5a7c', ground: '#5a3040', power: 1.0 }, env: 0.42, rim: 1.2, shadow: 0.45, disc: { color: '#ff8a4f', glow: '#d9603f', size: 0.13, x: 0.86, y: 0.42 } },
  { h: 22.5, sky: ['#0d1428', '#2c3a60', '#1a2340'], sun: { color: '#9db4ea', power: 1.1, az: 488, el: 46 }, fill: { sky: '#4d629c', ground: '#1c2440', power: 1.1 }, env: 0.26, rim: 1.4, shadow: 0.5, disc: { color: '#dfe6f7', glow: '#4d6096', size: 0.032, x: 0.16, y: 0.2 } },
  { h: 29.4, sky: ['#252f4d', '#645476', '#363a56'], sun: { color: '#f1d3c6', power: 1.5, az: 430, el: 22 }, fill: { sky: '#8d92bd', ground: '#4a4660', power: 1.2 }, env: 0.44, rim: 0.9, shadow: 0.42, disc: { color: '#ffd9c2', glow: '#85657a', size: 0.055, x: 0.45, y: 0.4 } },
  { h: 32.5, sky: ['#c3d1d6', '#eef0eb', '#d6dad6'], sun: { color: '#ffeed9', power: 2.7, az: 418, el: 42 }, fill: { sky: '#e3ecf0', ground: '#bdbcb3', power: 1.1 }, env: 0.9, rim: 0.12, shadow: 0.26, disc: { color: '#fffdf6', glow: '#fff4dc', size: 0.05, x: 0.12, y: 0.24 } },
];

const a = new Color();
const b = new Color();
const mix = (x: string, y: string, t: number, out: Color) => out.copy(a.set(x)).lerp(b.set(y), t);
const rgb = (x: string, y: string, t: number) => {
  // Blend the page backdrop in sRGB, like CSS does.
  const p = parseInt(x.slice(1), 16), q = parseInt(y.slice(1), 16);
  const c = [16, 8, 0].map((s) => Math.round(lerp((p >> s) & 255, (q >> s) & 255, t)));
  return c.join(' ');
};

const WHITE = new Color(1, 1, 1);
/** Only the hue of a sky colour, softened: how bright it is, `env` decides. */
const cast = (x: string, y: string, t: number, out: Color) => {
  mix(x, y, t, out);
  return out.multiplyScalar(1 / (0.2126 * out.r + 0.7152 * out.g + 0.0722 * out.b)).lerp(WHITE, 0.7);
};

export interface Sky {
  sunColor: Color; sunPower: number; sunAz: number; sunEl: number;
  fillSky: Color; fillGround: Color; fillPower: number;
  /** Towards the sun or moon. */
  sunDir: Vector3;
  /** Colour casts of the sky overhead, at the horizon and off the ground, around a brightness of one. */
  up: Color; side: Color; down: Color;
  env: number; rim: number; shadow: number; night: number;
  css: string; top: string;
}

export const makeSky = (): Sky => ({
  sunColor: new Color(), sunPower: 0, sunAz: 0, sunEl: 0, fillSky: new Color(), fillGround: new Color(),
  fillPower: 0, sunDir: new Vector3(), up: new Color(), side: new Color(), down: new Color(),
  env: 1, rim: 0, shadow: 0, night: 0, css: '', top: '',
});

export function skyAt(hour: number, out: Sky): Sky {
  let i = HOURS.findIndex((k) => k.h > hour);
  if (i < 0) i = HOURS.length - 1;
  i = Math.max(1, i);
  const p = HOURS[i - 1], q = HOURS[i];
  const t = clamp((hour - p.h) / (q.h - p.h));
  mix(p.sun.color, q.sun.color, t, out.sunColor);
  mix(p.fill.sky, q.fill.sky, t, out.fillSky);
  mix(p.fill.ground, q.fill.ground, t, out.fillGround);
  out.sunPower = lerp(p.sun.power, q.sun.power, t);
  out.sunAz = lerp(p.sun.az, q.sun.az, t);
  out.sunEl = lerp(p.sun.el, q.sun.el, t);
  const az = MathUtils.degToRad(out.sunAz), el = MathUtils.degToRad(out.sunEl);
  out.sunDir.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
  cast(p.sky[0], q.sky[0], t, out.up);
  cast(p.sky[1], q.sky[1], t, out.side);
  cast(p.sky[2], q.sky[2], t, out.down);
  out.fillPower = lerp(p.fill.power, q.fill.power, t);
  out.env = lerp(p.env, q.env, t);
  out.rim = lerp(p.rim, q.rim, t);
  out.shadow = lerp(p.shadow, q.shadow, t);
  out.night = clamp((0.9 - out.env) / 0.66);

  const x = (lerp(p.disc.x, q.disc.x, t) * 100).toFixed(2);
  const y = (lerp(p.disc.y, q.disc.y, t) * 100).toFixed(2);
  const r = lerp(p.disc.size, q.disc.size, t) * 100;
  const disc = rgb(p.disc.color, q.disc.color, t);
  const glow = rgb(p.disc.glow, q.disc.glow, t);
  const [top, horizon, ground] = [0, 1, 2].map((n) => rgb(p.sky[n], q.sky[n], t));
  out.top = `rgb(${top})`;
  out.css =
    `radial-gradient(circle at ${x}% ${y}%, rgb(${disc}) 0 ${r.toFixed(2)}vmin, rgb(${disc} / 0) ${(r + 0.25).toFixed(2)}vmin),` +
    `radial-gradient(circle at ${x}% ${y}%, rgb(${glow} / .85) 0, rgb(${glow} / .3) ${(r * 3 + 8).toFixed(1)}vmin, rgb(${glow} / 0) ${(r * 4 + 44).toFixed(1)}vmin),` +
    `linear-gradient(rgb(${top}) 0%, rgb(${horizon}) 56%, rgb(${ground}) 74%, rgb(${ground}) 100%)`;
  return out;
}
