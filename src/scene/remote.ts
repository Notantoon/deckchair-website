import {
  CanvasTexture, ExtrudeGeometry, Group, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial,
  PlaneGeometry, Shape, SRGBColorSpace, Vector3, type PerspectiveCamera,
} from 'three';
import { live } from '../config';
import { surface } from './surface';

/** Sizes in millimetres, origin at the centre of the front face. */
const W = 52, H = 164, D = 17;
export type RemoteButton = 'heat' | 'power' | 'screen' | 'shadeUp' | 'shadeDown' | 'warmer' | 'cooler' | 'mist' | 'sides';
const BUTTONS: Record<RemoteButton, { x: number; y: number; w: number; h: number; r: number }> = {
  heat: { x: -15.5, y: 14, w: 13, h: 13, r: 6.5 },
  power: { x: 0, y: 14, w: 13, h: 13, r: 6.5 },
  screen: { x: 15.5, y: 14, w: 13, h: 13, r: 6.5 },
  shadeUp: { x: -11.5, y: -13, w: 20, h: 14, r: 4 },
  shadeDown: { x: -11.5, y: -29, w: 20, h: 14, r: 4 },
  warmer: { x: 11.5, y: -13, w: 20, h: 14, r: 4 },
  cooler: { x: 11.5, y: -29, w: 20, h: 14, r: 4 },
  mist: { x: -11.5, y: -48, w: 20, h: 12, r: 4 },
  sides: { x: 11.5, y: -48, w: 20, h: 12, r: 4 },
};
const LCD = { x: 0, y: 51, w: 41, h: 45 };
const PX = 14; // texture pixels per millimetre

function slab(w: number, h: number, r: number, depth: number, bevel: number) {
  const s = new Shape();
  const x = w / 2 - bevel, y = h / 2 - bevel;
  r = Math.max(0.01, r - bevel);
  s.moveTo(-x + r, -y).lineTo(x - r, -y).absarc(x - r, -y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x, y - r).absarc(x - r, y - r, r, 0, Math.PI / 2, false);
  s.lineTo(-x + r, y).absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-x, -y + r).absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false);
  const g = new ExtrudeGeometry(s, { depth: depth - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 4, curveSegments: 14 });
  return g.translate(0, 0, -depth + bevel);
}

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w * PX;
  c.height = h * PX;
  const g = c.getContext('2d')!;
  g.scale(PX, PX);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  return { g, tex };
}

/** Icons on a 10 x 10 grid centred on zero. */
export const ICONS: Record<RemoteButton, string> = {
  heat: 'M-3.6 3.4c1.8-1.6-1.4-3.2 0-5.2M0 3.4c1.8-1.6-1.4-3.6 0-6.2M3.6 3.4c1.8-1.6-1.4-3.2 0-5.2',
  power: 'M-2.3 -2.2a3.4 3.4 0 1 0 4.6 0M0 -4v4',
  screen: 'M-4 -3h8v5.2h-8zM-1.8 4h3.6',
  shadeUp: 'M-3 1.6L0 -1.6L3 1.6',
  shadeDown: 'M-3 -1.6L0 1.6L3 -1.6',
  warmer: 'M-3 0h6M0 -3v6',
  cooler: 'M-3 0h6',
  mist: '',
  sides: '',
};

const SEGMENTS: Record<string, string> = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g' };

/** One seven-segment digit; unlit segments stay faintly visible, as on a real LCD. */
function digit(g: CanvasRenderingContext2D, ch: string, x: number, y: number, w: number, h: number) {
  const t = w * 0.19, m = h / 2;
  const bars: Record<string, [number, number, number, number]> = {
    a: [t / 2, 0, w - t, t], g: [t / 2, m - t / 2, w - t, t], d: [t / 2, h - t, w - t, t],
    f: [0, t / 2, t, m - t / 2], b: [w - t, t / 2, t, m - t / 2], e: [0, m, t, m - t / 2], c: [w - t, m, t, m - t / 2],
  };
  for (const [k, [bx, by, bw, bh]] of Object.entries(bars)) {
    g.globalAlpha = (SEGMENTS[ch] ?? '').includes(k) ? 1 : 0.06;
    g.beginPath();
    g.roundRect(x + bx + 0.12, y + by + 0.12, bw - 0.24, bh - 0.24, 0.4);
    g.fill();
  }
  g.globalAlpha = 1;
}

export class Remote {
  readonly group = new Group();
  private keys = {} as Record<RemoteButton, Mesh>;
  private press = {} as Record<RemoteButton, number>;
  private lcd = canvas(LCD.w, LCD.h);
  private corner = new Vector3();

