import { BufferAttribute, BufferGeometry, NormalBlending, Points, ShaderMaterial, type Vector3 } from 'three';

const PER_NOZZLE = 420;

/** Fine spray falling from the roof nozzles. Each droplet loops on the GPU. */
export class Mist {
  readonly points: Points;
  private mat: ShaderMaterial;

  constructor(nozzles: Vector3[]) {
    const n = nozzles.length * PER_NOZZLE;
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      nozzles[i % nozzles.length].toArray(pos, i * 3);
      for (let k = 0; k < 4; k++) seed[i * 4 + k] = Math.random();
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('seed', new BufferAttribute(seed, 4));
    this.mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      uniforms: { time: { value: 0 }, amount: { value: 0 }, scale: { value: 1 }, light: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec4 seed;
        uniform float time, amount, scale;
        varying float vAlpha;
        void main() {
          float life = 1.7 + seed.x * 1.9;
          float age = fract(time / life + seed.y);
          float t = age * life;
          bool haze = seed.z < 0.42;
          // Out fast, then slowed by the air until it only drifts.
          float reach = (1.0 - exp(-t * 1.7)) * (haze ? 0.52 : 0.70);
          float ang = seed.w * 6.2831;
          float cone = 0.42 * sqrt(fract(seed.x * 17.3));
          vec3 dir = normalize(vec3(cos(ang) * cone, -1.0, sin(ang) * cone - sign(position.z) * 0.36));
          vec3 p = position + vec3(0.0, -0.035, 0.0) + dir * reach;
          float sway = t * 0.055;
          p += sway * vec3(sin(time * 0.7 + seed.w * 9.0), -0.9 * seed.x, cos(time * 0.55 + seed.y * 9.0));
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float size = haze ? mix(0.05, 0.34, age) : mix(0.004, 0.011, seed.x);
          gl_PointSize = max(1.0, size * scale / -mv.z);
          gl_Position = projectionMatrix * mv;
          float fade = smoothstep(0.0, 0.06, age) * pow(1.0 - age, 1.4);
          vAlpha = fade * (haze ? 0.075 : 0.7) * step(fract(seed.w * 7.7 + seed.y), amount) * min(1.0, amount * 1.6);
          if (vAlpha < 0.002) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float light;
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = vAlpha * pow(max(0.0, 1.0 - d), 1.5);
          gl_FragColor = vec4(mix(vec3(0.62, 0.70, 0.86), vec3(1.0), light), a);
        }`,
    });
    this.points = new Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  update(time: number, amount: number, pixelsPerUnit: number, light: number) {
    const u = this.mat.uniforms;
    u.time.value = time;
    u.amount.value = amount;
    u.scale.value = pixelsPerUnit;
    u.light.value = light;
    this.points.visible = amount > 0.01;
  }
}
