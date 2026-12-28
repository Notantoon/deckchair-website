import { BoxGeometry, DynamicDrawUsage, Group, InstancedMesh, Matrix4, Mesh, Vector2, type BufferGeometry, type Material } from 'three';
import { clamp, lerp } from '../math';

/** A path of straight runs joined by rounded bends, addressed by distance. */
class Rail {
  private pts: Vector2[] = [];
  private dist: number[] = [0];
  readonly length: number;

  constructor(corners: Vector2[], radius: number) {
    this.pts.push(corners[0].clone());
    for (let i = 1; i < corners.length - 1; i++) {
      const c = corners[i];
      const a = c.clone().add(corners[i - 1].clone().sub(c).setLength(radius));
      const b = c.clone().add(corners[i + 1].clone().sub(c).setLength(radius));
      for (let k = 0; k <= 10; k++) {
        const t = k / 10;
        this.pts.push(a.clone().multiplyScalar((1 - t) ** 2).addScaledVector(c, 2 * t * (1 - t)).addScaledVector(b, t * t));
      }
    }
    this.pts.push(corners[corners.length - 1].clone());
    for (let i = 1; i < this.pts.length; i++) this.dist.push(this.dist[i - 1] + this.pts[i].distanceTo(this.pts[i - 1]));
    this.length = this.dist[this.dist.length - 1];
  }

  /** Position and heading; runs on in a straight line past either end. */
  at(s: number, out: { x: number; y: number; angle: number }) {
    let i = 1;
    while (i < this.dist.length - 1 && this.dist[i] < s) i++;
    const p = this.pts[i - 1], q = this.pts[i];
    const t = (s - this.dist[i - 1]) / (this.dist[i] - this.dist[i - 1]);
    out.x = lerp(p.x, q.x, t);
    out.y = lerp(p.y, q.y, t);
    out.angle = Math.atan2(q.y - p.y, q.x - p.x);
    return out;
  }
}

/** The roller canopy: slats that climb out of the base, behind the head and over the deck. */
export class Shutter {
  readonly group = new Group();
  readonly count: number;
  private rail: Rail;
  private slats: InstancedMesh;
  private bar: Mesh;
  private last = -1;
  private m = new Matrix4();
  private spot = { x: 0, y: 0, angle: 0 };

  constructor(points: number[], private pitch: number, slat: BufferGeometry, material: Material, barMaterial: Material) {
    const corners: Vector2[] = [];
    for (let i = 0; i < points.length; i += 2) corners.push(new Vector2(points[i], points[i + 1]));
    this.rail = new Rail(corners, 0.075);
    this.count = Math.ceil(this.rail.length / pitch);
    this.slats = new InstancedMesh(slat, material, this.count);
    this.slats.instanceMatrix.setUsage(DynamicDrawUsage);
    this.slats.castShadow = this.slats.receiveShadow = true;
    this.slats.frustumCulled = false;
    this.bar = new Mesh(new BoxGeometry(0.022, 0.03, 0.772), barMaterial);
    this.bar.castShadow = true;
    this.group.add(this.slats, this.bar);
    this.set(0);
  }

  /** 0 is rolled away inside the base, 1 is closed to the front beam. */
  set(open: number) {
    const v = clamp(open);
    if (Math.abs(v - this.last) < 1e-5) return;
    this.last = v;
    const lead = lerp(-0.03, this.rail.length - 0.012, v);
    const { m, spot } = this;
    for (let i = 0; i < this.count; i++) {
      const s = lead - 0.01 - this.pitch * (i + 0.5);
      this.rail.at(s, spot);
      m.makeRotationZ(spot.angle).setPosition(spot.x, spot.y, 0);
      // Below the slot the slat is inside the base, wound on its drum.
      if (s < -this.pitch * 0.6) m.makeScale(0, 0, 0);
      this.slats.setMatrixAt(i, m);
    }
    this.slats.instanceMatrix.needsUpdate = true;
    this.rail.at(lead, spot);
    this.bar.position.set(spot.x, spot.y, 0);
    this.bar.rotation.z = spot.angle;
    this.group.visible = v > 0.002;
  }
}
