/** What can be added to the chair, and what each thing costs in this demo. */

export type Mount = 'none' | 'arm' | 'screen';
export type Toggle = 'shutter' | 'mist' | 'fridge' | 'heat' | 'remote';

export interface Config extends Record<Toggle, boolean> {
  mount: Mount;
}

export const BASE_PRICE = 2490;

export const ADDONS: Record<Toggle, { name: string; detail: string; price: number }> = {
  shutter: { name: 'Roller canopy', detail: '40 aluminium slats, stops anywhere', price: 690 },
  mist: { name: 'Misting nozzles', detail: 'Six, along the roof beams', price: 260 },
  fridge: { name: 'Mini-fridge', detail: 'Glass door, holds 14 cans', price: 390 },
  heat: { name: 'Heated mattress', detail: 'Same cushions, 28 to 40 °C', price: 220 },
  remote: { name: 'Remote control', detail: 'Runs everything you add', price: 60 },
};

export const MOUNTS: Record<Mount, { name: string; price: number }> = {
  none: { name: 'None', price: 0 },
  arm: { name: 'VESA arm', price: 120 },
  screen: { name: 'Arm + screen', price: 480 },
};

export const TOGGLES = Object.keys(ADDONS) as Toggle[];

export const config: Config = {
  shutter: true,
  mist: false,
  fridge: true,
  heat: false,
  remote: true,
  mount: 'arm',
};

export const total = (c: Config) =>
  BASE_PRICE + MOUNTS[c.mount].price + TOGGLES.reduce((sum, k) => sum + (c[k] ? ADDONS[k].price : 0), 0);

export const euros = (n: number) => `€${n.toLocaleString('en-GB')}`;

/** What the remote is currently asking the chair to do. */
export const live = {
  shutter: 0.5,
  mist: 1 as 0 | 1 | 2,
  heat: true,
  temp: 34,
  screen: true,
};
export const TEMP_MIN = 28;
export const TEMP_MAX = 40;

export const heatLevel = (temp: number) => 0.35 + (0.65 * (temp - TEMP_MIN)) / (TEMP_MAX - TEMP_MIN);
