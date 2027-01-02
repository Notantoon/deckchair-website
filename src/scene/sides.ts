import { BoxGeometry, CylinderGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial, PlaneGeometry, Shape, ShapeGeometry, type Color, type Material } from 'three';
import { clamp, lerp, ramp } from '../math';
import { air, surface } from './surface';

/** Where the screens run, in metres, as measured by scripts/build_model.py. */
export interface Opening {
  front: number; rear: number; top: number; hem: number; rim: number; z: number;
  /** Outline of the fixed panel beside the head: x, y pairs. */
  quarter: number[];
}

/** Sun-screen cloth: see-through, and glowing when the sun is on its far side. */
function cloth(glow: number) {
  const m = new MeshStandardMaterial({ color: '#8b8f94', roughness: 0.95, side: DoubleSide, transparent: true });
  return surface(m, { shade: false, key: 'screen', patch(shader) {
    shader.uniforms.uThrough = air.uThrough;
    shader.uniforms.uGlow = { value: glow };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uThrough;\nuniform float uGlow;')
      .replace('#include <alphamap_fragment>', /* glsl */ `#include <alphamap_fragment>
        vec3 spot = worldSpot();
        vec2 thread = spot.xy * 260.0;
        // The holes blend into an even veil once they are smaller than a pixel.
        float near = smoothstep(0.55, 0.2, max(fwidth(thread.x), fwidth(thread.y)));
        vec2 cell = abs(fract(thread) - 0.5);
        float hole = 1.0 - smoothstep(0.16, 0.24, max(cell.x, cell.y));
        // Seen at a slant, the threads hide the holes.
        float slant = abs(normalize(cameraPosition - spot).z);
        diffuseColor.a *= mix(1.0 - 0.20 * slant, 1.0 - 0.75 * hole, near);`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
        // Light falling on the other face comes through, warmer and softer.
        float behind = max(0.0, -sign(cameraPosition.z - spot.z) * uSunDir.z);
        totalEmissiveRadiance += diffuseColor.rgb * uThrough * uGlow * smoothstep(0.0, 0.6, behind) * mix(0.62, 1.15, smoothstep(1.45, 0.5, spot.y));`);
  } });
}

/** One side: a blind that rolls out of the roof beam, and a fixed panel beside the head. */
class Side {
  readonly group = new Group();
  private blind: Mesh;
  private hem: Mesh;
  private still: Mesh;
  private posts: Mesh[];

  constructor(private o: Opening, z: number, private fabric: MeshStandardMaterial, metal: Material, frame: Material) {
    const wide = o.front - o.rear;
    const mid = (o.front + o.rear) / 2;
    this.blind = new Mesh(new PlaneGeometry(wide - 0.012, 1).translate(mid, -0.5, 0), fabric);
    this.blind.position.y = o.top + 0.01;
    this.hem = new Mesh(new BoxGeometry(wide - 0.004, 0.018, 0.013).translate(mid, 0, 0), metal);

    const shape = new Shape();
    for (let i = 0; i < o.quarter.length; i += 2) shape[i ? 'lineTo' : 'moveTo'](o.quarter[i], o.quarter[i + 1]);
    this.still = new Mesh(new ShapeGeometry(shape), fabric);

    // A flat strut behind, and only a steel cable in front, so the roof still floats.
    const high = o.top - o.rim;
    const strut = new Mesh(new BoxGeometry(0.012, high, 0.024).translate(0, -high / 2, 0), frame);
    strut.position.set(o.rear, o.top, 0);
    const steel = new MeshStandardMaterial({ color: '#4d5156', roughness: 0.4, metalness: 0.7 });
    const cable = new Mesh(new CylinderGeometry(0.0022, 0.0022, high, 8).translate(0, -high / 2, 0), steel);
    cable.position.set(o.front, o.top, 0);
    const ends = [0.012, high - 0.022].map((y) => new Mesh(new CylinderGeometry(0.0055, 0.0055, 0.036, 12).translate(0, -y - 0.006, 0), metal));
    ends.forEach((e) => e.position.copy(cable.position));
    this.posts = [strut, cable, ...ends];

    for (const m of [this.blind, this.still]) m.renderOrder = 2;
    for (const m of [this.blind, this.hem, this.still, ...this.posts]) {
      m.castShadow = true;
      m.receiveShadow = m !== this.blind && m !== this.still;
      this.group.add(m);
    }
    this.group.position.z = z;
  }

  /** `down` is how far the blind is drawn, `fitted` whether the chair has them at all. */
  set(down: number, fitted: number) {
    this.group.visible = fitted > 0.01;
    const { o } = this;
    const posts = ramp(0, 0.6, fitted);
    for (const p of this.posts) p.scale.y = Math.max(0.001, posts);
    this.still.visible = fitted > 0.3;
    const y = lerp(o.top - 0.004, o.hem, clamp(down * ramp(0.4, 1, fitted)));
    this.hem.position.y = y;
    this.blind.scale.y = Math.max(0.001, o.top + 0.01 - y);
    this.fabric.opacity = ramp(0.3, 1, fitted);
  }
}

/** The mesh screens under both roof beams. */
export class Sides {
  readonly group = new Group();
  // The sun reaches the near screen only after the far one and the roof.
  private cloths = [cloth(1), cloth(0.3)];
  private far: Side;
  private near: Side;

  constructor(o: Opening, metal: Material, frame: Material) {
    this.far = new Side(o, -o.z, this.cloths[0], metal, frame);
    this.near = new Side(o, o.z, this.cloths[1], metal, frame);
    this.group.add(this.far.group, this.near.group);
  }

  tint(c: Color) {
    for (const m of this.cloths) m.color.copy(c);
  }

  set(far: number, near: number, fitted: number) {
    this.far.set(far, fitted);
    this.near.set(near, fitted);
  }
}
