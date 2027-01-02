import {
  BoxGeometry, CanvasTexture, Color, CylinderGeometry, DirectionalLight, Euler, HemisphereLight, MathUtils, Mesh,
  MeshBasicMaterial, NeutralToneMapping, NoToneMapping, PCFShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator, PointLight, Quaternion,
  Scene, ShadowMaterial, Vector3, WebGLRenderer, BackSide, InstancedMesh, type MeshStandardMaterial, type Object3D,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CLOTHS, FRAMES, type Config } from '../config';
import { clamp, damp, lerp, ramp } from '../math';
import type { Pose } from '../story';
import { filmStill } from './display';
import { heat, makeMaterials } from './materials';
import { Mist } from './mist';
import { Remote, REMOTE_HEIGHT } from './remote';
import { Shutter } from './shutter';
import { Sides, type Opening } from './sides';
import { makeSky, skyAt } from './sky';
import { air } from './surface';

const FOV = 28;
const rad = MathUtils.degToRad;
/** Motors and dampers: these follow the scroll a little behind the camera. */
const SLOW = new Set<keyof Pose>(['shutter', 'heat', 'door', 'far', 'near', 'back', 'fold', 'tray']);

/** A plain studio, only ever seen as reflections in the finishes. */
function studio(renderer: WebGLRenderer) {
  const s = new Scene();
  const panel = (w: number, h: number, d: number, x: number, y: number, z: number, v: number) => {
    const m = new Mesh(new BoxGeometry(w, h, d), new MeshBasicMaterial({ color: new Color(v, v, v) }));
    m.position.set(x, y, z);
    s.add(m);
  };
  const room = new Mesh(new BoxGeometry(20, 12, 20), new MeshBasicMaterial({ color: new Color(0.42, 0.44, 0.47), side: BackSide }));
  s.add(room);
  panel(20, 0.2, 20, 0, -5.8, 0, 0.3);
  panel(9, 0.2, 5, -1, 5.7, 0, 7);
  panel(0.2, 6, 9, 9.7, 1.5, -2, 3.2);
  panel(0.2, 5, 5, -9.7, 1, 3, 2.2);
  panel(7, 3, 0.2, 2, 2.4, 9.7, 2.6);
  panel(5, 5, 0.2, -4, 1, -9.7, 1.8);
  const pmrem = new PMREMGenerator(renderer);
  const tex = pmrem.fromScene(s, 0.03).texture;
  pmrem.dispose();
  return tex;
}

/** The soft dark patch where the base meets the ground. */
function contactShadow() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.filter = 'blur(20px)';
  g.fillStyle = '#000';
  g.fillRect(86, 58, 340, 140);
  const m = new Mesh(new PlaneGeometry(3.08, 1.6), new MeshBasicMaterial({ map: new CanvasTexture(c), transparent: true, depthWrite: false, toneMapped: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.001;
  m.renderOrder = -1;
  return m;
}

/** Replaces repeated parts, such as the cans, by one draw call per shape. */
function instance(parent: Object3D, parts: Object3D[], shadows: boolean) {
  const kinds = new Map<string, Mesh[]>();
  for (const part of parts) {
    part.updateMatrixWorld(true);
    part.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      const key = m.geometry.uuid + (m.material as { uuid: string }).uuid;
      kinds.set(key, [...(kinds.get(key) ?? []), m]);
    });
  }
  const home = parent.matrixWorld.clone().invert();
  for (const meshes of kinds.values()) {
    const all = new InstancedMesh(meshes[0].geometry, meshes[0].material, meshes.length);
    meshes.forEach((m, i) => all.setMatrixAt(i, m.matrixWorld.clone().premultiply(home)));
    all.castShadow = shadows;
    all.receiveShadow = true;
    parent.add(all);
  }
  parts.forEach((part) => part.removeFromParent());
}

const far = (a: Color, b: Color) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);

export interface Frame {
  pose: Pose;
  config: Config;
  /** Extra orbit from dragging, in degrees. */
  spin: number;
  tilt: number;
}

