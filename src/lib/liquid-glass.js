/*!
 * liquid-glass.js: a liquid-glass tile over your hero, in four looks: prism warp, deep dome, clear crystal and frost
 * veil. WebGL 2, no dependencies, MIT licence. From charles-liquid-glass: github.com/LemonFace0309/charles-skills
 *
 * WebGL can't read a web page's pixels, so the glass redraws what you mark into a canvas behind the rest of your hero
 * and bends that: the page's and the hero's backgrounds, and every [data-glass-layer] element with what's inside it:
 * colours, url() pictures and linear or radial gradients (sized, positioned and repeated), <img>, text in its own font,
 * size, weight, colour, tracking and case, text shadows and strokes, gradient-clipped text, one solid border, outer box
 * shadows, filters (where the canvas has them), opacity and blend modes. The marked elements stay in the page,
 * invisible, so screen readers, search and the layout still use them (links in them stay clickable; their text can't
 * be selected). Everything you don't mark (nav, buttons) sits above the glass, untouched and clickable. Anything a
 * marked element has that the kit can't redraw (an underline, a pseudo-element, an SVG, a mask...) makes the page keep
 * its own DOM and show the frosted tile, with the reason in the console: never a wrong redraw.
 *
 *   <section data-glass="crystal">              prism | dome | crystal | frost
 *     <img data-glass-layer src="photo.jpg" alt="" crossorigin="anonymous">
 *     <h1 data-glass-layer>Clear crystal</h1>
 *   </section>
 *   <script src="liquid-glass.js"></script>     attaches every [data-glass] element; or, in an app:
 *
 *   const glass = await LiquidGlass.attach(el, { look, mode, size, at, dot });   ...   glass.destroy();
 *
 * Options (and their data-glass-* attributes):
 *   look   'prism' | 'dome' | 'crystal' | 'frost'                       data-glass
 *   mode   'drag' (default): press and drag the tile
 *          'follow': it follows a mouse over the hero (touch drags)       data-glass-mode
 *          'demo': it loops round the headline until someone grabs it
 *   size   the tile's side in CSS px (default: 28 % of the hero's shorter side, or 2.6 times the headline's
 *          cap height if that is smaller; 96 to 360)                                            data-glass-size
 *   at     where it rests: [x, y] as fractions of the hero (default: the upper right of the headline)  data-glass-at="x,y"
 *   dot    the touch dot while it is held (default: on in demo mode only)
 *   tune   any number of the look, e.g. { frost: 30 } (lengths in look units: the tile is 608.56 across)
 *
 * The glass: setLook(name), refresh() after you change marked text, images or styles, pose({ x, y, angle, scale })
 * to hold a still (x, y in CSS px from the hero's top left), release(), destroy(); and tile, fallback, element.
 *
 * Without WebGL 2, with a cross-origin photo without CORS, or with a paint it can't redraw, the tile is a CSS frosted
 * tile that moves the same way.
 *
 * The four looks and the tile's motion were measured frame by frame from Divan Raj's four clips
 * (x.com/desdivj/status/2124447391416033354). The code is our own.
 */
