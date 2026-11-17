"use client";

import { useEffect, useRef } from "react";
import { hexToRgb } from "@/lib/videoEdit";

interface Props {
  video: HTMLVideoElement | null;
  color: string;
  similarity: number; // 1..100
  smoothness: number; // 0..100
  className?: string;
  style?: React.CSSProperties;
}

const VERTEX = `
attribute vec2 pos;
varying vec2 uv;
void main() {
  uv = vec2((pos.x + 1.0) * 0.5, 1.0 - (pos.y + 1.0) * 0.5);
  gl_Position = vec4(pos, 0.0, 1.0);
}`;

// Same maths as FFmpeg's colorkey filter (used by the export): distance in RGB,
// alpha ramps from `similarity` over `blend`. Keyed pixels show the black canvas.
const FRAGMENT = `
precision mediump float;
uniform sampler2D tex;
uniform vec3 keyColor;
uniform float similarity;
uniform float blend;
varying vec2 uv;
void main() {
  vec4 c = texture2D(tex, uv);
  vec3 d = c.rgb - keyColor;
  float diff = sqrt(dot(d, d) / 3.0);
  float a = blend > 0.0001 ? clamp((diff - similarity) / blend, 0.0, 1.0) : (diff > similarity ? 1.0 : 0.0);
  gl_FragColor = vec4(c.rgb * a, 1.0);
}`;

function compile(gl: WebGLRenderingContext, type: number, src: string) {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) || "shader compile failed");
  }
  return shader;
}

/**
 * Live preview of "Remove color": draws the playing <video> through a colour-key
 * shader. Sized and transformed by the parent exactly like the <video> element.
 */
export default function ChromaKeyCanvas({ video, color, similarity, smoothness, className, style }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const paramsRef = useRef({ color, similarity, smoothness });
  paramsRef.current = { color, similarity, smoothness };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !video) return;
    const gl = canvas.getContext("webgl", { premultipliedAlpha: false, preserveDrawingBuffer: false });
    if (!gl) return;

    let program: WebGLProgram;
    try {
      program = gl.createProgram()!;
      gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
      gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("link failed");
    } catch (err) {
      console.error("Chroma key preview unavailable:", err);
      return;
    }
    gl.useProgram(program);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const posLoc = gl.getAttribLocation(program, "pos");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const keyLoc = gl.getUniformLocation(program, "keyColor");
    const simLoc = gl.getUniformLocation(program, "similarity");
    const blendLoc = gl.getUniformLocation(program, "blend");

    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (video.readyState < 2 || !video.videoWidth) return;

      // Backing store: displayed size x DPR, never more than the source resolution
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const cssW = canvas.clientWidth || rect.width;
      const cssH = canvas.clientHeight || rect.height;
      const w = Math.max(1, Math.round(Math.min(cssW * dpr, video.videoWidth)));
      const h = Math.max(1, Math.round(Math.min(cssH * dpr, video.videoHeight)));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);

      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
      } catch {
        return; // frame not decodable yet
      }
      const p = paramsRef.current;
      const [r, g, b] = hexToRgb(p.color);
      gl.uniform3f(keyLoc, r / 255, g / 255, b / 255);
      gl.uniform1f(simLoc, p.similarity / 100);
      gl.uniform1f(blendLoc, p.smoothness / 100);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      gl.deleteTexture(tex);
      gl.deleteBuffer(buf);
      gl.deleteProgram(program);
    };
  }, [video]);

  return <canvas ref={canvasRef} className={className} style={style} />;
}
