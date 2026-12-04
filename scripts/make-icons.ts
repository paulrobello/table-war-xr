import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const projectRoot = resolve(import.meta.dirname, '..');
const iconsDir = join(projectRoot, 'public', 'icons');

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i] ?? 0;
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  const crcInput = out.subarray(4, 8 + data.length);
  view.setUint32(8 + data.length, crc32(crcInput), false);
  return out;
}

export function encodePngRgba(width: number, height: number, rgba: Uint8Array): Uint8Array {
  if (rgba.length !== width * height * 4) {
    throw new Error(`Expected ${width * height * 4} RGBA bytes, received ${rgba.length}`);
  }
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter: None
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }

  const compressed = new Uint8Array(deflateSync(raw, { level: 9 }));
  const ihdrChunk = makeChunk('IHDR', ihdr);
  const idatChunk = makeChunk('IDAT', compressed);
  const iendChunk = makeChunk('IEND', new Uint8Array(0));

  const total = PNG_SIGNATURE.length + ihdrChunk.length + idatChunk.length + iendChunk.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of [PNG_SIGNATURE, ihdrChunk, idatChunk, iendChunk]) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function blendOver(dst: Rgba, src: Rgba): Rgba {
  const sa = clamp01(src.a);
  const da = clamp01(dst.a);
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: (src.r * sa + dst.r * da * (1 - sa)) / outA,
    g: (src.g * sa + dst.g * da * (1 - sa)) / outA,
    b: (src.b * sa + dst.b * da * (1 - sa)) / outA,
    a: outA,
  };
}

function sdRoundedBox(
  px: number,
  py: number,
  halfW: number,
  halfH: number,
  radius: number,
): number {
  const dx = Math.abs(px) - (halfW - radius);
  const dy = Math.abs(py) - (halfH - radius);
  const outDist = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inDist = Math.min(Math.max(dx, dy), 0);
  return outDist + inDist - radius;
}

function sdBox(
  px: number,
  py: number,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
): number {
  const dx = Math.abs(px - cx) - halfW;
  const dy = Math.abs(py - cy) - halfH;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0);
}

/** Smooth heraldic shield centered at (0, 0) within normalized coordinates. */
function sdShield(x: number, y: number): number {
  // Top spans y = -0.34, point reaches y = +0.36; max half-width ~ 0.285.
  if (y < -0.34) {
    const dx = Math.max(Math.abs(x) - 0.275, 0);
    return Math.hypot(dx, -0.34 - y);
  }
  if (y > 0.36) {
    return Math.hypot(x, y - 0.36);
  }
  const t = clamp01((y + 0.34) / 0.7);
  // Wide shoulders narrowing smoothly to a gothic point.
  const halfWidth =
    t < 0.38 ? 0.275 - 0.015 * (t / 0.38) ** 2 : 0.26 * Math.max(0, 1 - (t - 0.38) / 0.62) ** 0.72;
  const horizontal = Math.abs(x) - halfWidth;
  const topDist = -0.34 - y;
  const bottomDist = y - 0.36;
  return Math.max(horizontal, topDist, bottomDist);
}

