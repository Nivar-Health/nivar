"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

// Slow teal light seen through fluted glass. Brightness tops out near --teal, so white text keeps
// its contrast anywhere on the panel.
const FRAG = `
precision mediump float;
uniform vec2 r;
uniform float t;
void main() {
  vec2 uv = gl_FragCoord.xy / r;
  float rib = fract(gl_FragCoord.x / 26.0);
  uv.x += (rib - 0.5) * 0.11;
  float n = sin(uv.x * 3.1 + t * 0.22) * 0.5 + sin(uv.y * 2.3 - t * 0.17 + uv.x * 1.9) * 0.5;
  float glow = smoothstep(-0.5, 1.0, n + uv.y * 0.7);
  vec3 c = mix(vec3(0.004, 0.196, 0.243), vec3(0.004, 0.298, 0.369), uv.y);
  c = mix(c, vec3(0.004, 0.416, 0.502), glow * 0.85);
  c += vec3(0.373, 0.839, 0.651) * 0.07 * smoothstep(0.6, 1.0, glow);
  c *= 0.93 + 0.07 * smoothstep(0.0, 0.12, rib);
  gl_FragColor = vec4(c, 1.0);
}`;
const VERT =
  "attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }";

/**
 * Decorative animated background for a filled teal panel. Fills its positioned parent; the parent's
 * own bg-primary shows until (or instead of, without WebGL) the first frame. Draws one still frame
 * under reduced motion, and stops while off screen.
 */
export function ShaderBackdrop({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const gl = canvas?.getContext("webgl", { antialias: false, alpha: false });
    if (!canvas || !gl) return;

    const prog = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, VERT],
      [gl.FRAGMENT_SHADER, FRAG],
    ] as const) {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      gl.attachShader(prog, sh);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const uR = gl.getUniformLocation(prog, "r");
    const uT = gl.getUniformLocation(prog, "t");

    const draw = (ms: number) => {
      // CSS pixels are plenty for a soft gradient; no device-pixel scaling keeps it cheap on phones.
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
      gl.uniform2f(uR, w, h);
      gl.uniform1f(uT, ms / 1000);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      canvas.style.opacity = "1";
    };

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      draw(0);
      const still = new ResizeObserver(() => draw(0));
      still.observe(canvas);
      return () => still.disconnect();
    }

    let frame = 0;
    const loop = (ms: number) => {
      draw(ms);
      frame = requestAnimationFrame(loop);
    };
    const seen = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (entry.isIntersecting) frame = requestAnimationFrame(loop);
    });
    seen.observe(canvas);
    return () => {
      seen.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <canvas
      ref={ref}
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0 size-full opacity-0 transition-opacity duration-700",
        className,
      )}
    />
  );
}
