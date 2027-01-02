import { CanvasTexture, Color, DataTexture, LinearMipmapLinearFilter, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, RepeatWrapping, RGBAFormat, ShaderChunk, SRGBColorSpace, Vector2, type Material } from 'three';
import { surface } from './surface';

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

/** Yarns of slightly different greys, as in a heathered outdoor cloth. */
function heather(size = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = '#dcdcdc';
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 9000; i++) {
    const v = Math.random() < 0.5 ? 255 : 150;
    g.fillStyle = `rgb(${v} ${v} ${v} / ${0.08 + Math.random() * 0.24})`;
    const long = 10 + Math.random() * 46, x = Math.random() * size, y = Math.random() * size;
    const [w, h] = i % 2 ? [long, 1.6] : [1.6, long];
    // Drawn again across the edges, so that the pattern tiles.
    for (const ox of [0, -size]) for (const oy of [0, -size]) g.fillRect(x + ox, y + oy, w, h);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.anisotropy = 8;
  tex.repeat.set(2.6, 2.6);
  return tex;
}

/** Shared by both cushions, so one value warms the whole mattress. */
export const heat = { value: 0 };

function fabric() {
  const m = new MeshPhysicalMaterial({
    color: '#30353d', map: heather(), roughness: 0.95, sheen: 0.3, sheenColor: new Color('#6f7b8a'), sheenRoughness: 0.6,
    normalMap: weave(), normalScale: new Vector2(0.75, 0.75),
  });
  return surface(m, { key: 'fabric', patch(shader) {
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
      // Threads thinner than a pixel would shimmer, so the weave fades out with distance.
      .replace('#include <normal_fragment_maps>', ShaderChunk.normal_fragment_maps.replace(
        'mapN.xy *= normalScale;',
        `vec2 thread = fwidth(vNormalMapUv);
         mapN.xy *= normalScale * smoothstep(0.075, 0.03, max(thread.x, thread.y));`,
      ))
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
  } });
}

/** Oiled teak, its grain running along the chair. */
function teak() {
  const m = new MeshStandardMaterial({ color: '#a86f3d', roughness: 0.55 });
  return surface(m, { key: 'teak', patch(shader) {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', /* glsl */ `#include <map_fragment>
      vec3 grain = worldSpot();
      float plank = floor((grain.z + grain.y) / 0.0384);
      float wave = sin(grain.x * 9.0 + plank * 4.1) * 0.9 + sin(grain.x * 23.0 + plank * 9.7) * 0.3;
      float ring = sin((grain.z + grain.y) * 620.0 + wave * 3.0) * 0.5 + 0.5;
      diffuseColor.rgb *= (0.80 + 0.12 * fract(plank * 0.37)) + 0.22 * ring;`);
  } });
}

export function makeMaterials() {
  const painted = { color: '#23262b', roughness: 0.46, metalness: 0.2, clearcoat: 0.35, clearcoatRoughness: 0.38 };
  return {
    Frame: surface(new MeshPhysicalMaterial(painted)),
    /** Fades in when the fridge is added. */
    Drawer_Front: surface(new MeshPhysicalMaterial({ ...painted, transparent: true })),
    Fabric: fabric(),
// Vertex colours in the model darken the joints between slats and the recesses of the lids.
    Slat: surface(new MeshStandardMaterial({ color: '#b2b7ba', roughness: 0.5, metalness: 0.15, vertexColors: true }), { overhead: 0.4 }),
    Fridge_Liner: surface(new MeshStandardMaterial({ color: '#aab4b8', roughness: 0.45 })),
    Fridge_LED: new MeshBasicMaterial({ color: '#f4fbff' }),
    Can_Red: surface(new MeshPhysicalMaterial({ color: '#c81603', roughness: 0.3, metalness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.15 })),
    Can_Lid: surface(new MeshStandardMaterial({ color: '#d3d6da', roughness: 0.27, metalness: 0.85, vertexColors: true })),
    Aluminium: surface(new MeshStandardMaterial({ color: '#c9ccd0', roughness: 0.32, metalness: 0.9 })),
    Screen_Body: surface(new MeshStandardMaterial({ color: '#121316', roughness: 0.4, metalness: 0.2, transparent: true })),
    Screen_Display: new MeshBasicMaterial({ color: '#ffffff', toneMapped: false, transparent: true }),
    Teak: teak(),
    Rubber: surface(new MeshStandardMaterial({ color: '#1d1f22', roughness: 0.7 })),
    Button_Red: surface(new MeshStandardMaterial({ color: '#d61c05', roughness: 0.4 })),
    Slot: new MeshBasicMaterial({ color: '#050506' }),
  } satisfies Record<string, Material>;
}
