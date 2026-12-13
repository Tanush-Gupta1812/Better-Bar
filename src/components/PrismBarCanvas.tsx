import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef } from "react";

interface PrismBarCanvasProps {
  borderRadius: number;
  windowLabel?: "bar" | "flyout" | "dock" | "status_pill";
  pauseCapture?: boolean;
  gpuPreference?: "auto" | "dgpu" | "igpu";
  acPluggedIn?: boolean;
}

const VS = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = a_pos * 0.5 + 0.5;
  v_uv.y = 1.0 - v_uv.y;
}`;

// Prism Warp shader:
// - 1:1 desktop texture alignment in the middle (no zoom-out)
// - Outer ~28% rim bends inward along the capsule/rounded-box normal
// - RGB chromatic dispersion (Red bends most, Blue least)
const FS = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_res;
uniform float u_rad;
in vec2 v_uv;
out vec4 outColor;

float sdRoundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec2 sdNormal(vec2 p, vec2 b, float r) {
  float eps = 1.0;
  float dx = sdRoundedBox(p + vec2(eps, 0.0), b, r) - sdRoundedBox(p - vec2(eps, 0.0), b, r);
  float dy = sdRoundedBox(p + vec2(0.0, eps), b, r) - sdRoundedBox(p - vec2(0.0, eps), b, r);
  vec2 g = vec2(dx, dy);
  return length(g) > 1e-4 ? normalize(g) : vec2(0.0);
}

void main() {
  vec2 px = v_uv * u_res;
  vec2 halfSize = u_res * 0.5;
  vec2 p = px - halfSize;
  float rad = min(u_rad, min(halfSize.x, halfSize.y));

  float d = sdRoundedBox(p, halfSize, rad);
  if (d > 0.0) {
    discard;
  }

  float distIn = -d;
  float minSide = min(u_res.x, u_res.y);
  float rimDepth = clamp(minSide * 0.30, 12.0, 24.0);
  float t = clamp(1.0 - distIn / max(rimDepth, 1.0), 0.0, 1.0);
  // Smooth C1 transition from flat center to bent prism rim (no seam)
  float bend = t * t * (3.0 - 2.0 * t);

  vec2 n = sdNormal(p, halfSize, rad);
  float pull = bend * (rimDepth * 0.42);

  vec2 uvR = clamp((px - n * pull * 1.32) / u_res, 0.001, 0.999);
  vec2 uvG = clamp((px - n * pull * 1.00) / u_res, 0.001, 0.999);
  vec2 uvB = clamp((px - n * pull * 0.72) / u_res, 0.001, 0.999);

  // Input texture is raw Windows BGRA, so .b = R, .g = G, .r = B
  vec2 texel = (0.55 + bend * 0.85) / u_res;
  vec3 col = vec3(0.0);
  col.r = (
    texture(u_tex, uvR + vec2(-texel.x, -texel.y)).b +
    texture(u_tex, uvR + vec2( texel.x, -texel.y)).b +
    texture(u_tex, uvR + vec2(-texel.x,  texel.y)).b +
    texture(u_tex, uvR + vec2( texel.x,  texel.y)).b
  ) * 0.25;
  col.g = (
    texture(u_tex, uvG + vec2(-texel.x, -texel.y)).g +
    texture(u_tex, uvG + vec2( texel.x, -texel.y)).g +
    texture(u_tex, uvG + vec2(-texel.x,  texel.y)).g +
    texture(u_tex, uvG + vec2( texel.x,  texel.y)).g
  ) * 0.25;
  col.b = (
    texture(u_tex, uvB + vec2(-texel.x, -texel.y)).r +
    texture(u_tex, uvB + vec2( texel.x, -texel.y)).r +
    texture(u_tex, uvB + vec2(-texel.x,  texel.y)).r +
    texture(u_tex, uvB + vec2( texel.x,  texel.y)).r
  ) * 0.25;

  // Subtle dark glass tint in the center so foreground text stays legible
  float centerMask = 1.0 - bend * 0.65;
  col = mix(col, vec3(0.08, 0.09, 0.12), 0.24 * centerMask);

  // Crisp upper-left specular rim bevel
  float rimLine = smoothstep(2.0, 0.0, distIn);
  float bevel = clamp(dot(n, normalize(vec2(-0.7, -0.7))) * 0.5 + 0.5, 0.0, 1.0);
  col += vec3(0.96, 0.98, 1.0) * rimLine * (0.35 + 0.45 * bevel);

  outColor = vec4(col, 1.0);
}`;

