import {
  BoxGeometry, CanvasTexture, Color, DirectionalLight, Euler, HemisphereLight, MathUtils, Mesh,
  MeshBasicMaterial, NeutralToneMapping, NoToneMapping, PCFShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator, PointLight, Quaternion,
  Raycaster, Scene, ShadowMaterial, Vector3, WebGLRenderer, BackSide, Group, type Object3D,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Config } from '../config';
import { clamp, damp, lerp, ramp } from '../math';
import type { Pose } from '../story';
import { filmStill } from './display';
import { heat, makeMaterials } from './materials';
import { Mist } from './mist';
import { Remote, REMOTE_HEIGHT } from './remote';
import { Shutter } from './shutter';
import { makeSky, skyAt } from './sky';

const FOV = 28;
const rad = MathUtils.degToRad;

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
  private mountPivot = new Group();
  private screenHome = new Vector3();
  private screenAxis = new Vector3();
  private rest = { p: new Vector3(0.42, 0.5, 0.2), q: new Quaternion().setFromEuler(new Euler(-Math.PI / 2, 0, 0.35)) };
  /** 0 to 1 for each optional part, so that toggles animate. */
  private fitted = { mist: 1, fridge: 1, arm: 1, screen: 1, remote: 1, shutter: 1, heat: 1 };
  private w = 1;
  private h = 1;
  private slow = 0;
  private dpr = 1;
  private time = 0;
  private held = new Vector3();
  private heldQ = new Quaternion();
  private tmp = new Quaternion();

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    const r = this.renderer;
    r.setClearColor(0, 0);
    r.toneMapping = NeutralToneMapping;
    r.toneMappingExposure = 0.95;
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFShadowMap;

    const tone = r.toneMapping;
    r.toneMapping = NoToneMapping;
    this.scene.environment = studio(r);
    r.toneMapping = tone;

    const { sun } = this;
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 5;
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.012;
    Object.assign(sun.shadow.camera, { left: -1.9, right: 1.9, top: 1.9, bottom: -1.9, near: 0.5, far: 12 });
    const floor = new Mesh(new PlaneGeometry(30, 30), this.ground);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.rim.position.set(-3.5, 2.6, -4);
    this.scene.add(sun, sun.target, this.fill, this.rim, floor, this.contact, this.fridgeLight, this.screenLight, this.warmth, this.remote.group);
    sun.target.position.set(0, 0.5, 0);
  }

  async load(url: string) {
    const gltf = await new GLTFLoader().loadAsync(url);
    const root = gltf.scene;
    const mats = makeMaterials();
    mats.Screen_Display.map = filmStill();
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      this.node[o.name] = o;
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      const name = (mesh.material as { name: string }).name as keyof typeof mats;
      mesh.material = mats[name] ?? mats.Frame;
      const glow = name === 'Fridge_LED' || name === 'Screen_Display' || name === 'Fridge_Glass';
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

    const nozzles = [1, 2, 3, 4, 5, 6].map((i) => node[`Nozzle_${i}`].getWorldPosition(new Vector3()));
    this.mist = new Mist(nozzles);
    this.scene.add(this.mist.points);

    node.Fridge_Light.getWorldPosition(this.fridgeLight.position);
    const display = node.Screen_Display as Mesh;
    display.geometry.computeBoundingBox();
    const centre = display.geometry.boundingBox!.getCenter(new Vector3());
    const normal = new Vector3().fromBufferAttribute(display.geometry.getAttribute('normal'), 0);
    this.screenAxis.copy(normal);
    this.screenHome.copy(node.Screen.position);
    this.screenLight.position.copy(display.localToWorld(centre.clone().addScaledVector(normal, 0.5)));
    this.warmth.position.set(-0.2, 0.72, 0);

    // The arm grows out of the front beam.
    const beamY = 2.85;
    this.mountPivot.position.y = beamY;
    node.Mount.parent!.add(this.mountPivot);
    this.mountPivot.add(node.Mount);
    node.Mount.position.y = -beamY;

    // Lay the remote on the seat cushion.
    const ray = new Raycaster(new Vector3(this.rest.p.x, 2, this.rest.p.z), new Vector3(0, -1, 0));
    const hit = ray.intersectObject(node.Cushion_Seat)[0];
    if (hit) this.rest.p.y = hit.point.y + 0.019;
    this.resize();
  }

  resize() {
    this.w = this.canvas.clientWidth;
    this.h = this.canvas.clientHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.w, this.h, false);
  }

  get narrow() {
    return this.w / this.h < 0.95;
  }

  /** Drop the resolution a step if the device cannot keep up. */
  private adapt(dt: number) {
    this.slow = dt > 1 / 32 ? this.slow + 1 : Math.max(0, this.slow - 2);
    if (this.slow > 50 && this.dpr > 0.9) {
      this.dpr = Math.max(0.85, this.dpr * 0.8);
      this.renderer.setPixelRatio(this.dpr);
      this.slow = 0;
    }
  }

  get size() {
    return `${this.w}x${this.h}`;
  }

  /** Draws one frame. Returns true once nothing is moving any more. */
  render(frame: Frame, dt: number, instant: boolean): boolean {
    this.adapt(dt);
    const step = Math.min(dt, 0.05);
    this.time += instant ? 0 : step;
    const { now, node, fitted } = this;
    const { pose, config } = frame;
    for (const k of Object.keys(pose) as (keyof Pose)[])
      now[k] = instant || now[k] === undefined ? pose[k] : damp(now[k], pose[k], k === 'shutter' || k === 'heat' || k === 'door' ? 5 : 7, step);

    const want = {
      mist: +config.mist, fridge: +config.fridge, remote: +config.remote, shutter: +config.shutter, heat: +config.heat,
      arm: +(config.mount !== 'none'), screen: config.mount === 'screen' ? now.screen : 0,
    };
    for (const k of Object.keys(want) as (keyof typeof want)[])
      fitted[k] = instant || k === 'screen' && want.screen > 0.99 && fitted.screen > 0.99 ? want[k] : damp(fitted[k], want[k], 7, step);

    // --- light
    const sky = skyAt(now.hour, this.sky);
    const az = rad(sky.sunAz), el = rad(sky.sunEl);
    this.sun.position.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)).multiplyScalar(6);
    this.sun.position.y += 0.5;
    this.sun.color.copy(sky.sunColor);
    this.sun.intensity = sky.sunPower;
    this.fill.color.copy(sky.fillSky);
    this.fill.groundColor.copy(sky.fillGround);
    this.fill.intensity = sky.fillPower;
    this.rim.intensity = sky.rim;
    this.scene.environmentIntensity = sky.env;
    this.ground.opacity = sky.shadow;
    (this.contact.material as MeshBasicMaterial).opacity = 0.4 + sky.night * 0.25;

    // --- parts
    this.shutter.set(now.shutter * fitted.shutter);
    node.Shutter_Slot.visible = fitted.shutter > 0.02;
    node.Mist.visible = fitted.mist > 0.02;
    node.Mist.scale.setScalar(1);
    node.Fridge.visible = fitted.fridge > 0.5;
    node.Fridge_Cover.visible = !node.Fridge.visible;
    // Fitting the fridge swings the door once, to show what is inside.
    const flourish = fitted.fridge < 0.995 ? Math.sin(clamp((fitted.fridge - 0.5) * 2) * Math.PI) * 0.5 : 0;
    node.Fridge_Door.rotation.y = rad(104) * Math.max(now.door, flourish);
    this.fridgeLight.intensity = node.Fridge.visible ? lerp(0.16, 0.42, Math.max(now.door, sky.night)) : 0;
    this.mountPivot.visible = fitted.arm > 0.01;
    this.mountPivot.scale.y = Math.max(0.001, fitted.arm);
    const shown = fitted.screen;
    node.Screen.visible = shown > 0.01;
    node.Screen.position.copy(this.screenHome).addScaledVector(this.screenAxis, (1 - shown) * 0.55);
    node.Screen.scale.setScalar(1);
    for (const n of ['Screen_Body', 'Screen_Display']) {
      const m = (node[n] as Mesh).material as MeshBasicMaterial;
      const see = shown < 0.99;
      if (m.transparent !== see) {
        m.transparent = see;
        m.needsUpdate = true;
      }
      m.opacity = ramp(0.05, 0.8, shown);
    }
    const lit = ramp(0.75, 1, shown);
    ((node.Screen_Display as Mesh).material as MeshBasicMaterial).color.setScalar(lerp(0.02, lerp(0.9, 1, sky.night), lit));
    this.screenLight.intensity = lit * sky.night * 0.5;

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
      g.position.lerpVectors(this.rest.p, this.held, t);
      g.position.y += Math.sin(t * Math.PI) * 0.15;
      g.quaternion.slerpQuaternions(this.rest.q, this.heldQ, t);
      g.scale.setScalar(fitted.remote);
      this.remote.update(step);
    }

    const px = (this.h * this.dpr) / (2 * Math.tan(rad(FOV / 2)));
    this.mist.update(this.time, now.mist * fitted.mist, px, 1 - sky.night * 0.55);

    this.renderer.render(this.scene, cam);

    if (this.mist.points.visible && !instant) return false;
    if (g.visible && (this.remote.busy || (now.held > 0.02 && !instant))) return false;
    for (const k of Object.keys(pose) as (keyof Pose)[]) if (Math.abs(now[k] - pose[k]) > 1e-3) return false;
    for (const k of Object.keys(want) as (keyof typeof want)[]) if (Math.abs(fitted[k] - want[k]) > 1e-3) return false;
    return true;
  }
}