  constructor() {
    const inner = new Group();
    inner.scale.setScalar(0.001);
    this.group.add(inner);

    const body = new Mesh(slab(W, H, 12, D, 3.2), surface(new MeshPhysicalMaterial({ color: '#dfe2e1', roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.5 }), { shade: false }));
    const glass = new Mesh(slab(LCD.w + 4, LCD.h + 4, 5, 1.2, 0.4).translate(0, 0, 0.7), surface(new MeshStandardMaterial({ color: '#17191b', roughness: 0.25 }), { shade: false }));
    glass.position.set(LCD.x, LCD.y, 0);
    const lcd = new Mesh(new PlaneGeometry(LCD.w, LCD.h), new MeshBasicMaterial({ map: this.lcd.tex, toneMapped: false }));
    lcd.position.set(LCD.x, LCD.y, 0.85);
    inner.add(body, glass, lcd);

    const light = surface(new MeshStandardMaterial({ color: '#eef0ef', roughness: 0.5 }), { shade: false });
    const red = surface(new MeshStandardMaterial({ color: '#d61c05', roughness: 0.42 }), { shade: false });
    for (const [id, b] of Object.entries(BUTTONS) as [RemoteButton, (typeof BUTTONS)[RemoteButton]][]) {
      const key = new Mesh(slab(b.w, b.h, b.r, 3.4, 0.7).translate(0, 0, 1.6), id === 'power' ? red : light);
      key.position.set(b.x, b.y, 0);
      const art = canvas(b.w, b.h);
      art.g.translate(b.w / 2, b.h / 2);
      art.g.strokeStyle = art.g.fillStyle = id === 'power' ? '#fff' : '#24272b';
      art.g.lineWidth = 1;
      art.g.lineCap = art.g.lineJoin = 'round';
      if (id === 'mist' || id === 'sides') {
        art.g.font = '600 4.6px "Archivo Variable", sans-serif';
        art.g.textAlign = 'center';
        art.g.textBaseline = 'middle';
        art.g.fillText(id === 'mist' ? 'Mist' : 'Sides', 0, 0.2);
      } else art.g.stroke(new Path2D(ICONS[id]));
      const face = new Mesh(new PlaneGeometry(b.w, b.h), new MeshBasicMaterial({ map: art.tex, transparent: true, depthWrite: false }));
      face.position.z = 1.66;
      key.add(face);
      inner.add(key);
      this.keys[id] = key;
      this.press[id] = 0;
    }

    // Lettering printed on the shell.
    const print = canvas(W, H);
    print.g.translate(W / 2, H / 2);
    print.g.fillStyle = '#5b5e61';
    print.g.textAlign = 'center';
    print.g.font = '550 3.1px "Archivo Variable", sans-serif';
    for (const [text, x, y] of [['Heat', -15.5, 24.4], ['Screen', 15.5, 24.4], ['Canopy', -11.5, -3.2], ['Warmth', 11.5, -3.2]] as const) print.g.fillText(text, x, -y + 1);
    print.g.font = '600 4.1px "Archivo Variable", sans-serif';
    print.g.fillStyle = '#3c3f43';
    print.g.fillText('Méridienne', 0, 68);
    const label = new Mesh(new PlaneGeometry(W, H), new MeshBasicMaterial({ map: print.tex, transparent: true, depthWrite: false }));
    label.position.z = 0.06;
    inner.add(label);
    this.draw();
  }

  push(id: RemoteButton) {
    this.press[id] = 1;
  }

  /** A button is still springing back. */
  get busy() {
    return Object.values(this.press).some((v) => v > 0);
  }

  update(dt: number) {
    for (const id of Object.keys(this.keys) as RemoteButton[]) {
      this.press[id] = Math.max(0, this.press[id] - dt * 5);
      this.keys[id].position.z = -1.1 * Math.min(1, this.press[id] * 1.6);
    }
  }

  /** Redraw the LCD from the live state. */
  draw() {
    const { g, tex } = this.lcd;
    const { w, h } = LCD;
    g.fillStyle = '#b9c6b4';
    g.fillRect(0, 0, w, h);
    g.fillStyle = g.strokeStyle = '#1b231d';
    const text = (s: string, x: number, y: number, size = 3.3, on = true, align: CanvasTextAlign = 'left') => {
      g.globalAlpha = on ? 1 : 0.13;
      g.font = `600 ${size}px "Archivo Variable", sans-serif`;
      g.textAlign = align;
      g.fillText(s, x, y);
      g.globalAlpha = 1;
    };
    text('HEAT', 3, 6, 3.1, live.heat);
    text('MIST', 13.2, 6, 3.1, live.mist > 0);
    text('SIDES', 22.4, 6, 3.1, live.sides);
    text('TV', w - 3, 6, 3.1, live.screen, 'right');
    const t = live.heat ? String(live.temp) : '--';
    digit(g, t[0], 7, 9.5, 11, 19);
    digit(g, t[1], 20.4, 9.5, 11, 19);
    text('°C', 33, 13.4, 4.2, live.heat);
    // The mattress switches itself off.
    text('2 h', 33, 28, 3.3, live.heat);
    g.globalAlpha = 0.35;
    g.fillRect(3, 31.4, w - 6, 0.25);
    g.globalAlpha = 1;
    text('CANOPY', 3, 36, 2.9);
    text('MIST', w - 3, 36, 2.9, true, 'right');
    for (let i = 0; i < 8; i++) {
      g.globalAlpha = i < Math.round(live.shutter * 8) ? 1 : 0.12;
      g.fillRect(3 + i * 2.7, 38, 1.9, 4.2);
    }
    for (let i = 0; i < 2; i++) {
      g.globalAlpha = i < live.mist ? 1 : 0.12;
      g.fillRect(w - 5.6 - i * 3.5, 38, 2.6, 4.2);
    }
    g.globalAlpha = 1;
    tex.needsUpdate = true;
  }

  /** Where a button currently sits on screen, in CSS pixels. */
  rect(id: RemoteButton, camera: PerspectiveCamera, w: number, h: number) {
    const b = BUTTONS[id];
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const sx of [-0.5, 0.5])
      for (const sy of [-0.5, 0.5]) {
        const p = this.group.localToWorld(this.corner.set(b.x + sx * b.w, b.y + sy * b.h, 2).multiplyScalar(0.001)).project(camera);
        const x = (p.x * 0.5 + 0.5) * w, y = (0.5 - p.y * 0.5) * h;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
}
export const REMOTE_HEIGHT = H / 1000;