export function PrismBarCanvas({
  borderRadius,
  windowLabel = "bar",
  pauseCapture = false,
  gpuPreference = "auto",
  acPluggedIn = true,
}: PrismBarCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pauseRef = useRef(pauseCapture);
  pauseRef.current = pauseCapture;

  const powerPreference: WebGLPowerPreference | undefined =
    gpuPreference === "dgpu"
      ? "high-performance"
      : gpuPreference === "igpu"
      ? "low-power"
      : acPluggedIn
      ? "high-performance"
      : "low-power";

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const gl =
      (gpuPreference !== "auto"
        ? canvas.getContext("webgl2", {
            alpha: true,
            premultipliedAlpha: false,
            powerPreference,
          })
        : null) ??
      canvas.getContext("webgl2", {
        alpha: true,
        premultipliedAlpha: false,
      });
    if (!gl) return;

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VS);
    const fs = compile(gl.FRAGMENT_SHADER, FS);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );
    const posLoc = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const resLoc = gl.getUniformLocation(prog, "u_res");
    const radLoc = gl.getUniformLocation(prog, "u_rad");

    let alive = true;
    let rafId = 0;
    let inFlight = false;
    let hasTexture = false;

    const frame = async () => {
      if (!alive) return;
      if (!inFlight && (!pauseRef.current || !hasTexture)) {
        inFlight = true;
        try {
          const rect = parent.getBoundingClientRect();
          const dpr = window.devicePixelRatio || 1;
          const offsetX = Math.round(rect.left * dpr);
          const offsetY = Math.round(rect.top * dpr);
          const physW = Math.max(1, Math.round(rect.width * dpr));
          const physH = Math.max(1, Math.round(rect.height * dpr));

          const raw = await invoke<ArrayBuffer>("capture_bar_backdrop", {
            windowLabel,
            offsetX,
            offsetY,
            width: physW,
            height: physH,
          });

          if (alive && raw && raw.byteLength >= 12) {
            const dv = new DataView(raw);
            const texW = dv.getUint32(0, true);
            const texH = dv.getUint32(4, true);
            if (texW > 0 && texH > 0 && raw.byteLength >= 8 + texW * texH * 4) {
              const cw = Math.max(1, Math.ceil(rect.width));
              const ch = Math.max(1, Math.ceil(rect.height));
              if (canvas.width !== cw || canvas.height !== ch) {
                canvas.width = cw;
                canvas.height = ch;
              }

              const pixels = new Uint8Array(raw, 8, texW * texH * 4);
              gl.bindTexture(gl.TEXTURE_2D, tex);
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, texW, texH, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

              gl.viewport(0, 0, cw, ch);
              gl.clearColor(0, 0, 0, 0);
              gl.clear(gl.COLOR_BUFFER_BIT);
              gl.uniform2f(resLoc, cw, ch);
              gl.uniform1f(radLoc, borderRadius);
              gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
              hasTexture = true;
            }
          }
        } catch {
          // Ignore transient capture errors
        } finally {
          inFlight = false;
        }
      }

      if (alive) {
        rafId = window.requestAnimationFrame(() => void frame());
      }
    };

    rafId = window.requestAnimationFrame(() => void frame());

    return () => {
      alive = false;
      window.cancelAnimationFrame(rafId);
      gl.deleteTexture(tex);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [borderRadius, windowLabel, powerPreference]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 w-full h-full rounded-[inherit] z-0"
    />
  );
}