function sampleIconPixel(u: number, v: number, maskable: boolean, pixelSize: number): Rgba {
  const aa = pixelSize * 1.1;

  // Tile background
  const tileRadius = maskable ? 0 : 0.21;
  const tileDist = sdRoundedBox(u - 0.5, v - 0.5, 0.5, 0.5, tileRadius);
  const tileAlpha = maskable ? 1 : clamp01(0.5 - tileDist / aa);
  if (tileAlpha <= 0) return { r: 0, g: 0, b: 0, a: 0 };

  const rad = clamp01(Math.hypot(u - 0.5, v - 0.38) / 0.78);
  let color: Rgba = {
    r: mix(44, 18, rad),
    g: mix(30, 14, rad),
    b: mix(56, 22, rad),
    a: tileAlpha,
  };

  // Subtle top sheen and inner frame line on standard icons.
  if (!maskable) {
    const borderBand = 1 - clamp01(Math.abs(tileDist + pixelSize * 1.8) / (pixelSize * 1.4));
    if (borderBand > 0) {
      color = blendOver(color, { r: 227, g: 190, b: 122, a: borderBand * 0.22 * tileAlpha });
    }
  }

  // Scale emblem inside safe-zone for maskable icon (80% circle diameter -> 0.62 emblem scale).
  const emblemScale = maskable ? 0.64 : 0.92;
  const ex = (u - 0.5) / emblemScale;
  const ey = (v - 0.5) / emblemScale;
  const eaa = aa / emblemScale;

  // Outer drop shadow behind shield
  const shadowDist = sdShield(ex, ey - 0.025);
  const shadowAlpha = clamp01(0.5 - shadowDist / (eaa * 4.5));
  if (shadowAlpha > 0) {
    color = blendOver(color, { r: 6, g: 4, b: 9, a: shadowAlpha * 0.55 * tileAlpha });
  }

  // Shield gold rim
  const shieldDist = sdShield(ex, ey);
  const rimAlpha = clamp01(0.5 - shieldDist / eaa);
  if (rimAlpha > 0) {
    const shade = clamp01((ey + 0.34) / 0.7);
    const bevel = clamp01(1 - (ex + 0.28) / 0.56) * 0.25;
    color = blendOver(color, {
      r: mix(227, 134, shade) + bevel * 24,
      g: mix(190, 96, shade) + bevel * 18,
      b: mix(122, 48, shade) + bevel * 10,
      a: rimAlpha * tileAlpha,
    });
  }

  // Shield inner field
  const innerDist = sdShield(ex * 1.12, (ey - 0.005) * 1.11);
  const innerAlpha = clamp01(0.5 - innerDist / eaa);
  if (innerAlpha > 0) {
    const vert = clamp01((ey + 0.31) / 0.62);
    // Split crimson war-banner accent vs dark slate iron
    const crestSplit = clamp01(0.5 - (ex - ey * 0.12) / (eaa * 2));
    const baseR = mix(34, 21, vert);
    const baseG = mix(24, 15, vert);
    const baseB = mix(44, 30, vert);
    const crimsonBoost = crestSplit * 0.45;
    color = blendOver(color, {
      r: mix(baseR, 94, crimsonBoost),
      g: mix(baseG, 25, crimsonBoost),
      b: mix(baseB, 38, crimsonBoost),
      a: innerAlpha * tileAlpha,
    });
  }

  // Crenellated Keep silhouette cleanly framed inside the shield
  const towerBody = sdBox(ex, ey, 0, -0.005, 0.115, 0.135);
  const towerBase = sdBox(ex, ey, 0, 0.115, 0.132, 0.035);
  const battlementBar = sdBox(ex, ey, 0, -0.14, 0.132, 0.025);
  const merlonL = sdBox(ex, ey, -0.094, -0.185, 0.036, 0.028);
  const merlonC = sdBox(ex, ey, 0, -0.193, 0.038, 0.036);
  const merlonR = sdBox(ex, ey, 0.094, -0.185, 0.036, 0.028);
  const keepDist = Math.min(towerBody, towerBase, battlementBar, merlonL, merlonC, merlonR);
  const keepAlpha = clamp01(0.5 - keepDist / eaa);
  if (keepAlpha > 0) {
    const light = clamp01(0.65 - ex * 1.5 - ey * 0.5);
    color = blendOver(color, {
      r: mix(44, 92, light),
      g: mix(36, 78, light),
      b: mix(56, 106, light),
      a: keepAlpha * tileAlpha,
    });
  }

  // Keep gold keystone trim / parapet band
  const trimDist = sdBox(ex, ey, 0, -0.12, 0.132, 0.01);
  const trimAlpha = clamp01(0.5 - trimDist / eaa);
  if (trimAlpha > 0) {
    color = blendOver(color, { r: 222, g: 182, b: 112, a: trimAlpha * tileAlpha });
  }

  // Glowing keep gate arch
  const gateRect = sdBox(ex, ey, 0, 0.09, 0.048, 0.058);
  const gateArch = Math.hypot(ex, ey - 0.035) - 0.048;
  const gateDist = Math.min(gateRect, gateArch);
  const gateAlpha = clamp01(0.5 - gateDist / eaa);
  if (gateAlpha > 0) {
    const core = clamp01(1 - Math.hypot(ex, ey - 0.085) / 0.08);
    color = blendOver(color, {
      r: mix(212, 255, core),
      g: mix(68, 184, core),
      b: mix(46, 82, core),
      a: gateAlpha * tileAlpha,
    });
  }

  return color;
}

