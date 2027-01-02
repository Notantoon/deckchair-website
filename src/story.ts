import { clamp, lerp, smooth } from './math';

/**
 * The scroll story, as keyframes.
 *
 * Every section of the page owns two whole numbers on the timeline: section n
 * starts at 2n (its copy has just locked into place) and ends at 2n + 1 (it is
 * about to scroll away). The odd-to-even gaps are the moves between sections.
 */
export interface Pose {
  /** Camera orbit in degrees: 0 looks at the foot end, 90 at the fridge side, 180 from behind the head. */
  az: number;
  pol: number;
  dist: number;
  tx: number;
  ty: number;
  tz: number;
  /** Shift of the chair on screen, as a fraction of the viewport: sideways on wide screens, vertical on narrow ones. */
  ox: number;
  oy: number;
  /** Extra camera distance on narrow screens. */
  narrow: number;
  /** Time of day in hours; keeps counting past midnight. */
  hour: number;
  shutter: number;
  mist: number;
  heat: number;
  /** The fridge drawer. */
  door: number;
  /** Side screens, 0 rolled up to 1 down: the one across the chair, and the one on the drawer side. */
  far: number;
  near: number;
  /** Angle of the back in degrees; 0 lies flat. */
  back: number;
  /** The screen arm: 0 hangs in front of you, 1 is folded up under the roof. */
  fold: number;
  /** The side tray: 0 hangs against the base, 1 is out. */
  tray: number;
  screen: number;
  /** 0: the remote rests on the seat. 1: it is held up to the camera. */
  held: number;
}

export const SECTIONS = ['top', 'shade', 'comfort', 'mist', 'fridge', 'sides', 'watch', 'warm', 'remote', 'configure'] as const;
export type SectionId = (typeof SECTIONS)[number];
export const at = (id: SectionId) => SECTIONS.indexOf(id) * 2;