export class Stage {
  readonly renderer: WebGLRenderer;
  readonly camera = new PerspectiveCamera(FOV, 1, 0.08, 40);
  readonly remote = new Remote();
  readonly sky = makeSky();
  /** The pose on screen, always easing towards the requested one. */
  readonly now = {} as Pose;
  slats = 0;

  private scene = new Scene();
  private sun = new DirectionalLight('#fff', 3);
  private fill = new HemisphereLight('#fff', '#888', 1);
  private rim = new DirectionalLight('#a9c1ff', 0);
  private fridgeLight = new PointLight('#e9f6ff', 0, 1.1, 1.6);
  private screenLight = new PointLight('#ffb98f', 0, 2.2, 1.7);
  private warmth = new PointLight('#ff6a2a', 0, 1.8, 1.6);
  private ground = new ShadowMaterial({ transparent: true, color: '#0b0d14' });
  private contact = contactShadow();
  private shutter!: Shutter;
  private mist!: Mist;
  private node: Record<string, Object3D> = {};
  private sides!: Sides;
  private mats!: ReturnType<typeof makeMaterials>;
  private struts: Mesh[] = [];
  private frameColor = new Color(FRAMES.graphite.paint);
  private clothColor = new Color(CLOTHS.charcoal.paint);
  private screenColor = new Color(CLOTHS.charcoal.screen);
  private screenHome = new Vector3();
  private screenAxis = new Vector3();
  /** The remote on its dock: face up, pointing down the chair. */
  private rest = { p: new Vector3(), q: new Quaternion() };
  private docked = new Quaternion().setFromEuler(new Euler(-Math.PI / 2, 0, -Math.PI / 2));
  /** 0 to 1 for each optional part, so that toggles animate. */
  private fitted = { mist: 1, fridge: 1, arm: 1, screen: 1, remote: 1, shutter: 1, heat: 1, sides: 1 };
  private w = 1;
  private h = 1;
  private slow = 0;
  private fast = 0;
  private retries = 2;
  private dpr = 1;
  private resized = false;
  private shadowKey = '';
  /** 0 to 1 while the chair makes its entrance; later moves run at full speed. */
  entrance = 1;
  /** Counts up when the picture has to be drawn again although nothing was asked for. */
  version = 0;
  private time = 0;
  private held = new Vector3();
  private heldQ = new Quaternion();
  private tmp = new Quaternion();
  private spot = new Vector3();
  private want = new Color();
  private pillow = 0;
  private drawerHome = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    const r = this.renderer;
    r.setClearColor(0, 0);
    r.toneMapping = NeutralToneMapping;
    r.toneMappingExposure = 0.95;
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFShadowMap;

    // Shadows are only redrawn when something that casts one has moved.
    r.shadowMap.autoUpdate = false;
    this.lightStudio();
    // Three restores its own resources, but not what was rendered once at the start.
    canvas.addEventListener('webglcontextrestored', () => {
      this.lightStudio();
      this.shadowKey = '';
      this.version++;
    });