export function renderIconPng(size: number, maskable: boolean): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  const subSamples = 2;
  const pixelSize = 1 / size;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < subSamples; sy += 1) {
        for (let sx = 0; sx < subSamples; sx += 1) {
          const u = (x + (sx + 0.5) / subSamples) / size;
          const v = (y + (sy + 0.5) / subSamples) / size;
          const sample = sampleIconPixel(u, v, maskable, pixelSize);
          r += sample.r * sample.a;
          g += sample.g * sample.a;
          b += sample.b * sample.a;
          a += sample.a;
        }
      }
      const n = subSamples * subSamples;
      const avgA = a / n;
      const idx = (y * size + x) * 4;
      if (avgA > 0) {
        rgba[idx] = Math.round(r / a);
        rgba[idx + 1] = Math.round(g / a);
        rgba[idx + 2] = Math.round(b / a);
        rgba[idx + 3] = Math.round(clamp01(avgA) * 255);
      }
    }
  }
  return encodePngRgba(size, size, rgba);
}

export function renderIconSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <title>Table War XR</title>
  <defs>
    <radialGradient id="bg" cx="50%" cy="38%" r="72%">
      <stop offset="0%" stop-color="#2c1e38"/>
      <stop offset="55%" stop-color="#1c1522"/>
      <stop offset="100%" stop-color="#120e16"/>
    </radialGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="0.4" y2="1">
      <stop offset="0%" stop-color="#e3be7a"/>
      <stop offset="100%" stop-color="#866030"/>
    </linearGradient>
    <linearGradient id="field" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#4e1a28"/>
      <stop offset="55%" stop-color="#21182c"/>
      <stop offset="100%" stop-color="#140f1b"/>
    </linearGradient>
    <linearGradient id="stone" x1="0" y1="0" x2="1" y2="0.6">
      <stop offset="0%" stop-color="#5a4d68"/>
      <stop offset="100%" stop-color="#2a2235"/>
    </linearGradient>
    <radialGradient id="ember" cx="50%" cy="55%" r="60%">
      <stop offset="0%" stop-color="#ffb852"/>
      <stop offset="65%" stop-color="#e35133"/>
      <stop offset="100%" stop-color="#7a1b1f"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="108" fill="url(#bg)"/>
  <rect x="4" y="4" width="504" height="504" rx="104" fill="none" stroke="#e3be7a" stroke-opacity="0.22" stroke-width="4"/>
  <path d="M126 96 H386 V240 C386 334 318 398 256 426 C194 398 126 334 126 240 Z" fill="url(#gold)"/>
  <path d="M144 114 H368 V240 C368 320 308 377 256 404 C204 377 144 320 144 240 Z" fill="url(#field)"/>
  <path d="M194 166 H222 V184 H240 V158 H272 V184 H290 V166 H318 V204 H308 V298 H318 V328 H194 V298 H204 V204 H194 Z" fill="url(#stone)"/>
  <rect x="194" y="200" width="124" height="9" fill="#deb670"/>
  <path d="M232 328 V282 A24 24 0 0 1 280 282 V328 Z" fill="url(#ember)"/>
</svg>
`;
}

export function generateIcons(outDir = iconsDir): void {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'icon-192.png'), renderIconPng(192, false));
  writeFileSync(join(outDir, 'icon-512.png'), renderIconPng(512, false));
  writeFileSync(join(outDir, 'icon-maskable-512.png'), renderIconPng(512, true));
  writeFileSync(join(outDir, 'icon.svg'), renderIconSvg(), 'utf8');
}

if (import.meta.main) {
  generateIcons();
}
