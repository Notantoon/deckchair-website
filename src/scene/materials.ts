import { Color, DataTexture, LinearMipmapLinearFilter, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, RepeatWrapping, RGBAFormat, Vector2, type Material } from 'three';

/** A tileable plain weave, eight threads each way, as a normal map. */
function weave(size = 128, threads = 8) {
  const cell = size / threads;
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const over = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0;
      const u = ((x % cell) + 0.5) / cell, v = ((y % cell) + 0.5) / cell;
      const across = over ? v : u, along = over ? u : v;
      h[y * size + x] = Math.sqrt(Math.sin(Math.PI * across)) * (0.55 + 0.45 * Math.sin(Math.PI * along));
    }
  const data = new Uint8Array(size * size * 4);
  const s = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const nx = (s(x - 1, y) - s(x + 1, y)) * 2.2, ny = (s(x, y - 1) - s(x, y + 1)) * 2.2;
      const l = Math.hypot(nx, ny, 1);
      data.set([(nx / l) * 127 + 128, (ny / l) * 127 + 128, (1 / l) * 127 + 128, 255], (y * size + x) * 4);
    }
  const tex = new DataTexture(data, size, size, RGBAFormat);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.repeat.set(52, 52); // UVs are in metres: threads of about 2.4 mm
  tex.needsUpdate = true;
  return tex;
}

/** Shared by both cushions, so one value warms the whole mattress. */
export const heat = { value: 0 };

function fabric() {
  const m = new MeshPhysicalMaterial({
    color: '#2a2e35', roughness: 0.95, sheen: 0.3, sheenColor: new Color('#6f7b8a'), sheenRoughness: 0.6,
    normalMap: weave(), normalScale: new Vector2(0.75, 0.75),
  });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uHeat = heat;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vCloth;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvCloth = vec2(uv.x, 1.0 - uv.y); // glTF stores V upside down');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec2 vCloth;
        uniform float uHeat;
        // Distance to one long heating element, folded back and forth along the cushion.
        float coil(vec2 p) {
          const float gap = 0.105;
          const float half_l = 0.60;
          if (abs(p.x) < half_l) return abs(p.y - (floor(p.y / gap) + 0.5) * gap);
          float mid = p.x > 0.0 ? (2.0 * floor(p.y / (2.0 * gap)) + 1.0) * gap : 2.0 * floor(p.y / (2.0 * gap) + 0.5) * gap;
          return abs(length(vec2(abs(p.x) - half_l, p.y - mid)) - gap * 0.5);
        }`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
        if (uHeat > 0.001) {
          float d = coil(vCloth);
          // Seen through cloth and padding, so there is no crisp wire, only its glow.
          float wire = exp(-d * d / 0.00022);
          float halo = exp(-d * d / 0.0016);
          float inside = smoothstep(0.475, 0.36, abs(vCloth.y)) * smoothstep(0.76, 0.62, abs(vCloth.x));
          // The warmth soaks outwards from the middle.
          float soak = smoothstep(0.0, 0.35, uHeat * 1.35 - length(vCloth * vec2(0.8, 1.2)));
          vec3 ember = mix(vec3(0.50, 0.040, 0.008), vec3(0.95, 0.20, 0.035), wire * uHeat);
          totalEmissiveRadiance += ember * (0.16 + halo * 0.34 + wire * 0.26) * inside * soak * uHeat;
        }`);
  };
  return m;
}

export function makeMaterials() {
  const frame = new MeshPhysicalMaterial({ color: '#1c1e22', roughness: 0.5, metalness: 0.25, clearcoat: 0.22, clearcoatRoughness: 0.45 });
  const all = {
    Frame: frame,
    Fabric: fabric(),
    Slat: new MeshStandardMaterial({ color: '#dddcd6', roughness: 0.42, metalness: 0.25 }),
    Fridge_Liner: new MeshStandardMaterial({ color: '#9da8ad', roughness: 0.5 }),
    Fridge_LED: new MeshBasicMaterial({ color: '#f4fbff' }),
    Fridge_Glass: new MeshPhysicalMaterial({ color: '#0d1214', roughness: 0.04, metalness: 0, transparent: true, opacity: 0.07, envMapIntensity: 0.7 }),
    Can_Red: new MeshPhysicalMaterial({ color: '#d61c05', roughness: 0.34, metalness: 0.35, clearcoat: 0.5, clearcoatRoughness: 0.2 }),
    Aluminium: new MeshStandardMaterial({ color: '#c9ccd0', roughness: 0.32, metalness: 0.9 }),
    Screen_Body: new MeshStandardMaterial({ color: '#0f1012', roughness: 0.42, metalness: 0.2 }),
    Screen_Display: new MeshBasicMaterial({ color: '#ffffff', toneMapped: false }),
    Slot: new MeshBasicMaterial({ color: '#050506' }),
  } satisfies Record<string, Material>;
  return all;
}
export type Materials = ReturnType<typeof makeMaterials>;