(function () {
  'use strict';

  // ---------- the looks ----------

  // Every length is in look units: the tile is SIDE units across at rest, so a look holds at any tile size.
  // (They are the px of the 2160 px page the looks were measured on, where the tile was 608.56 px across.)
  const SIDE = 608.56, HALF = SIDE / 2;
  const CORNER = { radius: 140.66, smooth: 0.6 };   // Figma's corner smoothing at 60 %: the outline of an iOS icon
  const SHAPE_N = 448, SHAPE_EXT = HALF * 1.5;      // the shape texture: texels across, and units it covers

  //   corner    the outline's corners if not CORNER: { radius, smooth } (smooth 0 = plain arcs)
  //   aim       which way the glass bends light: 'rim' = straight in from the rim, 'centre' = toward the middle
  //   bevel     how far in from the rim it bends light; the middle beyond is flat and true
  //   refract   how far inward the very rim looks; the shift falls off as refract * (1 - d / bevel) ^ curve
  //   disperse  red, green and blue each bend by this share of the shift (1 = no colour split)
  //   smear     each colour also gathers a small spread of shifts (sigma, as a share of the shift)
  //   frost     Gaussian blur of what the glass shows (sigma)
  //   tint      white (or black, tintTone 0) laid over what the glass shows
  //   light     the bevel's light: gain added on the side facing angle (degrees, 0 = right, 90 = down) and taken off
  //             the other, fading over reach with exponent curve; lift is added all round
  //   rim       a white stroke width wide at alpha, its inner edge soft; narrower (sideNarrow) and greyer (sideDim) on
  //             the left and right; wider by faceWide where it faces faceAngle
  //   insets    [dx, dy, sigma, alpha]: white inset shadows, the bright lips inside the bottom and top of the rim
  //   shadows   [dy, sigma, alpha, spread]: soft black copies of the tile on the page; they don't grow with a press
  //   edge      the width of the ramp on the tile's own edge
  const LIP = [[0, -11.88, 7.77, 0.551], [0, 5.36, 4.62, 0.903]];
  const RIM = { width: 4.85, soft: 0.79, alpha: 1, sideNarrow: 0.096, sideDim: 0.023, faceWide: 0, faceAngle: 0 };
  const LIGHT = { angle: 31, gain: 0.0533, reach: 110.2, curve: 2.09, lift: 0.0007 };
  const LOOKS = {
    // Divan's measured prism has smear 0.043 and frost 4.84; the reel used this crisper one, which keeps the view
    // through the glass sharp, like real prism edges.
    prism: {
      corner: { radius: 140.3, smooth: 0 }, aim: 'centre', bevel: 195.7, refract: 197.6, curve: 3.593,
      disperse: [1.094, 1, 0.9055], smear: 0, frost: 3, tint: 0.0054, tintTone: 0,
      light: { angle: -60.2, gain: 0.0148, reach: 188.7, curve: 1.22, lift: 0.0015 },
      rim: { width: 1.89, soft: 0.83, alpha: 0.885, sideNarrow: 0, sideDim: 0, faceWide: 0.9, faceAngle: -90 },
      insets: [], shadows: [[75.5, 130, 0.163, 0]], edge: 1.3,
    },
    dome: {
      // rimSharp [t0, t1]: the rim shows the sharp page, bent, so what crosses the edge visibly bends while the middle
      // keeps the heavy blur. t is 1 at the rim and 0 a bevel in: blurred inside t0, sharp outside t1.
      aim: 'rim', bevel: 116.5, refract: 121.1, curve: 3.53, disperse: [1, 1, 1], smear: 0, frost: 58.5, tint: 0.059,
      rimSharp: [0.35, 0.65],
      light: LIGHT, rim: RIM, insets: LIP, shadows: [[75.5, 56, 0.15, 0]], edge: 1.4,
    },
    crystal: {
      aim: 'rim', bevel: 116.5, refract: 121.1, curve: 3.53, disperse: [1.0078, 1, 0.992], smear: 0.006, frost: 0.79, tint: 0.059,
      light: LIGHT, rim: RIM, insets: LIP, shadows: [[75.5, 56, 0.172, 0], [14.5, 10.2, 0.11, 1.6]], edge: 1.4,
    },
    frost: {
      aim: 'rim', bevel: 116.5, refract: 0, curve: 3.53, disperse: [1, 1, 1], smear: 0, frost: 25, tint: 0.059,
      light: { angle: 31, gain: 0.05, reach: 165, curve: 1.9, lift: 0.002 },
      rim: RIM, insets: LIP, shadows: [[75.5, 56, 0.172, 0], [14.5, 10.2, 0.11, 1.6]], edge: 1.4,
    },
  };

  // The touch dot: fixed to the tile while it is held. Its body is dark where the tile travels over light paper (as on
  // Divan's pages) and light everywhere else (the reel's pages: a dark body there reads as a hole).
  const DOT = { at: [64.66, 87.53], r: 65.09, dark: [0.059, 0.059, 0.082, 0.3355], light: [0.94, 0.95, 0.97, 0.2],
                ring: [0.925, 0.925, 0.933, 0.895], ringW: 2.24, shadow: [3.19, 4.95, 0.091], glow: [0.019, 3.69, 0.243] };

  // The motion, measured at 60 fps: pressed in to 0.945 over 5 frames, lifted with a spring that peaks at 1.048 and
  // holds 1.044 while dragged; on release squashed to 0.965 over 5 frames, then a spring back to rest that peaks at
  // 0.998. It tilts 0.142 degrees clockwise per unit per frame of sideways speed, with no lag.
  const MOTION = {
    rest: 0.994, press: 0.945, pressMs: 83, held: 1.044, lift: [0.708, 44.5],
    squash: 0.965, squashMs: 83, settle: [0.536, 31.8], tilt: 0.142, maxTilt: 3.25,
    dotIn: [1.75, 133, 67], dotOut: [1.62, 167],
  };

  // ---------- shaders ----------

  const VERT = `#version 300 es
in vec2 aPos; out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

  const BLUR = `#version 300 es
precision highp float;
uniform sampler2D uSrc; uniform vec2 uStep; uniform float uSigma;
in vec2 vUv; out vec4 o;
void main() {
  if (uSigma < 0.05) { o = texture(uSrc, vUv); return; }
  int R = int(ceil(uSigma * 3.2));
  vec4 acc = vec4(0.0); float ws = 0.0;
  for (int i = -R; i <= R; i++) {
    float w = exp(-0.5 * float(i * i) / (uSigma * uSigma));
    acc += texture(uSrc, vUv + uStep * float(i)) * w; ws += w;
  }
  o = acc / ws;
}`;

  const COPY = `#version 300 es
precision highp float;
uniform sampler2D uSrc; in vec2 vUv; out vec4 o;
void main() { o = texture(uSrc, vUv); }`;

  // The tile's silhouette, grown by uSpread, as a quadrant covering uExt units from the centre.
  const MASK = `#version 300 es
precision highp float;
uniform sampler2D uShape; uniform float uExt, uShapeExt, uSpread, uTexel;
in vec2 vUv; out vec4 o;
void main() {
  vec2 q = vUv * uExt;
  float sd = max(q.x, q.y) > uShapeExt ? 1e4 : texture(uShape, q / uShapeExt).r;
  o = vec4(clamp(0.5 - (sd - uSpread) / uTexel, 0.0, 1.0));
}`;

  const GLASS = `#version 300 es
precision highp float;
uniform sampler2D uPage, uSoft, uShape, uShadowA, uShadowB, uInsetA, uInsetB;
uniform vec2 uRes;            // canvas, device px
uniform float uU;             // device px per unit
uniform vec2 uC;              // tile centre, device px, y down
uniform float uS, uAng;       // tile scale, tilt (radians, clockwise)
uniform float uShapeExt;
uniform float uBevel, uRefract, uCurve, uTint, uTintTone, uSoftOn, uAim;
uniform vec3 uDisp, uBand;
uniform vec2 uSpan;
uniform int uTaps;
uniform vec4 uLight;          // gain, reach, curve, lift
uniform vec2 uLightDir;
uniform vec2 uRim;            // width, alpha
uniform vec4 uRim2;           // faceWide, unused, faceDir.xy
uniform float uRimSoft;
uniform vec2 uRimSide;
uniform vec4 uShA, uShB;      // dy, alpha, texture extent, on
uniform vec4 uInA, uInB;      // dx, dy, alpha, texture extent (alpha 0 = off)
uniform float uEdge;
uniform vec2 uRimSharp;       // where the rim band turns from the blurred page to the sharp one, on t (0, 0 = never)
uniform vec4 uDot;            // centre.xy, radius, opacity (0 = no dot)
uniform vec4 uDotBody, uDotRing, uDotMore;   // body, ring, then the ring's width and the shadow
uniform vec3 uDotGlow;
in vec2 vUv; out vec4 o;

vec2 rot(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }
vec3 page(vec2 px) { return texture(uPage, px / uRes).rgb; }
vec3 soft(vec2 px) { return uSoftOn > 0.5 ? texture(uSoft, px / uRes).rgb : texture(uPage, px / uRes).rgb; }

void main() {
  vec2 p = vec2(vUv.x, 1.0 - vUv.y) * uRes;

  // The shadows on the page: the silhouette, moved down and blurred. The offset keeps its size when the tile scales.
  float lit = 1.0;
  if (uShA.w > 0.5) {
    vec2 q = abs(rot(p - uC - vec2(0.0, uShA.x * uU), -uAng)) / (uU * uS);
    if (max(q.x, q.y) < uShA.z) lit *= 1.0 - uShA.y * texture(uShadowA, q / uShA.z).r;
  }
  if (uShB.w > 0.5) {
    vec2 q = abs(rot(p - uC - vec2(0.0, uShB.x * uU), -uAng)) / (uU * uS);
    if (max(q.x, q.y) < uShB.z) lit *= 1.0 - uShB.y * texture(uShadowB, q / uShB.z).r;
  }
  vec3 outside = page(p) * lit;

  // Into the tile's own frame (upright, scale 1, units): everything on the glass grows and shrinks with it.
  vec2 q1 = rot(p - uC, -uAng) / (uU * uS);
  vec2 a1 = abs(q1);
  if (max(a1.x, a1.y) > uShapeExt * 0.995) { o = vec4(outside, 1.0); return; }
  vec4 sh = texture(uShape, a1 / uShapeExt);
  float px1 = uU * uS;
  float sd = sh.r;                                       // signed distance to the rim, negative inside
  if (sd * px1 > uEdge) { o = vec4(outside, 1.0); return; }
  vec2 nl = normalize(sh.gb + 1e-6) * vec2(q1.x < 0.0 ? -1.0 : 1.0, q1.y < 0.0 ? -1.0 : 1.0);
  vec2 n = rot(nl, uAng);                                // the rim's outward normal on screen
  float e = max(-sd, 0.0);                               // units in from the rim

  // Refraction: look further in, more the nearer the rim, along the rim's normal or straight at the centre.
  float t = clamp(1.0 - e / uBevel, 0.0, 1.0);
  float k = uRefract * pow(t, uCurve) * px1;
  vec2 toC = p - uC; float lc = length(toC);
  vec2 aim = uAim > 0.5 ? (lc > 1e-3 ? toC / lc : vec2(0.0)) : n;
  vec3 col;
  if (uTaps <= 3) {
    col = vec3(soft(p - aim * k * uDisp.r).r, soft(p - aim * k * uDisp.g).g, soft(p - aim * k * uDisp.b).b);
  } else {
    vec3 acc = vec3(0.0), ws = vec3(0.0);
    for (int i = 0; i < uTaps; i++) {
      float m = mix(uSpan.x, uSpan.y, (float(i) + 0.5) / float(uTaps));
      vec3 z = (m - uDisp) / uBand;
      vec3 w = exp(-0.5 * z * z);
      acc += soft(p - aim * k * m) * w; ws += w;
    }
    col = acc / max(ws, 1e-5);
  }
  // A sharp rim round a blurred middle (the dome): the band where the rim bends the page reads the page itself, bent
  // the same way, so what crosses the edge visibly bends; inside it, the blur. Off for every other look.
  if (uRimSharp.y > 0.0) {
    vec3 sharp = vec3(page(p - aim * k * uDisp.r).r, page(p - aim * k * uDisp.g).g, page(p - aim * k * uDisp.b).b);
    col = mix(col, sharp, smoothstep(uRimSharp.x, uRimSharp.y, t));
  }

  // The bevel's light, before the tint, so black stays black on the shaded side.
  float bev = pow(clamp(1.0 - e / uLight.y, 0.0, 1.0), uLight.z);
  col = clamp(col + uLight.x * bev * dot(n, uLightDir) + uLight.w * bev, 0.0, 1.0);
  col = mix(col, vec3(uTintTone), uTint);

  // The lips: the silhouette, moved and blurred, cut out of itself, like a CSS inset shadow.
  if (uInA.z > 0.0) {
    vec2 q = abs(q1 - uInA.xy);
    float m = max(q.x, q.y) < uInA.w ? texture(uInsetA, q / uInA.w).r : 0.0;
    col = mix(col, vec3(1.0), uInA.z * (1.0 - m));
  }
  if (uInB.z > 0.0) {
    vec2 q = abs(q1 - uInB.xy);
    float m = max(q.x, q.y) < uInB.w ? texture(uInsetB, q / uInB.w).r : 0.0;
    col = mix(col, vec3(1.0), uInB.z * (1.0 - m));
  }

  // The rim: an opaque white stroke (it holds over black type too), a little narrower and greyer at the sides.
  float nx4 = nl.x * nl.x; nx4 *= nx4;
  float facing = dot(nl, uRim2.zw);
  float rw = uRim.x * (1.0 - uRimSide.x * nx4) * (1.0 + uRim2.x * max(facing, 0.0));
  float core = clamp((rw - e) / (2.0 * uRimSoft) + 0.5, 0.0, 1.0) * uRim.y;
  col = mix(col, vec3(1.0 - uRimSide.y * nx4), clamp(core, 0.0, 1.0));

  // The touch dot: its shadow, body, a faint light inside its upper-left edge, and its ring.
  if (uDot.w > 0.001) {
    vec2 dq = q1 - uDot.xy;
    float rd = length(dq) - uDot.z;
    float sh2 = uDotMore.w * exp(-0.5 * pow(max(length(dq - vec2(0.0, uDotMore.y)) - uDot.z, 0.0) / uDotMore.z, 2.0));
    col *= 1.0 - sh2 * uDot.w * clamp(rd * px1 / uEdge + 0.5, 0.0, 1.0);
    float body = clamp(0.5 - rd * px1 / uEdge, 0.0, 1.0);
    col = mix(col, uDotBody.rgb, uDotBody.a * body * uDot.w);
    col += uDotGlow.x * exp(min(rd, 0.0) / uDotGlow.y) * body * max(dot(normalize(dq + 1e-5), vec2(-0.6, -0.8)) + uDotGlow.z, 0.0) * uDot.w;
    float ring = exp(-0.5 * pow((rd - uDotMore.x * 0.5) / (uDotMore.x * 0.5), 2.0));
    col = mix(col, uDotRing.rgb, uDotRing.a * ring * uDot.w);
  }

  float cover = clamp(0.5 - sd * px1 / uEdge, 0.0, 1.0);
  o = vec4(mix(outside, clamp(col, 0.0, 1.0), cover), 1.0);
}`;

  // ---------- the tile's outline ----------

  // One corner of a square with Figma's smoothed corners (figma-squircle's construction), y down, corner at (half, -half).
  function cornerPath(half, R, xi, n) {
    const rad = (d) => (d * Math.PI) / 180;
    const p = Math.min((1 + xi) * R, half);
    const arcMeasure = 90 * (1 - xi);
    const arcLen = Math.sin(rad(arcMeasure / 2)) * R * Math.SQRT2;
    const alpha = (90 - arcMeasure) / 2;
    const p3p4 = R * Math.tan(rad(alpha / 2));
    const beta = 45 * xi;
    const c = p3p4 * Math.cos(rad(beta)), d = c * Math.tan(rad(beta));
    const b = (p - arcLen - c - d) / 3, a = 2 * b;
    const pts = [];
    const bez = (P0, P1, P2, P3) => {
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1), u = 1 - t;
        pts.push([u * u * u * P0[0] + 3 * u * u * t * P1[0] + 3 * u * t * t * P2[0] + t * t * t * P3[0],
                  u * u * u * P0[1] + 3 * u * u * t * P1[1] + 3 * u * t * t * P2[1] + t * t * t * P3[1]]);
      }
    };
    const P0 = [half - p, -half];
    bez(P0, [P0[0] + a, P0[1]], [P0[0] + a + b, P0[1]], [P0[0] + a + b + c, P0[1] + d]);
    const A0 = pts[pts.length - 1], A1 = [A0[0] + arcLen, A0[1] + arcLen];
    const mid = [(A0[0] + A1[0]) / 2, (A0[1] + A1[1]) / 2], chord = Math.hypot(A1[0] - A0[0], A1[1] - A0[1]);
    const hgt = Math.sqrt(Math.max(R * R - (chord / 2) ** 2, 0));
    const ctr = [mid[0] - hgt / Math.SQRT2, mid[1] + hgt / Math.SQRT2];
    const a0 = Math.atan2(A0[1] - ctr[1], A0[0] - ctr[0]), a1 = Math.atan2(A1[1] - ctr[1], A1[0] - ctr[0]);
    for (let i = 1; i < n; i++) { const g = a0 + ((a1 - a0) * i) / (n - 1); pts.push([ctr[0] + R * Math.cos(g), ctr[1] + R * Math.sin(g)]); }
    const start = pts.length;
    bez(A1, [A1[0] + d, A1[1] + c], [A1[0] + d, A1[1] + b + c], [A1[0] + d, A1[1] + a + b + c]);
    pts.splice(start, 1);
    return pts;
  }

  function outline(R, xi, n) {
    const tr = cornerPath(HALF, R, xi, n), out = [];
    for (let k = 0; k < 4; k++) {
      const ca = Math.cos((k * Math.PI) / 2), sa = Math.sin((k * Math.PI) / 2);
      for (const [x, y] of tr) out.push([x * ca - y * sa, x * sa + y * ca]);
    }
    return out;
  }

  // Signed distance to the outline (negative inside) and the outward normal, for the quadrant x, y >= 0.
  const fields = new Map();
  function shapeField(radius, smooth) {
    const key = `${radius}/${smooth}`;
    if (fields.has(key)) return fields.get(key);
    const poly = outline(radius, Math.max(smooth, 1e-4), 72), segs = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if ((a[0] < -5 && b[0] < -5) || (a[1] < -5 && b[1] < -5)) continue;
      const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
      if (L2 < 1e-12) continue;
      const L = Math.sqrt(L2);
      segs.push([a[0], a[1], dx, dy, L2, dy / L, -dx / L]);
    }
    const N = SHAPE_N, data = new Float32Array(N * N * 4);
    for (let j = 0; j < N; j++) {
      const y = ((j + 0.5) / N) * SHAPE_EXT;
      for (let i = 0; i < N; i++) {
        const x = ((i + 0.5) / N) * SHAPE_EXT;
        let best = 1e18, bx = 0, by = 0, bnx = 1, bny = 0;
        for (let s = 0; s < segs.length; s++) {
          const g = segs[s];
          let t = ((x - g[0]) * g[2] + (y - g[1]) * g[3]) / g[4];
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const cx = g[0] + g[2] * t, cy = g[1] + g[3] * t, d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
          if (d2 < best) { best = d2; bx = cx; by = cy; bnx = g[5]; bny = g[6]; }
        }
        const d = Math.sqrt(best), side = (x - bx) * bnx + (y - by) * bny >= 0 ? 1 : -1;
        let nx = bnx, ny = bny;
        if (d > 0.05) { nx = ((x - bx) / d) * side; ny = ((y - by) / d) * side; }
        const o = (j * N + i) * 4;
        data[o] = d * side; data[o + 1] = nx; data[o + 2] = ny; data[o + 3] = 1;
      }
    }
    fields.set(key, data);
    return data;
  }

  // ---------- the hero, redrawn into a canvas ----------

  // A paint the kit can't redraw. The hero then keeps its own DOM and gets the frosted tile, never a wrong redraw.
  const cannot = (el, what, fix) => {
    const name = el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + [...el.classList].filter((c) => !c.startsWith('lg-')).map((c) => `.${c}`).join('');
    throw Object.assign(new Error(`${name} has ${what}, which the glass can't redraw. ${fix}`), { cannot: true });
  };

  const STRETCH = [[50, 'ultra-condensed'], [62.5, 'extra-condensed'], [75, 'condensed'], [87.5, 'semi-condensed'], [100, 'normal'],
                   [112.5, 'semi-expanded'], [125, 'expanded'], [150, 'extra-expanded'], [200, 'ultra-expanded']];
  const stretchWord = (v) => {
    const pc = parseFloat(v);
    if (!isFinite(pc)) return v || 'normal';
    return STRETCH.reduce((a, b) => (Math.abs(b[0] - pc) < Math.abs(a[0] - pc) ? b : a))[1];
  };

  function setFont(ctx, cs) {
    const style = cs.fontStyle.startsWith('oblique') ? 'oblique' : cs.fontStyle;
    const stretch = stretchWord(cs.fontStretch);
    ctx.font = `${style} ${cs.fontWeight} ${stretch} ${cs.fontSize} ${cs.fontFamily}`;
    if ('fontStretch' in ctx) ctx.fontStretch = stretch;
    if ('fontKerning' in ctx) ctx.fontKerning = cs.fontKerning === 'none' ? 'none' : 'normal';
    if ('fontVariantCaps' in ctx) ctx.fontVariantCaps = cs.fontVariantCaps || 'normal';
    const ls = cs.letterSpacing === 'normal' ? 0 : parseFloat(cs.letterSpacing) || 0;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${ls}px`;
    return ls;
  }

  const caseOf = (s, tt) => tt === 'uppercase' ? s.toUpperCase() : tt === 'lowercase' ? s.toLowerCase()
    : tt === 'capitalize' ? s.replace(/\p{L}/u, (c) => c.toUpperCase()) : s;

  // Splits a CSS list at top-level commas (or spaces, with sep ' ').
  function splitTop(s, sep = ',') {
    const out = []; let depth = 0, cur = '';
    for (const ch of s) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === sep && depth === 0) { if (cur.trim()) out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  const len = (v, ref) => (v.endsWith('%') ? (parseFloat(v) / 100) * ref : parseFloat(v) || 0);
  const isLen = (v) => /^-?[\d.]+(px|%)?$/.test(v);
  const clear = (c) => !c || /^rgba\(.*,\s*0\)$|^transparent$/.test(c) || /\/\s*0\)$/.test(c);

  // A gradient's colour stops, positions as fractions of the gradient line (L px long), onto a canvas gradient.
  function addStops(g, parts, L) {
    const stops = [];
    for (const p of parts) {
      const m = p.match(/^(.*?)((?:\s+-?[\d.]+(?:%|px))*)$/);
      const color = m[1].trim(), pos = m[2].trim() ? m[2].trim().split(/\s+/).map((v) => len(v, L) / L) : [];
      if (!color) continue;
      if (pos.length) pos.forEach((q) => stops.push([color, q])); else stops.push([color, null]);
    }
    if (!stops.length) return null;
    if (stops[0][1] === null) stops[0][1] = 0;
    if (stops[stops.length - 1][1] === null) stops[stops.length - 1][1] = 1;
    for (let i = 1; i < stops.length - 1; i++) {      // unplaced stops share the gap between placed ones evenly
      if (stops[i][1] !== null) continue;
      let j = i; while (stops[j][1] === null) j++;
      const a = stops[i - 1][1], b = stops[j][1];
      for (let k = i; k < j; k++) stops[k][1] = a + ((b - a) * (k - i + 1)) / (j - i + 1);
    }
    // CSS blends stops with premultiplied alpha and canvas doesn't, so a fade to transparent would come out darker:
    // where alpha changes along a gradient, add the in-between colours CSS would give.
    const out = [];
    stops.forEach(([color, q], i) => {
      const next = stops[i + 1], c0 = rgba(color), c1 = next && rgba(next[0]);
      out.push([color, q]);
      if (!next || !c0 || !c1 || c0[3] === c1[3]) return;
      for (let j = 1; j < 8; j++) {
        const t = j / 8, al = c0[3] + (c1[3] - c0[3]) * t, ch = (n) => (al > 0 ? (c0[n] * c0[3] * (1 - t) + c1[n] * c1[3] * t) / al : (t < 0.5 ? c0 : c1)[n]);
        out.push([`rgba(${ch(0)}, ${ch(1)}, ${ch(2)}, ${al})`, q + (next[1] - q) * t]);
      }
    });
    let last = 0;
    for (const [color, q] of out) { last = Math.max(last, Math.min(Math.max(q, 0), 1)); g.addColorStop(last, color); }
    return g;
  }
  // "rgb(1, 2, 3)", "rgba(1, 2, 3, 0.5)" or "rgb(1 2 3 / 0.5)" as [r, g, b, a]; null for other colour syntaxes.
  const rgba = (c) => {
    const m = c.match(/^rgba?\(([^)]+)\)$/);
    if (!m) return c === 'transparent' ? [0, 0, 0, 0] : null;
    const v = m[1].split(/[\s,/]+/).filter(Boolean).map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : parseFloat(x)));
    return v.length >= 3 && v.every(isFinite) ? [v[0], v[1], v[2], v.length > 3 ? v[3] : 1] : null;
  };

  // linear-gradient(...) as the browser computes it, filled over the box.
  function fillLinear(ctx, args, x, y, w, h) {
    let parts = splitTop(args), ang = Math.PI;   // to bottom
    const first = parts[0];
    if (/^to\s/.test(first)) {
      const s = first.slice(3);
      const dx = (s.includes('right') ? 1 : 0) - (s.includes('left') ? 1 : 0), dy = (s.includes('bottom') ? 1 : 0) - (s.includes('top') ? 1 : 0);
      ang = dx && dy ? Math.atan2(dx * h, -dy * w) : Math.atan2(dx, -dy);
      parts = parts.slice(1);
    } else if (/^-?[\d.]+(deg|rad|turn|grad)$/.test(first)) {
      const v = parseFloat(first), u = first.match(/[a-z]+$/)[0];
      ang = u === 'deg' ? (v * Math.PI) / 180 : u === 'turn' ? v * 2 * Math.PI : u === 'grad' ? (v * Math.PI) / 200 : v;
      parts = parts.slice(1);
    }
    const sx = Math.sin(ang), sy = -Math.cos(ang), L = Math.abs(w * sx) + Math.abs(h * sy);
    const cx = x + w / 2, cy = y + h / 2;
    const g = addStops(ctx.createLinearGradient(cx - (sx * L) / 2, cy - (sy * L) / 2, cx + (sx * L) / 2, cy + (sy * L) / 2), parts, L);
    if (g) { ctx.fillStyle = g; ctx.fillRect(x, y, w, h); }
  }

  // radial-gradient(...) as the browser computes it (a circle or ellipse, a length or keyword size, at a position).
  function fillRadial(ctx, args, x, y, w, h) {
    let parts = splitTop(args), shape = '', size = [], at = ['50%', '50%'];
    if (/^(circle|ellipse|closest-|farthest-|at\s|[\d.-])/.test(parts[0])) {
      const [sz, pos] = parts[0].split(/\s*\bat\s+/);
      for (const t of (sz || '').split(/\s+/).filter(Boolean)) (t === 'circle' || t === 'ellipse' ? (shape = t) : size.push(t));
      if (pos) {
        const kw = { left: '0%', top: '0%', center: '50%', right: '100%', bottom: '100%' }, v = pos.split(/\s+/).map((t) => kw[t] || t);
        at = v.length === 1 ? [v[0], '50%'] : /top|bottom/.test(pos.split(/\s+/)[0]) ? [v[1], v[0]] : v;
      }
      parts = parts.slice(1);
    }
    const cx = x + len(at[0], w), cy = y + len(at[1], h);
    const sides = [cx - x, x + w - cx, cy - y, y + h - cy].map(Math.abs);
    const circle = shape === 'circle' || (!shape && size.length === 1 && !/-/.test(size[0]));
    const kw = size[0] && /-/.test(size[0]) ? size[0] : size.length ? '' : 'farthest-corner';
    let rx, ry;
    if (!kw) { rx = len(size[0], w); ry = circle ? rx : len(size[1] || size[0], h); }
    else {
      const near = kw.startsWith('closest'), pick = near ? Math.min : Math.max;
      const sx = pick(sides[0], sides[1]), sy = pick(sides[2], sides[3]);
      if (circle) rx = ry = kw.endsWith('side') ? pick(sx, sy) : Math.hypot(sx, sy);
      else { const k = kw.endsWith('side') ? 1 : Math.SQRT2; rx = sx * k; ry = sy * k; }
    }
    if (!(rx > 0) || !(ry > 0)) return;
    ctx.save();
    ctx.translate(cx, cy); ctx.scale(1, ry / rx);
    const g = addStops(ctx.createRadialGradient(0, 0, 0, 0, 0, rx), parts, rx);
    if (g) { ctx.fillStyle = g; ctx.fillRect(x - cx, ((y - cy) * rx) / ry, w, (h * rx) / ry); }
    ctx.restore();
  }

  const warned = new Set();
  const warn = (msg) => { if (!warned.has(msg)) { warned.add(msg); console.warn('liquid-glass: ' + msg); } };

  // Loads a picture the way WebGL can use it. { img } when it can, { cors: true } when only a no-CORS load works
  // (WebGL would refuse it), {} when it doesn't load at all (the page shows nothing there either).
  function loadImage(src) {
    const load = (cors) => new Promise((res) => {
      const i = new Image(); if (cors) i.crossOrigin = 'anonymous'; i.decoding = 'async';
      i.onload = () => res(i); i.onerror = () => res(null); i.src = src;
    });
    return load(true).then((img) => img ? { img } : load(false).then((plain) => (plain ? { cors: true } : {})));
  }

  const urlsOf = (bgImage) => (!bgImage || bgImage === 'none' ? [] : splitTop(bgImage).map((L) => (L.match(/^url\("?(.*?)"?\)$/) || [])[1]).filter(Boolean));

  const rr = (ctx, r, radii) => { ctx.beginPath(); if (radii.some((v) => v > 0)) ctx.roundRect(r.x, r.y, r.w, r.h, radii); else ctx.rect(r.x, r.y, r.w, r.h); };
  const radiiOf = (cs, w, h) => ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((c) => {
    const v = cs[`border${c}Radius`].split(' ')[0];
    return Math.min(len(v, w), w / 2, h / 2);
  });

  // One background layer (a picture or a gradient), sized, positioned and repeated the way CSS does it in `area`.
  // The caller has clipped the canvas to where the layer may paint. k is device px per CSS px.
  function paintLayer(ctx, el, layer, sizeStr, posStr, repStr, area, cache, k) {
    const url = layer.match(/^url\("?(.*?)"?\)$/), grad = layer.match(/^(linear|radial)-gradient\((.*)\)$/);
    if (!url && !grad) cannot(el, `a background of ${layer.split('(')[0]}`, 'Use a url() picture or a linear or radial gradient.');
    let iw = area.w, ih = area.h, img = null;
    if (url) {
      const got = cache.get(url[1]) || {};
      if (got.cors) cannot(el, 'a cross-origin background picture without CORS', 'Host it on the same origin, or serve it with Access-Control-Allow-Origin.');
      if (!got.img) return;
      img = got.img; iw = img.naturalWidth; ih = img.naturalHeight;
    }
    const size = sizeStr.split(/\s+/);
    let w, h;
    if (size[0] === 'cover' || size[0] === 'contain') {
      if (img) { const s = (size[0] === 'cover' ? Math.max : Math.min)(area.w / iw, area.h / ih); w = iw * s; h = ih * s; } else { w = area.w; h = area.h; }
    } else {
      w = size[0] === 'auto' ? null : len(size[0], area.w);
      h = !size[1] || size[1] === 'auto' ? null : len(size[1], area.h);
      if (w === null && h === null) { w = iw; h = ih; }
      else if (w === null) w = img ? (h * iw) / ih : area.w;
      else if (h === null) h = img ? (w * ih) / iw : area.h;
    }
    const rep = repStr.split(/\s+/);
    const [rx, ry] = rep[0] === 'repeat-x' ? ['repeat', 'no-repeat'] : rep[0] === 'repeat-y' ? ['no-repeat', 'repeat'] : [rep[0], rep[1] || rep[0]];
    if (rx === 'space' || ry === 'space') cannot(el, 'background-repeat: space', 'Use repeat or round.');
    if (rx === 'round') w = area.w / Math.max(1, Math.round(area.w / w));
    if (ry === 'round') h = area.h / Math.max(1, Math.round(area.h / h));
    const pos = posStr.split(/\s+/);
    if (pos.length !== 2 || !pos.every(isLen)) cannot(el, `background-position: ${posStr}`, 'Use two lengths or percentages.');
    const px = area.x + (pos[0].endsWith('%') ? ((area.w - w) * parseFloat(pos[0])) / 100 : parseFloat(pos[0]));
    const py = area.y + (pos[1].endsWith('%') ? ((area.h - h) * parseFloat(pos[1])) / 100 : parseFloat(pos[1]));
    if (!(w > 0) || !(h > 0)) return;
    const paint = (c, x, y) => (img ? c.drawImage(img, x, y, w, h) : (grad[1] === 'linear' ? fillLinear : fillRadial)(c, grad[2], x, y, w, h));
    if (rx !== 'repeat' && rx !== 'round' && ry !== 'repeat' && ry !== 'round') { paint(ctx, px, py); return; }
    // A repeating layer: one tile at device resolution, laid as a pattern.
    const tile = document.createElement('canvas');
    tile.width = Math.max(1, Math.round(w * k)); tile.height = Math.max(1, Math.round(h * k));
    const tc = tile.getContext('2d');
    tc.scale(tile.width / w, tile.height / h);
    paint(tc, 0, 0);
    const mode = rx !== 'no-repeat' && ry !== 'no-repeat' ? 'repeat' : rx !== 'no-repeat' ? 'repeat-x' : 'repeat-y';
    const pat = ctx.createPattern(tile, mode);
    pat.setTransform(new DOMMatrix([w / tile.width, 0, 0, h / tile.height, px, py]));
    ctx.fillStyle = pat;
    ctx.fillRect(mode === 'repeat-y' ? px : area.x - area.w, mode === 'repeat-x' ? py : area.y - area.h, mode === 'repeat-y' ? w : area.w * 3, mode === 'repeat-x' ? h : area.h * 3);
  }

  // CSS colour filters, redone by hand for a canvas without ctx.filter (Safari's): each function in turn, clamped
  // after each, on the un-premultiplied pixels, as browsers do. blur(), drop-shadow() and url() can't be.
  const BY_HAND = /^(brightness|contrast|saturate|grayscale|sepia|invert|opacity|hue-rotate)$/;
  function filterList(f) {
    return [...f.matchAll(/([a-z-]+)\(([^)]*)\)/g)].map(([, name, arg]) => {
      const v = arg.trim(), n = parseFloat(v);
      const amount = name === 'hue-rotate' ? (v.endsWith('turn') ? n * 360 : v.endsWith('grad') ? n * 0.9 : v.endsWith('rad') ? (n * 180) / Math.PI : n || 0)
        : v === '' ? 1 : v.endsWith('%') ? n / 100 : n;
      const t = 1 - Math.min(Math.max(amount, 0), 1), c = Math.cos((amount * Math.PI) / 180), sn = Math.sin((amount * Math.PI) / 180), sa = amount;
      const m = name === 'saturate' ? [0.213 + 0.787 * sa, 0.715 - 0.715 * sa, 0.072 - 0.072 * sa, 0.213 - 0.213 * sa, 0.715 + 0.285 * sa, 0.072 - 0.072 * sa, 0.213 - 0.213 * sa, 0.715 - 0.715 * sa, 0.072 + 0.928 * sa]
        : name === 'grayscale' ? [0.2126 + 0.7874 * t, 0.7152 - 0.7152 * t, 0.0722 - 0.0722 * t, 0.2126 - 0.2126 * t, 0.7152 + 0.2848 * t, 0.0722 - 0.0722 * t, 0.2126 - 0.2126 * t, 0.7152 - 0.7152 * t, 0.0722 + 0.9278 * t]
        : name === 'sepia' ? [0.393 + 0.607 * t, 0.769 - 0.769 * t, 0.189 - 0.189 * t, 0.349 - 0.349 * t, 0.686 + 0.314 * t, 0.168 - 0.168 * t, 0.272 - 0.272 * t, 0.534 - 0.534 * t, 0.131 + 0.869 * t]
        : name === 'hue-rotate' ? [0.213 + c * 0.787 - sn * 0.213, 0.715 - c * 0.715 - sn * 0.715, 0.072 - c * 0.072 + sn * 0.928, 0.213 - c * 0.213 + sn * 0.143, 0.715 + c * 0.285 + sn * 0.14,
          0.072 - c * 0.072 - sn * 0.283, 0.213 - c * 0.213 - sn * 0.787, 0.715 - c * 0.715 + sn * 0.715, 0.072 + c * 0.928 + sn * 0.072] : null;
      return { name, amount, m };
    });
  }
  function filterPixels(d, list) {
    const cl = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
    for (let i = 0; i < d.length; i += 4) {
      if (!d[i + 3]) continue;
      let r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, a = d[i + 3] / 255;
      for (const { name, amount: s, m } of list) {
        if (m) { const r2 = m[0] * r + m[1] * g + m[2] * b, g2 = m[3] * r + m[4] * g + m[5] * b; b = m[6] * r + m[7] * g + m[8] * b; r = r2; g = g2; }
        else if (name === 'brightness') { r *= s; g *= s; b *= s; }
        else if (name === 'contrast') { r = r * s + 0.5 - 0.5 * s; g = g * s + 0.5 - 0.5 * s; b = b * s + 0.5 - 0.5 * s; }
        else if (name === 'invert') { const k = cl(s); r += k * (1 - 2 * r); g += k * (1 - 2 * g); b += k * (1 - 2 * b); }
        else if (name === 'opacity') a *= cl(s);
        r = cl(r); g = cl(g); b = cl(b);
      }
      d[i] = Math.round(r * 255); d[i + 1] = Math.round(g * 255); d[i + 2] = Math.round(b * 255); d[i + 3] = Math.round(a * 255);
    }
  }

  // An element's background: its colour, then its layers, last listed first. `area` positions the layers; `clipTo`
  // is where they may paint (the element's own box unless given).
  function paintBackground(ctx, el, cs, area, cache, k, clipTo) {
    if (/fixed/.test(cs.backgroundAttachment)) cannot(el, 'background-attachment: fixed', 'Use scroll.');
    const layers = cs.backgroundImage === 'none' ? [] : splitTop(cs.backgroundImage);
    if (clear(cs.backgroundColor) && layers.every((l) => l === 'none')) return;
    if (cs.backgroundBlendMode && cs.backgroundBlendMode.split(',').some((m) => m.trim() !== 'normal')) cannot(el, 'background-blend-mode', 'Bake the blend into the picture.');
    const box = clipTo || area;
    ctx.save();
    rr(ctx, box, clipTo ? [0, 0, 0, 0] : radiiOf(cs, box.w, box.h));
    ctx.clip();
    if (!clear(cs.backgroundColor)) { ctx.fillStyle = cs.backgroundColor; ctx.fillRect(box.x, box.y, box.w, box.h); }
    const sizes = splitTop(cs.backgroundSize), positions = splitTop(cs.backgroundPosition), repeats = splitTop(cs.backgroundRepeat);
    const lay = clipTo ? area : originBox(cs, area);
    for (let i = layers.length - 1; i >= 0; i--) {
      if (layers[i] === 'none') continue;
      const at = (list) => list[i % list.length];
      paintLayer(ctx, el, layers[i], at(sizes) || 'auto', at(positions) || '0% 0%', at(repeats) || 'repeat', lay, cache, k);
    }
    ctx.restore();
  }

  // Outer box shadows, cast from a copy of the box drawn far away, so only the shadow lands, and never under the box.
  function paintBoxShadows(ctx, el, cs, r, k) {
    if (cs.boxShadow === 'none') return;
    const shadows = splitTop(cs.boxShadow).map(parseShadow);
    if (shadows.some((s) => s.inset)) cannot(el, 'an inset box-shadow', 'Bake it into a background gradient or a picture.');
    const radii = radiiOf(cs, r.w, r.h), FAR = 100000;
    ctx.save();
    ctx.beginPath(); ctx.rect(r.x - 4000, r.y - 4000, r.w + 8000, r.h + 8000);
    if (radii.some((v) => v > 0)) ctx.roundRect(r.x, r.y, r.w, r.h, radii); else ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip('evenodd');
    for (const s of shadows.reverse()) {
      ctx.shadowColor = s.color; ctx.shadowBlur = s.blur * k; ctx.shadowOffsetX = (s.dx + FAR) * k; ctx.shadowOffsetY = s.dy * k;
      ctx.fillStyle = '#000';
      rr(ctx, { x: r.x - FAR - s.spread, y: r.y - s.spread, w: r.w + 2 * s.spread, h: r.h + 2 * s.spread }, radii.map((v) => (v > 0 ? v + s.spread : 0)));
      ctx.fill();
    }
    ctx.restore();
  }

  // "rgba(0, 0, 0, 0.5) 0px 2px 30px" (or the colour last), and an optional "inset".
  function parseShadow(s) {
    const inset = /\binset\b/.test(s); s = s.replace(/\binset\b/, '').trim();
    const tokens = splitTop(s, ' '), nums = tokens.filter(isLen).map(parseFloat), color = tokens.filter((t) => !isLen(t)).join(' ') || 'currentcolor';
    return { inset, color, dx: nums[0] || 0, dy: nums[1] || 0, blur: nums[2] || 0, spread: nums[3] || 0 };
  }

  // A uniform solid border (the same width, colour and style on all four sides).
  function paintBorder(ctx, el, cs, r) {
    const sides = ['Top', 'Right', 'Bottom', 'Left'].map((s) => ({ w: parseFloat(cs[`border${s}Width`]) || 0, style: cs[`border${s}Style`], color: cs[`border${s}Color`] }))
      .filter((b) => b.w > 0 && b.style !== 'none' && b.style !== 'hidden' && !clear(b.color));
    if (!sides.length) return;
    const b = sides[0];
    if (sides.length !== 4 || sides.some((s) => s.w !== b.w || s.style !== b.style || s.color !== b.color) || b.style !== 'solid') {
      cannot(el, 'a border that is not one solid colour and width all round', 'Use a uniform solid border, or none.');
    }
    ctx.save();
    ctx.lineWidth = b.w; ctx.strokeStyle = b.color;
    rr(ctx, { x: r.x + b.w / 2, y: r.y + b.w / 2, w: r.w - b.w, h: r.h - b.w }, radiiOf(cs, r.w, r.h).map((v) => Math.max(0, v - b.w / 2)));
    ctx.stroke();
    ctx.restore();
  }

  // An <img>, with its object-fit, object-position and rounded corners.
  function paintImg(ctx, el, img, cs, r, cache) {
    if (!img.naturalWidth) return;
    if (img.currentSrc && new URL(img.currentSrc, location.href).origin !== location.origin && !img.crossOrigin) {
      cannot(el, 'a cross-origin photo without crossorigin="anonymous"', 'Add crossorigin="anonymous" and serve it with Access-Control-Allow-Origin, or host it on the same origin.');
    }
    let w = img.naturalWidth, h = img.naturalHeight;
    const fit = cs.objectFit;
    if (fit === 'fill') { w = r.w; h = r.h; }
    else if (fit === 'cover' || fit === 'contain' || (fit === 'scale-down' && (w > r.w || h > r.h))) {
      const s = (fit === 'cover' ? Math.max : Math.min)(r.w / w, r.h / h); w *= s; h *= s;
    }
    const pos = cs.objectPosition.split(/\s+/);
    if (pos.length !== 2 || !pos.every(isLen)) cannot(el, `object-position: ${cs.objectPosition}`, 'Use two lengths or percentages.');
    const px = pos[0].endsWith('%') ? ((r.w - w) * parseFloat(pos[0])) / 100 : parseFloat(pos[0]);
    const py = pos[1].endsWith('%') ? ((r.h - h) * parseFloat(pos[1])) / 100 : parseFloat(pos[1]);
    ctx.save();
    rr(ctx, r, radiiOf(cs, r.w, r.h)); ctx.clip();
    ctx.drawImage(img, r.x + px, r.y + py, w, h);
    ctx.restore();
  }

  // A text node, word by word, each word where the browser laid it out, on the browser's own baseline (the top of
  // its text box plus the font's ascent: exact in Chrome, Firefox and WebKit). Its text-shadows are cast from a copy
  // drawn far away, so the shadows land under the text without a second fill; -webkit-text-stroke is stroked on top.
  // opts.mask draws plain opaque glyphs (for gradient-clipped text).
  function paintText(ctx, node, cs, ox, oy, range, k, opts = {}) {
    const fill = opts.mask ? '#000' : cs.webkitTextFillColor && cs.webkitTextFillColor !== cs.color ? cs.webkitTextFillColor : cs.color;
    const stroke = !opts.mask && parseFloat(cs.webkitTextStrokeWidth) > 0 && !clear(cs.webkitTextStrokeColor) ? [parseFloat(cs.webkitTextStrokeWidth), cs.webkitTextStrokeColor] : null;
    const shadows = !opts.mask && cs.textShadow && cs.textShadow !== 'none' ? splitTop(cs.textShadow).map(parseShadow) : [];
    if (clear(fill) && !stroke && !shadows.length) return;
    const ls = setFont(ctx, cs);
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    const spaced = ls !== 0 && !('letterSpacing' in ctx);
    // A canvas that can't pick a font's width (Safari's) gets the word stretched to the width the page gave it.
    const fit = stretchWord(cs.fontStretch) !== 'normal' && !('fontStretch' in ctx);
    const pieces = [];
    const re = /\S+/g; let m;
    while ((m = re.exec(node.data))) {
      range.setStart(node, m.index); range.setEnd(node, m.index + m[0].length);
      const rects = range.getClientRects();
      if (!rects.length) continue;
      const word = caseOf(m[0], cs.textTransform);
      if (rects.length === 1 && !spaced && word.length === m[0].length) { pieces.push([word, rects[0]]); continue; }
      for (let i = 0; i < m[0].length; i++) {     // split across lines, or spaced without canvas tracking: letter by letter
        range.setStart(node, m.index + i); range.setEnd(node, m.index + i + 1);
        const r = range.getClientRects()[0];
        if (r) pieces.push([caseOf(m[0][i], cs.textTransform), r]);
      }
    }
    const each = (draw) => {
      for (const [s, r] of pieces) {
        const mt = ctx.measureText(s), x = r.left - ox, y = r.top - oy + mt.fontBoundingBoxAscent;
        if (fit && mt.width > 0) { ctx.save(); ctx.translate(x, y); ctx.scale(r.width / mt.width, 1); draw(s, 0, 0); ctx.restore(); }
        else draw(s, x, y);
      }
    };
    const FAR = 100000;
    for (const sh of shadows.reverse()) {
      ctx.save();
      ctx.shadowColor = sh.color === 'currentcolor' ? cs.color : sh.color; ctx.shadowBlur = sh.blur * k;
      ctx.shadowOffsetX = (sh.dx + FAR) * k; ctx.shadowOffsetY = sh.dy * k; ctx.fillStyle = '#000';
      each((s, x, y) => ctx.fillText(s, x - FAR, y));
      ctx.restore();
    }
    if (!clear(fill)) { ctx.fillStyle = fill; each((s, x, y) => ctx.fillText(s, x, y)); }
    if (stroke) { ctx.save(); ctx.lineWidth = stroke[0]; ctx.strokeStyle = stroke[1]; ctx.lineJoin = 'round'; each((s, x, y) => ctx.strokeText(s, x, y)); ctx.restore(); }
  }

  // The elements the glass draws, top-level marked layers only (a layer inside a layer is drawn with its parent).
  const layersOf = (hero) => [...hero.querySelectorAll('[data-glass-layer]')].filter((el) => !el.parentElement.closest('[data-glass-layer]'));

  // What paints behind the hero: the page's background, then each ancestor's own, outermost first.
  function behind(hero) {
    const html = document.documentElement, body = document.body;
    const paints = (cs) => !clear(cs.backgroundColor) || cs.backgroundImage !== 'none';
    const rootEl = paints(getComputedStyle(html)) || !body ? html : body;   // the body's background moves to the page when the html has none
    const chain = [];
    for (let e = hero.parentElement; e && e !== html; e = e.parentElement) if (!(e === body && rootEl === body)) chain.unshift({ el: e });
    return [{ el: rootEl, root: true }, ...chain];
  }

  // Where an element's background layers are laid out (background-origin: padding-box unless set).
  function originBox(cs, r) {
    const o = splitTop(cs.backgroundOrigin || 'padding-box')[0];
    const b = ['Top', 'Right', 'Bottom', 'Left'].map((s) => parseFloat(cs[`border${s}Width`]) || 0);
    const p = o === 'content-box' ? ['Top', 'Right', 'Bottom', 'Left'].map((s) => parseFloat(cs[`padding${s}`]) || 0) : [0, 0, 0, 0];
    if (o === 'border-box') return r;
    return { x: r.x + b[3] + p[3], y: r.y + b[0] + p[0], w: r.w - b[1] - b[3] - p[1] - p[3], h: r.h - b[0] - b[2] - p[0] - p[2] };
  }

  // Every url() a background under the glass uses, so they can load before the page is drawn.
  function imageUrls(hero) {
    const out = [];
    for (const { el } of behind(hero)) out.push(...urlsOf(getComputedStyle(el).backgroundImage));
    out.push(...urlsOf(getComputedStyle(hero).backgroundImage));
    for (const layer of layersOf(hero)) for (const el of [layer, ...layer.querySelectorAll('*')]) out.push(...urlsOf(getComputedStyle(el).backgroundImage));
    return [...new Set(out)];
  }

  const FONT_OK = /^(normal|("(kern|liga|clig|calt)"( 1| on)?(, )?)+)$/;
  // Everything the glass will see, painted in page order. Synchronous, so the page can't repaint while the marked
  // layers are briefly shown to read their real styles. Throws (cannot) on anything it can't redraw.
  function paintHero(ctx, hero, cache, k, caps = { filter: 'filter' in ctx, fontVariantCaps: 'fontVariantCaps' in ctx }) {
    const hr = hero.getBoundingClientRect();
    const ox = hr.left + hero.clientLeft, oy = hr.top + hero.clientTop, W = hero.clientWidth, H = hero.clientHeight;
    const rectOf = (b) => ({ x: b.left - ox, y: b.top - oy, w: b.width, h: b.height });
    const view = { x: 0, y: 0, w: W, h: H };
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    for (const { el, root } of behind(hero)) {
      const cs = getComputedStyle(el);
      // the page's background covers everything and is laid out on the html element's box; the rest paint in their own box
      const area = rectOf((root ? document.documentElement : el).getBoundingClientRect());
      paintBackground(ctx, el, cs, area, cache, k, root ? view : null);
    }
    for (const which of ['::before', '::after']) {
      const ps = getComputedStyle(hero, which);
      if (ps.content !== 'none' && ps.content !== 'normal' && parseInt(ps.zIndex, 10) < 0) cannot(hero, `a ${which} behind its content (z-index below 0)`, 'Move that layer into a marked element.');
    }
    const hcs = getComputedStyle(hero);
    if (hcs.boxShadow !== 'none' && /inset/.test(hcs.boxShadow)) cannot(hero, 'an inset box-shadow', 'Move it into a marked element without inset.');
    // the hero's own background: the canvas covers its padding box, where background-origin lays layers out by default
    const origin = splitTop(hcs.backgroundOrigin || 'padding-box')[0], pad = (side) => parseFloat(hcs[`padding${side}`]) || 0;
    const heroArea = origin === 'border-box' ? { x: -hero.clientLeft, y: -hero.clientTop, w: hr.width, h: hr.height }
      : origin === 'content-box' ? { x: pad('Left'), y: pad('Top'), w: W - pad('Left') - pad('Right'), h: H - pad('Top') - pad('Bottom') } : view;
    paintBackground(ctx, hero, hcs, heroArea, cache, k, view);
    for (const which of ['::before', '::after']) {
      const ps = getComputedStyle(hero, which);
      if (ps.content !== 'none' && ps.content !== 'normal' && ps.position !== 'static') warn(`the hero's ${which} paints above the glass. To put it under the glass, make it a real element and mark it.`);
    }
    const range = document.createRange();
    // c: where to paint. inner: the caller applies this element's own filter, opacity and blend (a filter by hand).
    const walk = (c, el, filter, alpha, decorated, inner = false) => {
      const cs = getComputedStyle(el);
      if (cs.display === 'none') return;
      if (el instanceof SVGElement || /^(VIDEO|CANVAS|IFRAME|OBJECT|EMBED|INPUT|TEXTAREA|SELECT|BUTTON|METER|PROGRESS)$/.test(el.tagName)) cannot(el, `a <${el.tagName.toLowerCase()}>`, 'Leave it unmarked: it will sit above the glass.');
      for (const which of el.tagName === 'IMG' ? [] : ['::before', '::after']) {      // an <img> never shows one
        const ps = getComputedStyle(el, which);
        if (ps.content !== 'none' && ps.content !== 'normal') cannot(el, which, 'Put that content in a real element.');
      }
      if (cs.display === 'list-item' && cs.listStyleType !== 'none') cannot(el, 'a list marker', 'Use list-style: none.');
      if (cs.clipPath !== 'none' || (cs.maskImage && cs.maskImage !== 'none') || (cs.webkitMaskImage && cs.webkitMaskImage !== 'none')) cannot(el, 'a clip-path or mask', 'Bake it into the picture.');
      if (cs.backdropFilter && cs.backdropFilter !== 'none') cannot(el, 'a backdrop-filter', 'Leave it unmarked.');
      if (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 && !clear(cs.outlineColor)) cannot(el, 'an outline', 'Remove it from the marked element.');
      if (cs.transform !== 'none') {
        const m = cs.transform.match(/^matrix\(([^)]+)\)$/), v = m && m[1].split(',').map(parseFloat);
        if (!v || Math.abs(v[0] - 1) > 1e-3 || Math.abs(v[1]) > 1e-3 || Math.abs(v[2]) > 1e-3 || Math.abs(v[3] - 1) > 1e-3) cannot(el, 'a rotation, scale or 3D transform', 'Only translate can be redrawn.');
      }
      if ((cs.rotate && cs.rotate !== 'none') || (cs.scale && cs.scale !== 'none')) cannot(el, 'rotate or scale', 'Only translate can be redrawn.');
      if (cs.writingMode && cs.writingMode !== 'horizontal-tb') cannot(el, 'vertical writing', 'Use horizontal text.');
      const f = !inner && cs.filter !== 'none' ? `${cs.filter} ${filter}`.trim() : filter;
      const a = alpha * (inner ? 1 : parseFloat(cs.opacity));
      if (a <= 0) return;
      const blend = inner ? 'normal' : cs.mixBlendMode === 'plus-lighter' ? 'lighter' : cs.mixBlendMode;
      if (f && !caps.filter) {    // no canvas filters: paint the element alone, redo its filters on the pixels, lay it down
        const list = filterList(f), bad = list.find((x) => !BY_HAND.test(x.name));
        if (bad) cannot(el, `filter: ${f}, and this browser's canvas has no filters (Safari's): only brightness, contrast, saturate, grayscale, sepia, invert, opacity and hue-rotate are redone by hand`, 'Darken or tint with a marked overlay element instead.');
        const off = document.createElement('canvas'); off.width = c.canvas.width; off.height = c.canvas.height;
        const oc = off.getContext('2d', { willReadFrequently: true });
        oc.setTransform(c.getTransform());
        walk(oc, el, '', 1, decorated, true);
        const px = oc.getImageData(0, 0, off.width, off.height);
        filterPixels(px.data, list);
        oc.putImageData(px, 0, 0);
        c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = a;
        if (blend && blend !== 'normal') c.globalCompositeOperation = blend;
        c.drawImage(off, 0, 0);
        c.restore();
        return;
      }
      const visible = cs.visibility === 'visible';
      const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
      const deco = decorated || (cs.textDecorationLine && cs.textDecorationLine !== 'none');
      if (hasText && visible) {
        if (deco) cannot(el, 'an underline or line-through', 'Remove the text-decoration, or leave the element unmarked.');
        if (!FONT_OK.test(cs.fontFeatureSettings || 'normal')) cannot(el, `font-feature-settings: ${cs.fontFeatureSettings}`, 'Set font-feature-settings: normal on it.');
        if ((cs.fontVariantCaps || 'normal') !== 'normal' && !caps.fontVariantCaps) cannot(el, `font-variant-caps: ${cs.fontVariantCaps}, which this browser's canvas can't set`, 'Set it to normal on the marked text.');
        if ((cs.fontVariationSettings || 'normal') !== 'normal') cannot(el, 'font-variation-settings', 'Pick the font\'s axes with font-weight, font-stretch or font-style instead.');
        for (const p of ['fontVariantNumeric', 'fontVariantLigatures', 'fontVariantAlternates', 'fontVariantEastAsian', 'fontVariantPosition']) {
          if (cs[p] && cs[p] !== 'normal') cannot(el, `${p.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}: ${cs[p]}`, 'Set it to normal on the marked text.');
        }
        if (cs.textOverflow !== 'clip' && el.scrollWidth > el.clientWidth) cannot(el, 'text cut off with an ellipsis', 'Let the text wrap.');
        if (cs.webkitLineClamp && cs.webkitLineClamp !== 'none') cannot(el, 'a line clamp', 'Let the text wrap.');
      }
      c.save();
      c.globalAlpha = a;
      if (f) c.filter = f;
      if (blend && blend !== 'normal') c.globalCompositeOperation = blend;
      const clipText = cs.backgroundClip === 'text' || cs.webkitBackgroundClip === 'text';
      const boxes = cs.display === 'inline' ? [...el.getClientRects()].map(rectOf) : [rectOf(el.getBoundingClientRect())];
      if (visible) {
        for (const r of boxes) {
          paintBoxShadows(c, el, cs, r, k);
          if (!clipText) paintBackground(c, el, cs, r, cache, k);
          paintBorder(c, el, cs, r);
        }
        if (el.tagName === 'IMG') paintImg(c, el, el, cs, boxes[0], cache);
        if (clipText) {       // gradient text: the background, cut once to the shape of all the element's text
          const r = rectOf(el.getBoundingClientRect());
          const layer = () => {
            const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(r.w * k)); c.height = Math.max(1, Math.ceil(r.h * k));
            const x = c.getContext('2d'); x.scale(k, k); x.translate(-r.x, -r.y); return [c, x];
          };
          const [bg, bx] = layer(), [mask, mx] = layer();
          paintBackground(bx, el, cs, r, cache, k, r);
          const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let t = tw.nextNode(); t; t = tw.nextNode()) paintText(mx, t, getComputedStyle(t.parentElement), ox, oy, range, k, { mask: true });
          bx.setTransform(1, 0, 0, 1, 0, 0); bx.globalCompositeOperation = 'destination-in'; bx.drawImage(mask, 0, 0);
          c.drawImage(bg, r.x, r.y, bg.width / k, bg.height / k);
        }
      }
      if (cs.overflow !== 'visible' && el.tagName !== 'IMG') { const r = boxes[0]; c.beginPath(); c.rect(r.x, r.y, r.w, r.h); c.clip(); }
      for (const n of el.childNodes) {
        if (n.nodeType === 3) { if (visible && n.data.trim()) paintText(c, n, cs, ox, oy, range, k); }
        else if (n.nodeType === 1) walk(c, n, f, a, deco);
      }
      c.restore();
    };
    for (const layer of layersOf(hero)) {
      // filters and opacity on the way down from the hero apply to the layer too
      let filter = '', alpha = 1;
      for (let e = layer.parentElement; e && e !== hero; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.filter !== 'none') filter = `${filter} ${cs.filter}`.trim();
        alpha *= parseFloat(cs.opacity);
      }
      walk(ctx, layer, filter, alpha, false);
    }
  }

  // Waits for what the hero shows to settle: fonts, images, and entrance animations (up to 2 s).
  async function settled(hero) {
    if (document.fonts) await document.fonts.ready;
    await Promise.all([...hero.querySelectorAll('[data-glass-layer] img, img[data-glass-layer]')].map((img) =>
      (img.complete ? Promise.resolve() : new Promise((r) => { img.addEventListener('load', r, { once: true }); img.addEventListener('error', r, { once: true }); }))
        .then(() => img.decode && img.decode().catch(() => {}))));
    const anims = hero.getAnimations ? hero.getAnimations({ subtree: true }).filter((a) => {
      const t = a.effect && a.effect.getComputedTiming && a.effect.getComputedTiming();
      return t && isFinite(t.endTime);
    }) : [];
    if (anims.length) await Promise.race([Promise.all(anims.map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, 2000))]);
  }

  // ---------- WebGL ----------

  function compile(gl, fs) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.bindAttribLocation(p, 0, 'aPos'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  }

  function makeTex(gl, w, h, src, data, wrap) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    if (src) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    else if (data) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.FLOAT, data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap || gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap || gl.CLAMP_TO_EDGE);
    return { t, w, h };
  }

  function makeTarget(gl, w, h, wrap) {
    const tx = makeTex(gl, w, h, null, null, wrap), fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tx.t, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { ...tx, fb };
  }

  // The glass on one canvas. Its size is the canvas's; call build() again after the canvas changes size.
  function Renderer(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true, alpha: false });
    if (!gl) throw new Error('WebGL 2 is not available');
    const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const blur = compile(gl, BLUR), copy = compile(gl, COPY), mask = compile(gl, MASK), glass = compile(gl, GLASS);
    let W = canvas.width, H = canvas.height, full = true, lastBox = null;
    const owned = [];
    const target = (w, h, wrap) => { const t = makeTarget(gl, w, h, wrap); owned.push(t); return t; };
    const pass = (prog, src, dst, setup) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.fb : null);
      gl.viewport(0, 0, dst ? dst.w : W, dst ? dst.h : H);
      gl.useProgram(prog.p);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.t);
      if (prog.u.uSrc) gl.uniform1i(prog.u.uSrc, 0);
      if (prog.u.uShape) gl.uniform1i(prog.u.uShape, 0);
      if (setup) setup(prog.u);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    let pageTex = null, soft = null, shapeTex = null, shapeKey = '', shadows = [], insets = [];

    // The page blurred by sigma device px: halved first while the blur is wide, so the kernel stays small.
    const softened = (sigma) => {
      if (sigma < 0.3) return null;
      let k = 1; while (sigma / k > 9 && k < 8) k *= 2;
      let src = pageTex, w = W, h = H;
      for (let f = 2; f <= k; f *= 2) { w = Math.ceil(W / f); h = Math.ceil(H / f); const d = target(w, h); pass(copy, src, d); src = d; }
      const s = Math.sqrt(Math.max(sigma * sigma - (k * k - 1) / 12, 0.01)) / k;
      const a = target(w, h), b = target(w, h);
      pass(blur, src, a, (u) => { gl.uniform2f(u.uStep, 1 / w, 0); gl.uniform1f(u.uSigma, s); });
      pass(blur, a, b, (u) => { gl.uniform2f(u.uStep, 0, 1 / h); gl.uniform1f(u.uSigma, s); });
      return b;
    };

    // The silhouette blurred by sigma units, as a quadrant (it is symmetric).
    const silhouette = (sigma, spread) => {
      const ext = HALF + Math.abs(spread || 0) + sigma * 3.4 + 6, N = 256, texel = ext / N;
      const m = target(N, N, gl.MIRRORED_REPEAT), a = target(N, N, gl.MIRRORED_REPEAT), b = target(N, N, gl.MIRRORED_REPEAT);
      pass(mask, shapeTex, m, (u) => { gl.uniform1f(u.uExt, ext); gl.uniform1f(u.uShapeExt, SHAPE_EXT); gl.uniform1f(u.uSpread, spread || 0); gl.uniform1f(u.uTexel, texel); });
      pass(blur, m, a, (u) => { gl.uniform2f(u.uStep, 1 / N, 0); gl.uniform1f(u.uSigma, sigma / texel); });
      pass(blur, a, b, (u) => { gl.uniform2f(u.uStep, 0, 1 / N); gl.uniform1f(u.uSigma, sigma / texel); });
      return { tex: b, ext };
    };

    // The device px round the tile and its shadows at a pose: only that box changes from frame to frame.
    const reach = (U, s) => {
      const r = (ext) => ext * U * s.scale * Math.SQRT2 + 4;
      let x0 = s.x - r(SHAPE_EXT), y0 = s.y - r(SHAPE_EXT), x1 = s.x + r(SHAPE_EXT), y1 = s.y + r(SHAPE_EXT);
      for (const sh of shadows) {
        const cy = s.y + sh.dy * U, R = r(sh.ext);
        x0 = Math.min(x0, s.x - R); x1 = Math.max(x1, s.x + R); y0 = Math.min(y0, cy - R); y1 = Math.max(y1, cy + R);
      }
      return [x0, y0, x1, y1];
    };

    return {
      maxSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      // New page pixels (a canvas the size of this one), and the look's blur, shadows and lips at U device px per unit.
      build(pageCanvas, look, U) {
        W = canvas.width; H = canvas.height; full = true;
        for (const t of owned.splice(0)) { gl.deleteTexture(t.t); gl.deleteFramebuffer(t.fb); }
        if (pageTex) gl.deleteTexture(pageTex.t);
        pageTex = null;
        pageTex = makeTex(gl, W, H, pageCanvas);          // throws a SecurityError if a cross-origin photo tainted it
        const c = look.corner || CORNER, key = `${c.radius}/${c.smooth}`;
        if (key !== shapeKey) {
          if (shapeTex) gl.deleteTexture(shapeTex.t);
          shapeTex = makeTex(gl, SHAPE_N, SHAPE_N, null, shapeField(c.radius, c.smooth)); shapeKey = key;
        }
        soft = softened(look.frost * U);
        shadows = (look.shadows || []).slice(0, 2).map(([dy, sigma, alpha, spread]) => ({ ...silhouette(sigma, spread), dy, alpha }));
        insets = (look.insets || []).slice(0, 2).map(([dx, dy, sigma, alpha]) => ({ ...silhouette(sigma, 0), dx, dy, alpha }));
      },
      // s: { x, y (device px), angle (degrees clockwise), scale, dot: [size, opacity] }. The first frame after a
      // build draws the whole canvas; later ones only the box round where the tile is and where it was.
      draw(look, U, s) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
        const box = reach(U, s);
        if (full || !lastBox) { gl.disable(gl.SCISSOR_TEST); full = false; }
        else {
          const x0 = Math.max(0, Math.floor(Math.min(box[0], lastBox[0]))), y0 = Math.max(0, Math.floor(Math.min(box[1], lastBox[1])));
          const x1 = Math.min(W, Math.ceil(Math.max(box[2], lastBox[2]))), y1 = Math.min(H, Math.ceil(Math.max(box[3], lastBox[3])));
          gl.enable(gl.SCISSOR_TEST); gl.scissor(x0, H - y1, Math.max(0, x1 - x0), Math.max(0, y1 - y0));
        }
        lastBox = box;
        gl.useProgram(glass.p); const u = glass.u;
        const bind = (i, t, loc) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t.t); gl.uniform1i(loc, i); };
        bind(0, pageTex, u.uPage); bind(1, soft || pageTex, u.uSoft); bind(2, shapeTex, u.uShape);
        bind(3, shadows[0] ? shadows[0].tex : pageTex, u.uShadowA); bind(4, shadows[1] ? shadows[1].tex : pageTex, u.uShadowB);
        bind(5, insets[0] ? insets[0].tex : pageTex, u.uInsetA); bind(6, insets[1] ? insets[1].tex : pageTex, u.uInsetB);
        gl.uniform2f(u.uRes, W, H); gl.uniform1f(u.uU, U); gl.uniform2f(u.uC, s.x, s.y);
        gl.uniform1f(u.uS, s.scale); gl.uniform1f(u.uAng, (s.angle * Math.PI) / 180); gl.uniform1f(u.uShapeExt, SHAPE_EXT);
        gl.uniform1f(u.uBevel, look.bevel); gl.uniform1f(u.uRefract, look.refract); gl.uniform1f(u.uCurve, look.curve);
        gl.uniform1f(u.uTint, look.tint); gl.uniform1f(u.uTintTone, look.tintTone ?? 1); gl.uniform1f(u.uSoftOn, soft ? 1 : 0);
        gl.uniform1f(u.uAim, look.aim === 'centre' ? 1 : 0);
        const dsp = look.disperse, band = look.smear || 0;
        let taps = 3, span = [1, 1];
        if (band > 1e-4 && look.refract > 0) {
          span = [Math.min(...dsp) - 2.3 * band, Math.max(...dsp) + 2.3 * band];
          taps = Math.min(48, Math.max(7, Math.ceil((span[1] - span[0]) / (0.75 * band))));
        }
        gl.uniform3f(u.uDisp, ...dsp); gl.uniform3f(u.uBand, band || 1, band || 1, band || 1); gl.uniform2f(u.uSpan, ...span);
        gl.uniform1i(u.uTaps, taps);
        const L = look.light, la = (L.angle * Math.PI) / 180;
        gl.uniform4f(u.uLight, L.gain, L.reach, L.curve, L.lift); gl.uniform2f(u.uLightDir, Math.cos(la), Math.sin(la));
        const R = look.rim, ra = (R.faceAngle * Math.PI) / 180;
        gl.uniform2f(u.uRim, R.width, R.alpha); gl.uniform4f(u.uRim2, R.faceWide || 0, 0, Math.cos(ra), Math.sin(ra));
        gl.uniform1f(u.uRimSoft, Math.max(R.soft || 0.5, 0.5 / (U * s.scale)));
        gl.uniform2f(u.uRimSide, R.sideNarrow || 0, R.sideDim || 0);
        const sh = (i) => (shadows[i] ? [shadows[i].dy, shadows[i].alpha, shadows[i].ext, 1] : [0, 0, 1, 0]);
        gl.uniform4f(u.uShA, ...sh(0)); gl.uniform4f(u.uShB, ...sh(1));
        const ins = (i) => (insets[i] ? [insets[i].dx, insets[i].dy, insets[i].alpha, insets[i].ext] : [0, 0, 0, 1]);
        gl.uniform4f(u.uInA, ...ins(0)); gl.uniform4f(u.uInB, ...ins(1));
        gl.uniform1f(u.uEdge, Math.max(1, (look.edge || 1) * U * s.scale));
        gl.uniform2f(u.uRimSharp, ...(look.rimSharp || [0, 0]));
        const dot = s.dot || [1, 0];
        gl.uniform4f(u.uDot, DOT.at[0], DOT.at[1], DOT.r * dot[0], dot[1]);
        gl.uniform4f(u.uDotBody, ...(s.lightPaper ? DOT.dark : DOT.light)); gl.uniform4f(u.uDotRing, ...DOT.ring);
        gl.uniform4f(u.uDotMore, DOT.ringW, DOT.shadow[0], DOT.shadow[1], DOT.shadow[2]);
        gl.uniform3f(u.uDotGlow, ...DOT.glow);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.disable(gl.SCISSOR_TEST);
      },
      dispose() {
        const ext = gl.getExtension('WEBGL_lose_context');
        if (ext) ext.loseContext();
      },
    };
  }

  // ---------- motion ----------

  // A damped spring from x0 (at rest, no speed) to x1: its value t ms after it starts.
  function spring(x0, x1, [zeta, omega], t) {
    const s = t / 1000, wd = omega * Math.sqrt(1 - zeta * zeta), A = x0 - x1;
    return x1 + Math.exp(-zeta * omega * s) * (A * Math.cos(wd * s) + ((zeta * omega * A) / wd) * Math.sin(wd * s));
  }
  const easeOut = (u) => Math.sin((Math.PI / 2) * Math.min(Math.max(u, 0), 1));

  // The tile's size over time: held (pressed in, then lifted) or landed (squashed, then back to rest).
  function scaleAt(held, since, from, t) {
    const dt = t - since;
    if (held) return dt < MOTION.pressMs ? from + (MOTION.press - from) * easeOut(dt / MOTION.pressMs) : spring(MOTION.press, MOTION.held, MOTION.lift, dt - MOTION.pressMs);
    return dt < MOTION.squashMs ? from + (MOTION.squash - from) * easeOut(dt / MOTION.squashMs) : spring(MOTION.squash, MOTION.rest, MOTION.settle, dt - MOTION.squashMs);
  }
  // The touch dot: grows in from 1.75x at 20 % as the tile is pressed, and fades out growing to 1.62x as it lands.
  function dotAt(held, since, t) {
    const dt = t - since;
    if (held) return [1 + (MOTION.dotIn[0] - 1) * (1 - easeOut(dt / MOTION.dotIn[1])), Math.min(1, 0.2 + (0.8 * dt) / MOTION.dotIn[2])];
    return [1 + (MOTION.dotOut[0] - 1) * easeOut(dt / MOTION.dotOut[1]), Math.max(0, 1 - dt / MOTION.dotOut[1])];
  }

  // ---------- the glass on one hero ----------

  const instances = new Set();
  const STYLE_ID = 'liquid-glass-style';
  function addStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const s = document.createElement('style'); s.id = STYLE_ID;
    s.textContent = `.lg-ghost { opacity: 0 !important; pointer-events: none !important; }
.lg-ghost a[href] { pointer-events: auto !important; }
.lg-canvas { position: absolute; inset: 0; width: 100%; height: 100%; z-index: -1; pointer-events: none; display: block; }
.lg-frost { position: absolute; left: 0; top: 0; z-index: 1; pointer-events: none; will-change: transform; }`;
    document.head.appendChild(s);
  }

  async function attach(hero, options = {}) {
    if (hero.liquidGlassPending) { try { (await hero.liquidGlassPending).destroy(); } catch (_) { /* it failed: nothing to undo */ } }
    if (hero.liquidGlass) hero.liquidGlass.destroy();
    const pending = start(hero, options);
    hero.liquidGlassPending = pending;
    try { return await pending; } finally { if (hero.liquidGlassPending === pending) delete hero.liquidGlassPending; }
  }

  async function start(hero, options) {
    const o = {
      look: options.look || hero.dataset.glass || 'frost',
      mode: options.mode || hero.dataset.glassMode || 'drag',
      size: +(options.size || hero.dataset.glassSize || 0),
      at: options.at || (hero.dataset.glassAt ? hero.dataset.glassAt.split(',').map(Number) : null), tune: options.tune || null,
    };
    o.dot = options.dot ?? o.mode === 'demo';
    if (!LOOKS[o.look]) throw new Error(`liquid-glass: no look "${o.look}" (prism, dome, crystal or frost)`);
    addStyle();
    const restore = { position: hero.style.position, isolation: hero.style.isolation, cursor: hero.style.cursor };
    if (getComputedStyle(hero).position === 'static') hero.style.position = 'relative';
    hero.style.isolation = 'isolate';

    let look = merge(LOOKS[o.look], o.tune);
    let destroyed = false, renderer = null, canvas = null, frostEl = null, raf = 0, visible = true, dragId = null;
    let dpr = 1, U = 1, side = 0, cw = 0, ch = 0, timer = 0, lastSize = '', building = Promise.resolve(), lightPaper = false, stroke = 0;
    const cache = new Map();
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    const DEMO = { rest: 350, lap: 3400, land: 750 };   // ms: resting, then one lap, then landing and resting

    // Where the tile is (CSS px from the hero's top left) and how it moves.
    const st = { x: 0, y: 0, angle: 0, scale: MOTION.rest, vx: 0, held: false, since: -1e9, from: MOTION.rest, grab: [0, 0],
                 target: null, homing: false, home: [0, 0], demo: o.mode === 'demo', demoT0: 0, posed: null, last: 0, prevX: 0 };

    // The headline: the marked text set in the largest type, and the block it sits in.
    const headline = () => {
      let best = null;
      for (const layer of layersOf(hero)) {
        const tw = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
        for (let t = tw.nextNode(); t; t = tw.nextNode()) {
          if (!t.data.trim()) continue;
          const size = parseFloat(getComputedStyle(t.parentElement).fontSize);
          if (!best || size > best.size) best = { size, node: t };
        }
      }
      if (!best) return null;
      let block = best.node.parentElement;
      while (block !== hero && getComputedStyle(block).display.startsWith('inline') && block.parentElement) block = block.parentElement;
      const cs = getComputedStyle(best.node.parentElement), size = parseFloat(cs.fontSize);
      const probe = document.createElement('canvas'); probe.width = probe.height = Math.ceil(size * 1.6) + 8;
      const ctx = probe.getContext('2d', { willReadFrequently: true });
      setFont(ctx, cs);
      const cap = ctx.measureText('H').actualBoundingBoxAscent, lm = ctx.measureText('l');
      // the stem: the widest run of ink across the middle of an "l"
      ctx.fillStyle = '#000'; ctx.fillText('l', size * 0.3, size * 1.3);
      const row = ctx.getImageData(0, Math.round(size * 1.3 - lm.actualBoundingBoxAscent * 0.5), probe.width, 1).data;
      let stem = 0, run = 0;
      for (let i = 3; i < row.length; i += 4) { if (row[i] > 127) stem = Math.max(stem, ++run); else run = 0; }
      return { block, cap, stem };
    };
    const textBox = () => {
      const h = headline();
      if (!h) return { x: cw * 0.3, y: ch * 0.35, w: cw * 0.4, h: ch * 0.3 };
      const hr = hero.getBoundingClientRect(), r = document.createRange();
      r.selectNodeContents(h.block);
      const b = r.getBoundingClientRect();
      return { x: b.left - hr.left - hero.clientLeft, y: b.top - hr.top - hero.clientTop, w: b.width, h: b.height };
    };

    // The demo's loop: one eased lap round the headline from its upper right, slightly out of round, like a hand's.
    const demoAt = (t) => {
      const b = textBox(), cx = b.x + b.w / 2, cy = b.y + b.h / 2, a = b.w * 0.46, bb = Math.max(b.h * 0.5, side * 0.35);
      const cycle = DEMO.rest + 130 + DEMO.lap + DEMO.land, tt = ((t % cycle) + cycle) % cycle;
      const u = Math.min(Math.max((tt - DEMO.rest - 130) / DEMO.lap, 0), 1);
      const e = u * u * u * (u * (u * 6 - 15) + 10);       // smootherstep: it starts and stops gently
      const th = -0.6 + e * 2 * Math.PI, r = 1 + 0.07 * Math.sin(2 * th + 0.9);
      return { x: cx + a * r * Math.cos(th), y: cy + bb * r * Math.sin(th), held: tt >= DEMO.rest && tt < DEMO.rest + 130 + DEMO.lap };
    };

    const clampPos = (x, y) => {
      const h = side / 2;
      return [Math.min(Math.max(x, h), Math.max(h, cw - h)), Math.min(Math.max(y, h), Math.max(h, ch - h))];
    };
    const homeOf = () => (o.at ? clampPos(o.at[0] * cw, o.at[1] * ch) : (({ x, y }) => clampPos(x, y))(demoAt(0)));

    function setHeld(held, now) {
      if (held === st.held) return;
      st.from = st.scale; st.held = held; st.since = now;
    }

    // One step of the motion; returns true while anything still moves.
    function step(now) {
      const dt = Math.min(Math.max(now - (st.last || now), 1), 50); st.last = now;
      const demo = st.demo && !reduce.matches;
      if (demo) {
        const d = demoAt(now - st.demoT0);
        [st.x, st.y] = clampPos(d.x, d.y);
        setHeld(d.held, now);
      } else if (st.target) {                       // following: an eased glide toward the pointer
        const k = 1 - Math.exp(-dt / 55);
        st.x += (st.target[0] - st.x) * k; st.y += (st.target[1] - st.y) * k;
        if (st.homing && Math.hypot(st.target[0] - st.x, st.target[1] - st.y) < 0.5) { st.target = null; st.homing = false; setHeld(false, now); }
      }
      const vx = ((st.x - st.prevX) / dt) * 1000;   // CSS px per second since the last frame, however the tile moved
      st.prevX = st.x;
      st.vx += (vx - st.vx) * (1 - Math.exp(-dt / 30));
      const unitsPerFrame = st.vx / 60 / (side / SIDE);
      st.angle = Math.max(-MOTION.maxTilt, Math.min(MOTION.maxTilt, MOTION.tilt * unitsPerFrame));
      st.scale = scaleAt(st.held, st.since, st.from, now);
      return demo || st.held || !!st.target || now - st.since < 900 || Math.abs(st.angle) > 0.01;
    }

    function pose(now) {
      if (st.posed) return st.posed;
      return { x: st.x, y: st.y, angle: st.angle, scale: st.scale, dot: o.dot ? dotAt(st.held, st.since, now) : [1, 0] };
    }

    function render(now = performance.now()) {
      const p = pose(now);
      if (renderer) renderer.draw(look, U, { x: p.x * dpr, y: p.y * dpr, angle: p.angle, scale: p.scale, dot: p.dot, lightPaper });
      else if (frostEl) frostEl.style.transform = `translate(${p.x - side / 2}px, ${p.y - side / 2}px) rotate(${p.angle}deg) scale(${p.scale})`;
    }

    function frame(now) {
      raf = 0;
      if (destroyed) return;
      const busy = st.posed ? false : step(now);
      render(now);
      if (busy && visible) raf = requestAnimationFrame(frame);
    }
    const wake = () => { if (!raf && !destroyed) raf = requestAnimationFrame(frame); };

    // ---- size and the page under the glass ----

    // The tile is the reel's share of the hero (0.2817 of its shorter side), or 2.6 times the headline's cap height if
    // that is smaller, so the letters fill at least 38 % of it (the reel's pages: 40 to 59 %); 96 to 360 px. The page under the glass is drawn at
    // the screen's full resolution, up to 24 million pixels and the GPU's texture limit.
    function measure(maxSide) {
      cw = hero.clientWidth; ch = hero.clientHeight;
      const h = unghosted(headline);
      side = o.size || Math.min(360, Math.max(96, Math.min(0.2817 * Math.min(cw, ch), h ? 2.6 * h.cap : Infinity)));
      stroke = h && h.stem ? h.stem / side : 0;   // the headline's upright strokes, as a share of the tile
      dpr = Math.min(window.devicePixelRatio || 1, 3);
      dpr *= Math.min(1, Math.sqrt(24e6 / Math.max(cw * ch * dpr * dpr, 1)), maxSide / Math.max(cw * dpr, 1), maxSide / Math.max(ch * dpr, 1));
      U = (side * dpr) / SIDE;
    }

    // Runs fn with the marked layers showing their real styles. fn must be synchronous: nothing repaints meanwhile.
    function unghosted(fn) {
      const ghosts = layersOf(hero).filter((el) => el.classList.contains('lg-ghost'));
      ghosts.forEach((el) => el.classList.remove('lg-ghost'));
      try { return fn(); } finally { ghosts.forEach((el) => el.classList.add('lg-ghost')); }
    }

    async function mirror(W, H) {
      const urls = unghosted(() => imageUrls(hero)).filter((u) => !cache.has(u));
      await Promise.all(urls.map((u) => loadImage(u).then((got) => cache.set(u, got))));
      const page = document.createElement('canvas'); page.width = W; page.height = H;
      const ctx = page.getContext('2d');
      ctx.scale(W / cw, H / ch);
      unghosted(() => paintHero(ctx, hero, cache, W / cw));
      // How light the page is where the tile travels (round the headline), for the touch dot's body.
      const b = textBox(), pad = side / 2, probe = document.createElement('canvas'); probe.width = probe.height = 16;
      const pc = probe.getContext('2d', { willReadFrequently: true });
      pc.drawImage(page, (b.x - pad) * dpr, (b.y - pad) * dpr, (b.w + 2 * pad) * dpr, (b.h + 2 * pad) * dpr, 0, 0, 16, 16);
      const px = pc.getImageData(0, 0, 16, 16).data;     // throws a SecurityError on a cross-origin photo, like WebGL would
      let sum = 0; for (let i = 0; i < px.length; i += 4) sum += (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
      lightPaper = sum / 256 > 0.6;
      return page;
    }

    function useFallback(reason) {
      if (reason) console.warn(`liquid-glass: showing a frosted CSS tile instead of the glass. ${reason}`);
      if (renderer) renderer.dispose();
      if (canvas) canvas.remove();
      renderer = null; canvas = null;
      layersOf(hero).forEach((el) => el.classList.remove('lg-ghost'));
      if (!frostEl) {
        frostEl = document.createElement('div'); frostEl.className = 'lg-frost'; frostEl.setAttribute('aria-hidden', 'true');
        hero.appendChild(frostEl);
      }
      measure(8192);          // it may fail before the glass was measured
      styleFrost();
    }

    // The frosted CSS tile: the same rim, lips and shadows, and a blur (frost veil's, or the look's if heavier).
    function styleFrost() {
      const u = side / SIDE, blurPx = Math.max(25, look.frost) * u;
      const prop = CSS.supports('backdrop-filter', 'blur(1px)') ? 'backdrop-filter' : CSS.supports('-webkit-backdrop-filter', 'blur(1px)') ? '-webkit-backdrop-filter' : null;
      Object.assign(frostEl.style, {
        width: `${side}px`, height: `${side}px`, borderRadius: `${(CORNER.radius / SIDE) * 100}%`,
        background: prop ? 'rgba(255,255,255,0.059)' : 'rgba(255,255,255,0.55)',
        boxShadow: [`inset 0 0 0 ${4.85 * u}px #fff`, `inset 0 ${-11.88 * u}px ${15.54 * u}px rgba(255,255,255,0.551)`,
                    `inset 0 ${5.36 * u}px ${9.24 * u}px rgba(255,255,255,0.903)`, `0 ${75.5 * u}px ${112 * u}px rgba(0,0,0,0.172)`,
                    `0 ${14.5 * u}px ${20.4 * u}px ${1.6 * u}px rgba(0,0,0,0.11)`].join(', '),
      });
      if (prop) frostEl.style.setProperty(prop, `blur(${blurPx}px)`);
    }

    async function build() {
      if (frostEl) { measure(8192); styleFrost(); return; }
      try {
        if (!canvas) { canvas = document.createElement('canvas'); canvas.className = 'lg-canvas'; canvas.setAttribute('aria-hidden', 'true'); }
        if (!renderer) renderer = Renderer(canvas);
        measure(renderer.maxSize);
        const W = Math.max(1, Math.round(cw * dpr)), H = Math.max(1, Math.round(ch * dpr));
        const page = await mirror(W, H);
        if (destroyed) return;
        canvas.width = W; canvas.height = H;
        canvas.style.borderRadius = getComputedStyle(hero).borderRadius;
        renderer.build(page, look, U);
        if (!canvas.isConnected) hero.insertBefore(canvas, hero.firstChild);
        layersOf(hero).forEach((el) => el.classList.add('lg-ghost'));
        canvas.style.visibility = '';
        if (o.look === 'dome' && stroke && stroke < 0.11) warn(`deep dome: the headline's upright strokes are ${Math.round(stroke * 100)} % of the tile; under 11 % they melt into its blur and the glass reads as a flat block. Use frost or prism, or a much heavier, larger headline.`);
      } catch (err) {
        useFallback(err && err.cannot ? err.message
          : err && err.name === 'SecurityError' ? 'a photo under the glass is cross-origin without CORS. Host it yourself, or add crossorigin="anonymous" and serve it with Access-Control-Allow-Origin'
          : (err && err.message) || 'WebGL 2 failed');
      }
    }

    function rebuild() {
      if (destroyed) return building;
      const fx = cw ? st.x / cw : 0, fy = ch ? st.y / ch : 0;
      building = building.then(build).then(() => {
        st.home = homeOf();
        if (!st.demo) [st.x, st.y] = clampPos(fx * cw, fy * ch);
        st.prevX = st.x;                              // a resize moves the tile without speed
        render(); wake();
      });
      return building;
    }

    // ---- pointers ----

    const local = (e) => { const r = hero.getBoundingClientRect(); return [e.clientX - r.left - hero.clientLeft, e.clientY - r.top - hero.clientTop]; };
    const inside = ([x, y]) => {
      const a = (-st.angle * Math.PI) / 180, dx = x - st.x, dy = y - st.y;
      const qx = Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) / st.scale, qy = Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) / st.scale;
      const h = side / 2, r = (CORNER.radius / SIDE) * side;
      if (qx > h || qy > h) return false;
      return qx < h - r || qy < h - r || Math.hypot(qx - (h - r), qy - (h - r)) <= r;
    };
    const interactive = (el) => el && el.closest && el.closest('a, button, input, select, textarea, label, summary, [role="button"], [contenteditable=""], [contenteditable="true"]');

    function onDown(e) {
      if (dragId !== null || e.button > 0) return;
      const p = local(e);
      if (!inside(p) || interactive(e.target)) return;
      e.preventDefault();
      dragId = e.pointerId;
      try { hero.setPointerCapture(e.pointerId); } catch (_) { /* the moves still arrive while the pointer is over the hero */ }
      st.demo = false; st.posed = null; st.target = null; st.homing = false;
      st.grab = [p[0] - st.x, p[1] - st.y];
      setHeld(true, performance.now());
      hero.style.cursor = 'grabbing';
      wake();
    }
    function onMove(e) {
      const p = local(e);
      if (dragId === e.pointerId) { [st.x, st.y] = clampPos(p[0] - st.grab[0], p[1] - st.grab[1]); wake(); return; }
      if (dragId !== null || e.pointerType !== 'mouse') return;
      if (o.mode === 'follow') {
        st.demo = false; st.posed = null; st.homing = false;
        st.target = clampPos(p[0], p[1]);
        setHeld(true, performance.now());
        wake();
      } else hero.style.cursor = inside(p) && !interactive(e.target) ? 'grab' : restore.cursor;
    }
    function onUp(e) {
      if (dragId !== e.pointerId) return;
      dragId = null;
      setHeld(false, performance.now());
      hero.style.cursor = restore.cursor;
      wake();
    }
    function onLeave(e) {      // follow mode: the tile glides home and lands
      if (o.mode !== 'follow' || e.pointerType !== 'mouse' || dragId !== null) return;
      st.target = st.home.slice(); st.homing = true;
      wake();
    }
    // Touch: claim the gesture only when it starts on the tile, so the page still scrolls everywhere else.
    function onTouchStart(e) {
      const t = e.touches[0];
      if (t && e.touches.length === 1 && inside(local(t)) && !interactive(e.target)) e.preventDefault();
    }

    // ---- start ----

    await settled(hero);
    if (destroyed) return null;
    if (!window.WebGL2RenderingContext) useFallback('this browser has no WebGL 2');
    await build();
    lastSize = `${cw}x${ch}`;
    st.home = homeOf();
    [st.x, st.y] = st.home;
    st.prevX = st.x;
    st.demoT0 = performance.now();

    hero.addEventListener('pointerdown', onDown, true);
    hero.addEventListener('pointermove', onMove);
    hero.addEventListener('pointerup', onUp);
    hero.addEventListener('pointercancel', onUp);
    hero.addEventListener('pointerleave', onLeave);
    hero.addEventListener('touchstart', onTouchStart, { passive: false, capture: true });
    const io = 'IntersectionObserver' in window ? new IntersectionObserver(([en]) => { visible = en.isIntersecting; if (visible) wake(); }) : null;
    if (io) io.observe(hero);
    // While the hero resizes (a phone's toolbar, a rotation, a window) or a font loads, the page shows its own elements
    // and the canvas hides, so nothing stretches; the rebuild puts the glass back.
    const stale = (ms) => {
      if (canvas && !frostEl) { canvas.style.visibility = 'hidden'; layersOf(hero).forEach((el) => el.classList.remove('lg-ghost')); }
      clearTimeout(timer); timer = setTimeout(rebuild, ms);
    };
    const ro = 'ResizeObserver' in window ? new ResizeObserver(() => {
      const key = `${hero.clientWidth}x${hero.clientHeight}`;
      if (key === lastSize) return;
      lastSize = key; stale(120);
    }) : null;
    if (ro) ro.observe(hero);
    const onFonts = () => stale(60);
    if (document.fonts) document.fonts.addEventListener('loadingdone', onFonts);
    render(); wake();

    const api = {
      element: hero,
      get look() { return o.look; },
      get fallback() { return !renderer; },
      get canvas() { return canvas; },
      get tile() { return { x: st.x, y: st.y, size: side, angle: st.angle, scale: st.scale, stroke }; },
      // Redraws the page into a scratch canvas as a browser with these canvas abilities would ({ filter: false,
      // fontVariantCaps: false } is Safari's), and returns why that browser would fall back, or ''.
      audit(caps) {
        const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(cw)); c.height = Math.max(1, Math.round(ch));
        const x = c.getContext('2d', { willReadFrequently: true });
        try { unghosted(() => paintHero(x, hero, cache, 1, Object.assign({ filter: 'filter' in x, fontVariantCaps: 'fontVariantCaps' in x }, caps))); return ''; }
        catch (err) { return (err && err.message) || String(err); }
      },
      // Changes the look; the tile keeps its place.
      setLook(name, tune) {
        if (!LOOKS[name]) throw new Error(`liquid-glass: no look "${name}"`);
        o.look = name; look = merge(LOOKS[name], tune);
        return rebuild();
      },
      // Redraws the page under the glass: call it after you change marked text, images or styles.
      refresh: () => rebuild(),
      // Holds the tile at an exact pose (for stills): x, y in CSS px from the hero's top left.
      pose(p) {
        st.demo = false; st.target = null;
        st.posed = { x: p.x ?? st.x, y: p.y ?? st.y, angle: p.angle || 0, scale: p.scale ?? MOTION.rest, dot: p.dot || [1, 0] };
        render();
      },
      // Lets go of a pose: the tile rests there, or the demo loop starts again with release(true).
      release(demo) {
        if (st.posed) { st.x = st.prevX = st.posed.x; st.y = st.posed.y; }
        st.posed = null;
        if (demo) { st.demo = true; st.demoT0 = performance.now(); }
        wake();
      },
      destroy() {
        if (destroyed) return;            // a second call (React's StrictMode makes one) must not undo a newer glass
        destroyed = true; cancelAnimationFrame(raf); clearTimeout(timer);
        hero.removeEventListener('pointerdown', onDown, true);
        hero.removeEventListener('pointermove', onMove);
        hero.removeEventListener('pointerup', onUp);
        hero.removeEventListener('pointercancel', onUp);
        hero.removeEventListener('pointerleave', onLeave);
        hero.removeEventListener('touchstart', onTouchStart, { capture: true });
        if (document.fonts) document.fonts.removeEventListener('loadingdone', onFonts);
        if (ro) ro.disconnect();
        if (io) io.disconnect();
        if (renderer) renderer.dispose();
        if (canvas) canvas.remove();
        if (frostEl) frostEl.remove();
        layersOf(hero).forEach((el) => el.classList.remove('lg-ghost'));
        Object.assign(hero.style, restore);
        instances.delete(api);
        if (hero.liquidGlass === api) delete hero.liquidGlass;
      },
    };
    hero.liquidGlass = api;
    instances.add(api);
    hero.dispatchEvent(new CustomEvent('glass:ready', { detail: api }));
    return api;
  }

  function merge(a, b) {
    const out = { ...a };
    for (const k of Object.keys(b || {})) out[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) ? merge(a[k] || {}, b[k]) : b[k];
    return out;
  }

  // Every [data-glass] element on the page attaches itself; LiquidGlass.ready resolves when they all have.
  let ready = Promise.resolve([]);
  if (typeof document !== 'undefined') {
    const auto = () => Promise.all([...document.querySelectorAll('[data-glass]')].filter((el) => !el.liquidGlass).map((el) => attach(el).catch((e) => console.error(e))));
    ready = document.readyState === 'loading' ? new Promise((r) => document.addEventListener('DOMContentLoaded', () => auto().then(r), { once: true })) : auto();
  }

  const LiquidGlass = { attach, LOOKS, get ready() { return ready; }, get instances() { return [...instances]; } };
  if (typeof window !== 'undefined') window.LiquidGlass = LiquidGlass;
  if (typeof module === 'object' && module.exports) module.exports = LiquidGlass;
})();
