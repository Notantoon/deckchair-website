import { Color, Matrix3, ShaderChunk, Vector3, type MeshStandardMaterial, type WebGLProgramParametersWithUniforms } from 'three';

/**
 * What every lit finish on the chair has in common, on top of three's own shading:
 *
 * - reflections and ambient light take on the colours of the current sky,
 * - reflections shift across flat panels, as they do near a real light,
 * - corners that light cannot reach go dark: under the backrest, between the
 *   cushions and near the ground.
 *
 * The chair is a few large volumes, so those stand in for a real
 * ambient occlusion pass, at almost no cost.
 */
export const air = {
  uUp: { value: new Color(1, 1, 1) },
  uSide: { value: new Color(1, 1, 1) },
  uDown: { value: new Color(1, 1, 1) },
  uSun: { value: new Color(0, 0, 0) },
  uSunDir: { value: new Vector3(0, 1, 0) },
  /** How far the canopy is closed. */
  uRoof: { value: 0 },
  /** The back cushion: its centre, and the turn from the room to its own axes. */
  uBackAt: { value: new Vector3() },
  uBackTurn: { value: new Matrix3() },
  /** Sunlight coming through the side screens. */
  uThrough: { value: new Color(0, 0, 0) },
};

const HEAD = /* glsl */ `
  uniform vec3 uUp, uSide, uDown, uSun, uSunDir;
  uniform float uRoof;
  uniform vec3 uBackAt;
  uniform mat3 uBackTurn;
  vec3 worldSpot() { return cameraPosition - (vec4(vViewPosition, 0.0) * viewMatrix).xyz; }
  vec3 skyTint(vec3 d) {
    vec3 c = mix(uSide, uUp, smoothstep(0.05, 0.85, d.y));
    c = mix(c, uDown, smoothstep(0.05, -0.5, d.y));
    return c + uSun * pow(max(dot(d, uSunDir), 0.0), 5.0);
  }
  // Light lost to a nearby box, seen from a point with a normal.
  float blocked(vec3 p, vec3 n, vec3 size, float reach) {
    vec3 v = clamp(p, -size, size) - p;
    float d = length(v);
    float near = max(0.0, 1.0 - d / reach);
    return clamp(0.3 + 0.7 * dot(n, v / (d + 1e-4)), 0.0, 1.0) * near * near;
  }
  float openness(vec3 p, vec3 n) {
    float o = 1.0 - 0.75 * blocked(p - vec3(0.372, 0.414, 0.0), n, vec3(0.622, 0.040, 0.378), 0.17);
    o *= 1.0 - 0.85 * blocked(uBackTurn * (p - uBackAt), uBackTurn * n, vec3(0.315, 0.032, 0.355), 0.34);
    // The pocket behind the backrest, once the slats have closed it off.
    o *= 1.0 - 0.92 * min(1.0, uRoof * 2.5) * max(n.y, 0.0) * blocked(p - vec3(-1.0, 0.70, 0.0), n, vec3(0.005, 0.35, 0.39), 0.8);
    o *= mix(0.5, 1.0, smoothstep(-0.02, 0.30, p.y));
    o *= 1.0 - 0.3 * uRoof * max(n.y, 0.0) * smoothstep(1.43, 1.25, p.y);
    return o;
  }
`;

const swap = (text: string, from: string, to: string) => {
  if (!text.includes(from)) console.warn('three.js changed a shader chunk; missing:', from);
  return text.replaceAll(from, to);
};
let environment = ShaderChunk.envmap_physical_pars_fragment;
environment = swap(environment, 'return PI * envMapColor.rgb * envMapIntensity;', 'return PI * envMapColor.rgb * envMapIntensity * skyTint(worldNormal);');
environment = swap(
  environment,
  'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );',
  'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );\nreflectVec = normalize(reflectVec + (worldSpot() - vec3(0.0, 0.6, 0.0)) * 0.3);',
);
environment = swap(environment, 'return envMapColor.rgb * envMapIntensity;', 'return envMapColor.rgb * envMapIntensity * skyTint(reflectVec);');

const shading = (overhead: number) => /* glsl */ `#include <aomap_fragment>
  {
    vec3 facing = transformNormalByInverseViewMatrix(geometryNormal, viewMatrix);
    float open = openness(worldSpot(), facing);
    float ambient = open * mix(1.0, ${overhead.toFixed(2)}, max(facing.y, 0.0));
    reflectedLight.indirectDiffuse *= ambient;
    reflectedLight.indirectSpecular *= ambient;
    reflectedLight.directDiffuse *= mix(1.0, open, 0.5);
    reflectedLight.directSpecular *= open * open;
    #ifdef USE_CLEARCOAT
      clearcoatSpecularIndirect *= open;
      clearcoatSpecularDirect *= open * open;
    #endif
    #ifdef USE_SHEEN
      sheenSpecularIndirect *= open;
    #endif
  }`;

type Patch = (shader: WebGLProgramParametersWithUniforms) => void;

/**
 * Adds the shared shading to a material. `key` must name the patch, if there is one.
 * `overhead` holds back the light from straight above, for pale parts that face the sky.
 */
export function surface<M extends MeshStandardMaterial>(m: M, { shade = true, overhead = 1, key = '', patch }: { shade?: boolean; overhead?: number; key?: string; patch?: Patch } = {}): M {
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, air);
    shader.fragmentShader = shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>', HEAD + environment);
    if (shade) shader.fragmentShader = shader.fragmentShader.replace('#include <aomap_fragment>', shading(overhead));
    patch?.(shader);
  };
  m.customProgramCacheKey = () => `${shade}/${overhead}/${key}`;
  return m;
}
