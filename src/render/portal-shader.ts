import * as THREE from 'three';

export const PORTAL_VIOLET_HEX = 0x9c4dff;
export const PORTAL_CRIMSON_HEX = 0xff4d6d;
/** Aperture center and half-extents match `rift_portal.glb` (`aperture` mesh, `mouth` socket). */
export const PORTAL_APERTURE_CENTER = Object.freeze({ x: 0, y: 0.17 });
export const PORTAL_APERTURE_HALF_EXTENT = Object.freeze({ x: 0.097, y: 0.13 });
export const PORTAL_OCCLUSION_RADIUS = 0.095;
export const SPAWN_PULSE_DECAY_PER_SEC = 1.6;
export const PORTAL_SHADER_NAME = 'table-war-rift-portal';

export interface RiftPortalUniforms {
  readonly uTime: THREE.IUniform<number>;
  readonly uSpawnPulse: THREE.IUniform<number>;
  readonly uIntensity: THREE.IUniform<number>;
  readonly uViolet: THREE.IUniform<THREE.Color>;
  readonly uCrimson: THREE.IUniform<THREE.Color>;
  readonly uCenter: THREE.IUniform<THREE.Vector2>;
  readonly uExtent: THREE.IUniform<THREE.Vector2>;
  readonly [name: string]: THREE.IUniform;
}

export interface RiftPortalMaterialHandle {
  readonly material: THREE.ShaderMaterial;
  readonly uniforms: RiftPortalUniforms;
  setTime(seconds: number): void;
  triggerSpawnPulse(strength?: number): void;
  update(dt: number): void;
  dispose(): void;
}