const KEYS: [number, Partial<Pose>][] = [
  [at('top'), { az: 40, pol: 79, dist: 5.95, tx: 0, ty: 0.78, tz: 0, ox: 0.12, oy: -0.05, narrow: 1.06, hour: 8.5, shutter: 0.5, mist: 0, heat: 0, door: 0.9, far: 1, near: 0, back: 47, fold: 0, tray: 1, screen: 1, held: 0 }],
  [at('top') + 1, { az: 50, hour: 9.5, shutter: 0.5 }],

  // The camera walks round from behind while the slats climb over the frame.
  [at('shade'), { az: 126, pol: 73, dist: 6.0, tx: -0.05, ty: 0.76, ox: 0.18, oy: -0.14, narrow: 1.02, hour: 12, shutter: 0, far: 0, door: 0, fold: 1 }],
  [at('shade') + 1, { az: 60, pol: 68, dist: 5.9, hour: 13, shutter: 1 }],

  // From sitting up to lying flat.
  [at('comfort'), { az: 74, pol: 76, dist: 4.9, tx: -0.24, ty: 0.74, tz: 0, ox: 0.2, oy: -0.14, narrow: 1.16, hour: 14, shutter: 0.3, back: 62 }],
  [at('comfort') + 0.2, { back: 62 }],
  [at('comfort') + 0.85, { back: 0 }],
  [at('comfort') + 1, { az: 60, pol: 68, dist: 4.6, tx: -0.2, ty: 0.7, hour: 14.5, back: 0 }],

  [at('mist'), { az: 64, pol: 84, dist: 5.9, tx: 0, ty: 0.8, tz: 0, ox: 0.18, oy: -0.14, narrow: 1.04, hour: 16, shutter: 0.62, mist: 0, back: 40 }],
  [at('mist') + 0.35, { mist: 1 }],
  [at('mist') + 1, { az: 46, pol: 82, dist: 5.4, hour: 16.25, mist: 1 }],

  // Down to the elbow: the tray folds out, then the drawer.
  [at('fridge'), { az: 50, pol: 72, dist: 4.7, tx: 0.05, ty: 0.5, tz: 0.2, ox: -0.215, oy: -0.16, narrow: 1.12, hour: 16.5, mist: 0, door: 0, tray: 0 }],
  [at('fridge') + 0.08, { door: 0, tray: 0 }],
  [at('fridge') + 0.45, { tray: 1, door: 0 }],
  [at('fridge') + 0.85, { door: 1 }],
  [at('fridge') + 1, { az: 32, pol: 61, dist: 4.3, tx: 0.1, ty: 0.42, hour: 17, door: 1, tray: 1 }],

  // Low sun from across the chair, and the screens that answer it.
  [at('sides'), { az: 50, pol: 80, dist: 5.9, tx: 0, ty: 0.78, tz: 0, ox: 0.17, oy: -0.14, narrow: 1.02, hour: 18, shutter: 1, door: 0, far: 0, near: 0, back: 47 }],
  [at('sides') + 0.1, { far: 0 }],
  [at('sides') + 0.7, { far: 1, near: 0 }],
  [at('sides') + 1, { az: 34, pol: 77, dist: 5.4, hour: 18.3, far: 1, near: 0.36 }],

  // Starts as an onlooker, ends in the seat.
  [at('watch'), { az: 138, pol: 78, dist: 6.0, tx: 0.2, ty: 0.86, tz: 0, ox: 0.21, oy: -0.14, narrow: 1.02, hour: 19.3, shutter: 0, far: 0, near: 0, fold: 1, back: 42 }],
  [at('watch') + 0.1, { fold: 1 }],
  [at('watch') + 0.6, { fold: 0 }],
  [at('watch') + 1, { az: 171, pol: 83, dist: 1.5, tx: 0.3, ty: 1.08, narrow: 0.92, hour: 20, shutter: 0, screen: 1, fold: 0, heat: 0 }],

  [at('warm'), { az: 70, pol: 64, dist: 6.0, tx: -0.05, ty: 0.64, tz: 0, ox: -0.195, oy: -0.14, narrow: 1.02, hour: 22.3, shutter: 0.55, heat: 0, back: 30 }],
  [at('warm') + 0.7, { heat: 1 }],
  [at('warm') + 1, { az: 48, pol: 60, dist: 5.45, narrow: 1.12, hour: 23, heat: 1, held: 0 }],

  [at('remote'), { az: 56, pol: 79, dist: 7.0, tx: 0, ty: 0.8, ox: 0.02, oy: 0.035, narrow: 0.86, hour: 29.2, back: 47, held: 1 }],
  [at('remote') + 1, { az: 50, hour: 29.7, shutter: 0.55, mist: 0, heat: 1, held: 1 }],

  [at('configure'), { az: 48, pol: 77, dist: 5.8, tx: 0, ty: 0.76, ox: -0.15, oy: -0.265, narrow: 1.22, hour: 32.5, shutter: 0.7, mist: 0, heat: 0, screen: 1, held: 0 }],
];

type Track = [number, number][];
const tracks = {} as Record<keyof Pose, Track>;
const held = {} as Pose;
for (const [u, pose] of KEYS) {
  Object.assign(held, pose);
  // A section keeps its framing to the end: only what a key names may move
  // inside it, and everything else waits for the gap before the next one.
  const keys = u % 2 === 1 ? held : pose;
  for (const [k, v] of Object.entries(keys) as [keyof Pose, number][]) (tracks[k] ??= []).push([u, v]);
}
const names = Object.keys(tracks) as (keyof Pose)[];

function sample(track: Track, u: number, sharp: boolean) {
  let i = track.findIndex(([x]) => x > u);
  if (i === 0) return track[0][1];
  if (i < 0) return track[track.length - 1][1];
  const [a, va] = track[i - 1];
  const [b, vb] = track[i];
  let t = (u - a) / (b - a);
  // The sky changes in the middle of a move, while no copy is on screen.
  if (sharp && Math.floor(u) % 2 === 1 && b - a <= 1) t = clamp((t - 0.28) / 0.44);
  return lerp(va, vb, smooth(t));
}

export function poseAt(u: number, out = {} as Pose): Pose {
  for (const k of names) out[k] = sample(tracks[k], u, k === 'hour');
  return out;
}