    const { sun } = this;
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 5;
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.012;
    Object.assign(sun.shadow.camera, { left: -2.1, right: 2.1, top: 2.1, bottom: -2.1, near: 0.5, far: 12 });
    const floor = new Mesh(new PlaneGeometry(30, 30), this.ground);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.rim.position.set(-3.5, 2.6, -4);
    this.scene.add(sun, sun.target, this.fill, this.rim, floor, this.contact, this.fridgeLight, this.screenLight, this.warmth, this.remote.group);
    sun.target.position.set(0, 0.5, 0);
  }

  private lightStudio() {
    const r = this.renderer;
    const tone = r.toneMapping;
    r.toneMapping = NoToneMapping;
    this.scene.environment = studio(r);
    r.toneMapping = tone;
  }

  async load(url: string, onProgress: (bytes: number) => void) {
    const gltf = await new GLTFLoader().loadAsync(url, (e) => onProgress(e.loaded));
    const root = gltf.scene;
    const mats = (this.mats = makeMaterials());
    mats.Screen_Display.map = filmStill();
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      this.node[o.name] = o;
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      const name = (mesh.material as { name: string }).name as keyof typeof mats;
      mesh.material = mats[name] ?? mats.Frame;
      const glow = name === 'Fridge_LED' || name === 'Screen_Display' || name === 'Slot';
      mesh.castShadow = !glow;
      mesh.receiveShadow = !glow;
    });
    const { node } = this;
    this.scene.add(root);

    const rail = node.Rail.userData as { points: number[]; pitch: number };
    const slat = node.Slat as Mesh;
    const geometry = slat.geometry.clone().scale(0.4, 0.4, 0.4);
    slat.removeFromParent();
    this.shutter = new Shutter(rail.points, rail.pitch, geometry, mats.Slat, mats.Aluminium);
    this.slats = this.shutter.count;
    this.scene.add(this.shutter.group);

    this.sides = new Sides(node.Sides.userData as Opening, mats.Aluminium, mats.Frame);
    this.scene.add(this.sides.group);

    // Gas struts that carry the back, stretched between two points in every frame.
    for (const z of [-0.27, 0.27]) {
      const rod = new Mesh(new CylinderGeometry(0.0075, 0.0075, 1, 14).translate(0, 0.5, 0), mats.Aluminium);
      const sleeve = new Mesh(new CylinderGeometry(0.0125, 0.0125, 1, 16).translate(0, 0.5, 0), mats.Rubber);
      for (const m of [rod, sleeve]) {
        m.position.set(-0.86, 0.36, z);
        m.castShadow = m.receiveShadow = true;
      }
      this.struts.push(rod, sleeve);
    }
    this.scene.add(...this.struts);

    const nozzles = [1, 2, 3, 4, 5, 6].map((i) => node[`Nozzle_${i}`].getWorldPosition(new Vector3()));
    const children = (parent: Object3D, name: RegExp) => parent.children.filter((o) => name.test(o.name));
    instance(node.Mist, children(node.Mist, /^Nozzle_\d+$/), true);
    instance(node.Drawer, children(node.Drawer, /^Can_\d+$/), true);
    this.mist = new Mist(nozzles);
    this.scene.add(this.mist.points);

    node.Fridge_Light.getWorldPosition(this.fridgeLight.position);
    const display = node.Screen_Display as Mesh;
    display.geometry.computeBoundingBox();
    const centre = display.geometry.boundingBox!.getCenter(new Vector3());
    const normal = new Vector3().fromBufferAttribute(display.geometry.getAttribute('normal'), 0);
    this.screenAxis.copy(normal);
    this.screenHome.copy(node.Screen.position);
    this.pillow = node.Headrest.position.x;
    this.drawerHome = node.Drawer.position.z;
    this.screenLight.position.copy(display.localToWorld(centre.clone().addScaledVector(normal, 0.5)));
    this.warmth.position.set(-0.15, 0.78, 0);

    this.resize();
    this.applySize();

    // Build every shader now, while the page is still loading, instead of halfway down.
    const ready = this.renderer.compileAsync(this.scene, this.camera);
    await Promise.race([ready, new Promise((done) => setTimeout(done, 4000))]);
  }

  /** Starts from a step back with the canopy rolled away, and settles into the first pose. */
  enter() {
    this.entrance = 0;
    this.now.dist *= 1.14;
    this.now.az -= 20;
    this.now.shutter = this.now.far = this.now.near = 0;
  }

  resize() {
    this.w = this.canvas.clientWidth || 1;
    this.h = this.canvas.clientHeight || 1;
    this.dpr = this.fullDpr;
    this.resized = true;
  }

  private get fullDpr() {
    return Math.min(window.devicePixelRatio || 1, 2);
  }

  /** Resizing wipes the canvas, so it waits until a frame is about to be drawn. */
  private applySize() {
    if (!this.resized) return;
    this.resized = false;
    this.renderer.setDrawingBufferSize(this.w, this.h, this.dpr);
  }

  get narrow() {
    return this.w / this.h < 0.95;
  }

  /** Drops the resolution a step when the device cannot keep up, and carefully tries again later. */
  private adapt(dt: number) {
    this.slow = dt > 1 / 32 ? this.slow + 1 : Math.max(0, this.slow - 2);
    this.fast = dt < 1 / 50 ? this.fast + 1 : 0;
    const full = this.fullDpr;
    if (this.slow > 45 && this.dpr > 0.9) this.dpr = Math.max(0.85, this.dpr * 0.8);
    else if (this.fast > 300 && this.dpr < full && this.retries > 0) {
      this.retries--;
      this.dpr = Math.min(full, this.dpr * 1.25);
    } else return;
    this.slow = this.fast = 0;
    this.resized = true;
  }

  get size() {
    return `${this.w}x${this.h}`;
  }

  /** Draws one frame. Returns true once nothing is moving any more. */
  render(frame: Frame, dt: number, instant: boolean): boolean {
    this.adapt(dt);
    this.applySize();
    const step = Math.min(dt, 0.05);
    this.entrance = Math.min(1, this.entrance + step / 2.4);
    const pace = lerp(0.2, 1, this.entrance ** 2);
    this.time += instant ? 0 : step;
    const { now, node, fitted } = this;
    const { pose, config } = frame;
    const root = node.Lounger;
    for (const k of Object.keys(pose) as (keyof Pose)[])
      now[k] = instant || now[k] === undefined ? pose[k] : damp(now[k], pose[k], (SLOW.has(k) ? 5 : 7) * pace, step);

    const want = {
      mist: +config.mist, fridge: +config.fridge, remote: +config.remote, shutter: +config.shutter, heat: +config.heat, sides: +config.sides,
      arm: +(config.mount !== 'none'), screen: config.mount === 'screen' ? now.screen : 0,
    };
    for (const k of Object.keys(want) as (keyof typeof want)[])
      fitted[k] = instant || k === 'screen' && want.screen > 0.99 && fitted.screen > 0.99 ? want[k] : damp(fitted[k], want[k], 7, step);

    // --- light
    const sky = skyAt(now.hour, this.sky);
    this.sun.position.copy(sky.sunDir).multiplyScalar(6);
    this.sun.position.y += 0.5;
    this.sun.color.copy(sky.sunColor);
    this.sun.intensity = sky.sunPower;
    this.fill.color.copy(sky.fillSky);
    this.fill.groundColor.copy(sky.fillGround);
    this.fill.intensity = sky.fillPower;
    this.rim.intensity = sky.rim;
    this.scene.environmentIntensity = sky.env * lerp(1, 2, sky.night);
    air.uUp.value.copy(sky.up);
    air.uSide.value.copy(sky.side);
    air.uDown.value.copy(sky.down);
    air.uSun.value.copy(sky.sunColor).multiplyScalar(0.7);
    air.uSunDir.value.copy(sky.sunDir);
    air.uRoof.value = now.shutter * fitted.shutter;
    air.uThrough.value.copy(sky.sunColor).multiplyScalar(sky.sunPower * 0.34);
    this.ground.opacity = sky.shadow;
    (this.contact.material as MeshBasicMaterial).opacity = 0.4 + sky.night * 0.25;

    // --- parts
    this.shutter.set(now.shutter * fitted.shutter);
    node.Shutter_Slot.visible = fitted.shutter > 0.02;
    // The nozzles push out through the beams.
    node.Mist.visible = fitted.mist > 0.01;
    node.Mist.position.y = (1 - fitted.mist) * 0.13;
    this.sides.set(now.far, now.near, fitted.sides);
    node.Wind.rotation.y = this.time * 2.4;

    // The back turns up from flat, the pillow slides out to meet the head, and the struts follow.
    const lean = rad(now.back), c = Math.cos(lean), s = Math.sin(lean);
    node.Back.rotation.z = -lean;
    node.Headrest.position.x = this.pillow - ramp(18, 45, now.back) * 0.085 / root.scale.x;
    const hinge = node.Back.getWorldPosition(this.spot);
    const length = node.Back.userData.length as number;
    air.uBackTurn.value.set(c, -s, 0, s, c, 0, 0, 0, 1);
    air.uBackAt.value.set(hinge.x - (length / 2) * c + 0.066 * s, hinge.y + (length / 2) * s + 0.066 * c, 0);
    this.struts.forEach((m, i) => {
      const x = hinge.x - 0.47 * c - m.position.x, y = hinge.y + 0.47 * s - m.position.y;
      m.rotation.z = Math.atan2(y, x) - Math.PI / 2;
      m.scale.y = Math.hypot(x, y) * (i % 2 ? 0.5 : 1);
      m.visible = now.back > 6;
    });

    // Folded, the tray hangs flat against the base; only the remote is held by its magnet.
    const out = ramp(0, 1, now.tray);
    node.Tray.rotation.x = (1 - out) * rad(91);
    const laid = ramp(0.8, 1, now.tray);
    node.Tray_Items.visible = laid > 0.01;
    node.Tray_Items.scale.setScalar(Math.max(0.001, laid));

    // The front fades in, then the drawer slides out once to show what is inside.
    const lift = fitted.fridge;
    node.Fridge.visible = lift > 0.01;
    (this.mats.Drawer_Front as MeshStandardMaterial).opacity = ramp(0, 0.5, lift);
    const inside = lift > 0.5;
    node.Drawer.children.forEach((o) => (o.visible = inside || o === node.Drawer_Front));
    node.Fridge_Cavity.visible = node.Fridge_LED.visible = node.Fridge_Vent.visible = node.Fridge_Louvres.visible = inside;
    const door = now.door * ramp(0.5, 1, lift);
    node.Drawer.position.z = this.drawerHome + (door * 0.205) / root.scale.x;
    this.fridgeLight.intensity = inside ? door * lerp(0.05, 0.2, sky.night) : 0;

    // The arm grows out of its hinge, and folds up under the roof with the screen on top.
    node.Arm.rotation.z = -rad(78) * ramp(0, 1, now.fold);
    node.Mount.visible = node.Arm_Bracket.visible = node.Arm_Pin.visible = fitted.arm > 0.01;
    node.Mount.scale.y = Math.max(0.001, fitted.arm);
    const shown = fitted.screen;
    node.Screen.visible = shown > 0.01;
    node.Screen.position.copy(this.screenHome).addScaledVector(this.screenAxis, (1 - shown) * 0.55 * (1 - now.fold));
    for (const n of ['Screen_Body', 'Screen_Display']) ((node[n] as Mesh).material as MeshBasicMaterial).opacity = ramp(0.05, 0.8, shown);
    const lit = ramp(0.75, 1, shown);
    ((node.Screen_Display as Mesh).material as MeshBasicMaterial).color.setScalar(lerp(0.02, lerp(0.9, 1, sky.night), lit));
    this.screenLight.intensity = lit * sky.night * 0.5;

    // --- finishes
    const ease = instant ? 1 : 1 - Math.exp(-7 * step);
    this.frameColor.lerp(this.want.set(FRAMES[config.frame].paint), ease);
    let drift = far(this.frameColor, this.want);
    this.clothColor.lerp(this.want.set(CLOTHS[config.cloth].paint), ease);
    drift += far(this.clothColor, this.want);
    this.screenColor.lerp(this.want.set(CLOTHS[config.cloth].screen), ease);
    drift += far(this.screenColor, this.want);
    const { mats } = this;
    mats.Frame.color.copy(this.frameColor);
    mats.Drawer_Front.color.copy(this.frameColor);
    mats.Fabric.color.copy(this.clothColor);
    mats.Fabric.sheenColor.copy(this.clothColor).lerp(this.want.set('#9fb0c4'), 0.35);
    this.sides.tint(this.screenColor);

    heat.value = now.heat * fitted.heat;
    this.warmth.intensity = heat.value * lerp(0.05, 0.5, sky.night);

    // --- camera
    const narrow = this.narrow;
    const aspect = this.w / this.h;
    const pull = Math.max(1, 0.86 / aspect) * (narrow ? now.narrow : Math.max(1, 1.45 / aspect));
    const a = rad(now.az + frame.spin), p = rad(clamp(now.pol + frame.tilt, 25, 88)), d = now.dist * pull;
    const cam = this.camera;
    cam.position.set(now.tx + d * Math.sin(p) * Math.cos(a), now.ty + d * Math.cos(p), now.tz + d * Math.sin(p) * Math.sin(a));
    cam.lookAt(now.tx, now.ty, now.tz);
    cam.aspect = aspect;
    // Squarer windows leave less room beside the copy, so the chair moves further over.
    const aside = now.ox + Math.sign(now.ox) * clamp(1.6 - aspect, 0, 0.3) * 0.16 * (1 - now.held);
    cam.setViewOffset(this.w, this.h, narrow ? 0 : -aside * this.w, narrow ? -now.oy * this.h : 0, this.w, this.h);
    cam.updateMatrixWorld();

    // --- remote: resting on the seat, or held up in front of the camera
    const g = this.remote.group;
    g.visible = fitted.remote > 0.02;
    if (g.visible) {
      const frac = narrow ? 0.48 : Math.min(0.7, 620 / this.h);
      const depth = REMOTE_HEIGHT / (frac * 2 * Math.tan(rad(FOV / 2)));
      const sway = Math.sin(this.time * 0.8) * 0.012;
      this.held.set(narrow ? 0.5 : 0.64, narrow ? -0.47 : -0.02 + sway, 0.5).unproject(cam).sub(cam.position);
      const forward = cam.getWorldDirection(new Vector3());
      this.held.multiplyScalar(depth / this.held.dot(forward)).add(cam.position);
      this.heldQ.copy(cam.quaternion).multiply(this.tmp.setFromEuler(new Euler(-0.1, narrow ? -0.12 : -0.24, narrow ? 0 : -0.035)));
      const t = ramp(0, 1, now.held);
      node.Tray_Dock.getWorldPosition(this.rest.p);
      node.Tray_Dock.getWorldQuaternion(this.rest.q);
      this.rest.p.add(this.spot.set(0, 0.0175, 0).applyQuaternion(this.rest.q));
      this.rest.q.multiply(this.docked);
      g.position.lerpVectors(this.rest.p, this.held, t);
      g.position.y += Math.sin(t * Math.PI) * 0.15 + (1 - fitted.remote) * 0.14;
      g.quaternion.slerpQuaternions(this.rest.q, this.heldQ, t);
      g.scale.setScalar(fitted.remote);
      this.remote.update(step);
    }

    const px = (this.h * this.dpr) / (2 * Math.tan(rad(FOV / 2)));
    this.mist.update(this.time, now.mist * fitted.mist, px, 1 - sky.night * 0.55);

    const casters = [...this.sun.position, now.shutter * fitted.shutter, now.far, now.near, fitted.sides, now.back, now.fold, now.tray, door, lift, fitted.arm, shown, fitted.mist, ...(g.visible ? g.position : [])];
    const key = casters.map((v) => v.toFixed(4)).join();
    if (key !== this.shadowKey) {
      this.shadowKey = key;
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.renderer.render(this.scene, cam);

    if ((this.mist.points.visible && !instant) || drift > 1e-4) return false;
    if (g.visible && (this.remote.busy || (now.held > 0.02 && !instant))) return false;
    for (const k of Object.keys(pose) as (keyof Pose)[]) if (Math.abs(now[k] - pose[k]) > 1e-3) return false;
    for (const k of Object.keys(want) as (keyof typeof want)[]) if (Math.abs(fitted[k] - want[k]) > 1e-3) return false;
    return true;
  }
}