export const RIFT_PORTAL_VERTEX_SHADER = /* glsl */ `
uniform vec2 uCenter;
varying vec2 vLocal;
varying vec3 vViewObj;

void main() {
  vLocal = position.xy - uCenter;
  vec3 cameraObject = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  vViewObj = cameraObject - position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const RIFT_PORTAL_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform float uSpawnPulse;
uniform float uIntensity;
uniform vec3 uViolet;
uniform vec3 uCrimson;
uniform vec2 uExtent;
varying vec2 vLocal;
varying vec3 vViewObj;

float riftHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float riftNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(riftHash(i), riftHash(i + vec2(1.0, 0.0)), u.x),
    mix(riftHash(i + vec2(0.0, 1.0)), riftHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float riftFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * riftNoise(p);
    p *= 2.03;
    a *= 0.5;
  }
  return v;
}

vec3 vortexLayer(vec2 p, float depth) {
  float r = length(p);
  float ang = atan(p.y, p.x);
  float swirl = ang + (1.6 + depth * 1.4) / (r + 0.25) - uTime * (0.9 + depth * 0.5);
  vec2 q = vec2(cos(swirl), sin(swirl)) * r * 3.0;
  float n = riftFbm(q * 2.4 + vec2(depth * 3.1) + uTime * 0.15);
  float core = smoothstep(0.85, 0.0, r);
  vec3 col = mix(uViolet, uCrimson, clamp(smoothstep(0.35, 0.85, n) * core + core * core * 0.6, 0.0, 1.0));
  return col * (0.3 + n * 0.95);
}

void main() {
  vec2 p = vLocal / uExtent;
  vec3 v = normalize(vViewObj);
  vec2 parallax = v.xy / max(abs(v.z), 0.2);

  vec3 col = vec3(0.0);
  float weightSum = 0.0;
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    float depth = 0.18 + fk * 0.32;
    vec2 pk = (p - parallax * depth * 0.45) * (1.0 + fk * 0.25);
    float w = 1.0 / (1.0 + fk);
    col += vortexLayer(pk, fk) * w;
    weightSum += w;
  }
  col /= weightSum;

  float r = length(p);
  float ang = atan(p.y, p.x) + 3.14159265;
  float runeCoord = ang / 6.2831853 * 18.0;
  float seg = floor(runeCoord);
  float runeLit = step(0.42, riftHash(vec2(seg, floor(uTime * 1.5 + seg * 0.37))));
  float glyph = step(0.3, fract(runeCoord * 3.0)) * step(fract(runeCoord), 0.82);
  float band = smoothstep(0.8, 0.86, r) * (1.0 - smoothstep(0.93, 0.99, r));
  float runeGlow = band * glyph * runeLit * (0.75 + 0.35 * sin(uTime * 6.0 + seg));
  col += mix(uViolet, uCrimson, 0.3) * runeGlow * 1.8;

  float pulse = clamp(uSpawnPulse, 0.0, 1.0);
  col *= uIntensity * (1.0 + pulse * 1.8);
  col += uCrimson * pulse * smoothstep(1.0, 0.0, r) * 0.8;

  float edgeDist = p.y >= 0.0 ? length(p) : max(abs(p.x), max(0.0, (-p.y - 1.12) * 2.0));
  float alpha = 1.0 - smoothstep(0.99, 1.08, edgeDist);
  gl_FragColor = vec4(col, alpha);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Creates the stylized dark-fantasy dimensional rift material for the `aperture` mesh of
 * `rift_portal.glb`: swirling violet/crimson-amber vortex with a 3-layer recessed parallax
 * interior and animated edge runes. The aperture mesh must carry
 * `userData.skipArenaOcclusion = true` so neither the portal-occlusion disk it sits behind nor
 * WebXR depth occlusion from real walls/tables ever clips the rift interior.
 */
export function createRiftPortalMaterial(): RiftPortalMaterialHandle {
  const uniforms: RiftPortalUniforms = {
    uTime: { value: 0 },
    uSpawnPulse: { value: 0 },
    uIntensity: { value: 1.35 },
    uViolet: { value: new THREE.Color(PORTAL_VIOLET_HEX) },
    uCrimson: { value: new THREE.Color(PORTAL_CRIMSON_HEX) },
    uCenter: {
      value: new THREE.Vector2(PORTAL_APERTURE_CENTER.x, PORTAL_APERTURE_CENTER.y),
    },
    uExtent: {
      value: new THREE.Vector2(PORTAL_APERTURE_HALF_EXTENT.x, PORTAL_APERTURE_HALF_EXTENT.y),
    },
  };

  const material = new THREE.ShaderMaterial({
    name: PORTAL_SHADER_NAME,
    uniforms,
    vertexShader: RIFT_PORTAL_VERTEX_SHADER,
    fragmentShader: RIFT_PORTAL_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  return {
    material,
    uniforms,
    setTime(seconds: number): void {
      if (Number.isFinite(seconds)) uniforms.uTime.value = seconds;
    },
    triggerSpawnPulse(strength = 1): void {
      const s = Number.isFinite(strength) ? Math.max(0, Math.min(1, strength)) : 1;
      uniforms.uSpawnPulse.value = Math.max(uniforms.uSpawnPulse.value, s);
    },
    update(dt: number): void {
      if (!Number.isFinite(dt) || dt <= 0) return;
      uniforms.uTime.value += dt;
      if (uniforms.uSpawnPulse.value > 0) {
        uniforms.uSpawnPulse.value = Math.max(
          0,
          uniforms.uSpawnPulse.value - dt * SPAWN_PULSE_DECAY_PER_SEC,
        );
      }
    },
    dispose(): void {
      material.dispose();
    },
  };
}

/** Prepares a promoted aperture mesh so it bypasses portal and depth occlusion masking. */
export function bindRiftApertureMesh(
  aperture: THREE.Mesh,
  handle: RiftPortalMaterialHandle,
): THREE.Mesh {
  aperture.material = handle.material;
  aperture.userData.skipArenaOcclusion = true;
  aperture.castShadow = false;
  aperture.receiveShadow = false;
  aperture.renderOrder = 2;
  return aperture;
}
