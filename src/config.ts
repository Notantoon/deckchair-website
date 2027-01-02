/** What can be added to the chair, and what each thing costs in this demo. */

export type Mount = 'none' | 'arm' | 'screen';
export type Toggle = 'shutter' | 'sides' | 'mist' | 'fridge' | 'heat' | 'remote';
export type Frame = 'graphite' | 'sand' | 'chalk' | 'olive';
export type Cloth = 'charcoal' | 'linen' | 'terracotta' | 'sage' | 'navy';

export interface Config extends Record<Toggle, boolean> {
  mount: Mount;
  frame: Frame;
  cloth: Cloth;
}

export const BASE_PRICE = 2490;

export const ADDONS: Record<Toggle, { name: string; detail: string; price: number }> = {
  shutter: { name: 'Roller canopy', detail: 'Aluminium slats, stops anywhere', price: 690 },
  sides: { name: 'Side screens', detail: 'Mesh blinds for low sun, one per side', price: 390 },
  mist: { name: 'Misting nozzles', detail: 'Six, along the outside of the roof', price: 260 },
  fridge: { name: 'Fridge drawer', detail: 'Holds 14 cans beside the seat', price: 390 },
  heat: { name: 'Heated mattress', detail: '28 to 40 °C, with a two-hour timer', price: 220 },
  remote: { name: 'Remote control', detail: 'Docks on the tray, runs everything', price: 60 },
};

export const MOUNTS: Record<Mount, { name: string; price: number }> = {
  none: { name: 'None', price: 0 },
  arm: { name: 'VESA arm', price: 120 },
  screen: { name: 'Arm + screen', price: 480 },
};

/**
 * `color` is the swatch and `paint` the darker tone that looks like it once lit in 3D.
 * `cool` marks the finishes that reflect enough sun to stay comfortable to touch.
 */
export interface Finish { name: string; color: string; paint: string; cool: boolean }

export const FRAMES: Record<Frame, Finish> = {
  graphite: { name: 'Graphite', color: '#23262b', paint: '#23262b', cool: false },
  sand: { name: 'Sand', color: '#b5a68e', paint: '#897e6c', cool: true },
  chalk: { name: 'Chalk', color: '#d9d8d1', paint: '#b3b2ac', cool: true },
  olive: { name: 'Olive', color: '#555b43', paint: '#3d4232', cool: false },
};

/** `screen` is the matching mesh of the side screens. */
export const CLOTHS: Record<Cloth, Finish & { screen: string }> = {
  charcoal: { name: 'Charcoal', color: '#30353d', paint: '#30353d', cool: false, screen: '#a89a86' },
  linen: { name: 'Linen', color: '#c2b8a3', paint: '#958c7b', cool: true, screen: '#b3a892' },
  terracotta: { name: 'Terracotta', color: '#a5523a', paint: '#7a3b2c', cool: false, screen: '#a67a66' },
  sage: { name: 'Sage', color: '#8b9880', paint: '#66705c', cool: true, screen: '#929a86' },
  navy: { name: 'Navy', color: '#26364f', paint: '#202d42', cool: false, screen: '#8796a8' },
};

export const TOGGLES = Object.keys(ADDONS) as Toggle[];

export const config: Config = {
  shutter: true,
  sides: true,
  mist: false,
  fridge: true,
  heat: false,
  remote: true,
  mount: 'arm',
  frame: 'graphite',
  cloth: 'charcoal',
};

export const total = (c: Config) =>
  BASE_PRICE + MOUNTS[c.mount].price + TOGGLES.reduce((sum, k) => sum + (c[k] ? ADDONS[k].price : 0), 0);

export const euros = (n: number) => `€${n.toLocaleString('en-GB')}`;

/** What the remote is currently asking the chair to do. */
export const live = {
  shutter: 0.5,
  sides: true,
  mist: 1 as 0 | 1 | 2,
  heat: true,
  temp: 34,
  screen: true,
};
export const TEMP_MIN = 28;
export const TEMP_MAX = 40;

export const heatLevel = (temp: number) => 0.35 + (0.65 * (temp - TEMP_MIN)) / (TEMP_MAX - TEMP_MIN);
