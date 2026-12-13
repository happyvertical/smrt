<!--
  Internal: WebGL2 turntable for one glTF model. The URL was already checked by
  the media preview.
-->
<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onMount } from 'svelte';
import { parseGltfOrGlbBuffer } from './glb-parser.js';
import { Q } from './strings.js';

export interface Props {
  src: string;
  label: string;
  onfail: () => void;
}

const { src, label, onfail }: Props = $props();
const { t } = useI18n();

const MAX_BYTES = 50 * 1024 * 1024;
let canvas = $state<HTMLCanvasElement | null>(null);
let ready = $state(false);
let yaw = 0.6;
let pitch = 0.35;
let distance = 2.8;
let drag: { x: number; y: number } | null = null;
let draw: (() => void) | null = null;

function turn(dx: number, dy: number, zoom = 0) {
  yaw += dx;
  pitch = Math.max(-1.4, Math.min(1.4, pitch + dy));
  distance = Math.max(1.2, Math.min(8, distance + zoom));
  draw?.();
}

function reset() {
  yaw = 0.6;
  pitch = 0.35;
  distance = 2.8;
  draw?.();
}

function onkeydown(event: KeyboardEvent) {
  const moves: Record<string, [number, number, number]> = {
    ArrowLeft: [-0.15, 0, 0],
    ArrowRight: [0.15, 0, 0],
    ArrowUp: [0, 0.12, 0],
    ArrowDown: [0, -0.12, 0],
    '+': [0, 0, -0.25],
    '=': [0, 0, -0.25],
    '-': [0, 0, 0.25],
  };
  const move = moves[event.key];
  if (!move) return;
  event.preventDefault();
  turn(...move);
}

const VERTEX = `#version 300 es
in vec3 aPos;
in vec3 aNormal;
uniform mat4 uMvp;
uniform mat3 uNormalMat;
out vec3 vNormal;
void main() {
  vNormal = normalize(uNormalMat * aNormal);
  gl_Position = uMvp * vec4(aPos, 1.0);
}`;
const FRAGMENT = `#version 300 es
precision mediump float;
in vec3 vNormal;
out vec4 outColor;
void main() {
  float key = max(dot(normalize(vNormal), normalize(vec3(0.5, 0.8, 0.7))), 0.0);
  float fill = max(dot(normalize(vNormal), normalize(vec3(-0.6, -0.3, 0.4))), 0.0) * 0.25;
  outColor = vec4(vec3(0.76, 0.80, 0.86) * (0.3 + key * 0.65 + fill), 1.0);
}`;

onMount(() => {
  const abort = new AbortController();
  let gl: WebGL2RenderingContext | null = null;

  async function start() {
    gl = canvas?.getContext('webgl2', { antialias: true }) ?? null;
    if (!gl || !canvas) throw new Error('WebGL2 is not available.');
    const response = await fetch(src, {
      credentials: 'same-origin',
      signal: abort.signal,
    });
    if (!response.ok) throw new Error('The model could not be loaded.');
    if (Number(response.headers.get('content-length') ?? 0) > MAX_BYTES)
      throw new Error('The model is too large to preview.');
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > MAX_BYTES)
      throw new Error('The model is too large to preview.');
    if (abort.signal.aborted) return;
    const mesh = parseGltfOrGlbBuffer(buffer);
    const context = gl;
    const program = context.createProgram();
    for (const [type, source] of [
      [context.VERTEX_SHADER, VERTEX],
      [context.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const shader = context.createShader(type);
      if (!shader || !program) throw new Error('The renderer failed.');
      context.shaderSource(shader, source);
      context.compileShader(shader);
      context.attachShader(program, shader);
    }
    context.linkProgram(program);
    if (!context.getProgramParameter(program, context.LINK_STATUS))
      throw new Error('The renderer failed.');
    const vertices = context.createVertexArray();
    context.bindVertexArray(vertices);
    for (const [name, data] of [
      ['aPos', mesh.positions],
      ['aNormal', mesh.normals],
    ] as const) {
      context.bindBuffer(context.ARRAY_BUFFER, context.createBuffer());
      context.bufferData(context.ARRAY_BUFFER, data, context.STATIC_DRAW);
      const location = context.getAttribLocation(program, name);
      context.enableVertexAttribArray(location);
      context.vertexAttribPointer(location, 3, context.FLOAT, false, 0, 0);
    }
    const mvpAt = context.getUniformLocation(program, 'uMvp');
    const normalAt = context.getUniformLocation(program, 'uNormalMat');
    draw = () => {
      if (!canvas) return;
      const { width, height } = canvas;
      context.viewport(0, 0, width, height);
      context.clearColor(0, 0, 0, 0);
      context.clear(context.COLOR_BUFFER_BIT | context.DEPTH_BUFFER_BIT);
      context.enable(context.DEPTH_TEST);
      context.useProgram(program);
      context.bindVertexArray(vertices);
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      const r = [cy, 0, -sy, sy * sp, cp, cy * sp, sy * cp, -sp, cy * cp];
      const aspect = width / Math.max(height, 1);
      const f = 1 / Math.tan((45 * Math.PI) / 360);
      const near = 0.1;
      const far = 50;
      const nf = 1 / (near - far);
      // Perspective * translate(0, 0, -distance) * rotation, column-major.
      const depth = (far + near) * nf;
      context.uniformMatrix4fv(mvpAt, false, [
        (f / aspect) * r[0],
        f * r[1],
        depth * r[2],
        -r[2],
        (f / aspect) * r[3],
        f * r[4],
        depth * r[5],
        -r[5],
        (f / aspect) * r[6],
        f * r[7],
        depth * r[8],
        -r[8],
        0,
        0,
        depth * -distance + 2 * far * near * nf,
        distance,
      ]);
      context.uniformMatrix3fv(normalAt, false, r);
      context.drawArrays(context.TRIANGLES, 0, mesh.vertexCount);
    };
    ready = true;
    draw();
  }

  start().catch(() => {
    if (!abort.signal.aborted) onfail();
  });

  return () => {
    abort.abort();
    draw = null;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  };
});
</script>

<div class="smrt-project-question-model__root" data-model-ready={ready}>
  <!-- svelte-ignore a11y_no_interactive_element_to_noninteractive_role -->
  <canvas
    bind:this={canvas}
    width={360}
    height={220}
    tabindex="0"
    role="application"
    aria-label={t(Q['projects.questions.model_instructions'], { label })}
    {onkeydown}
    onpointerdown={(event) => {
      drag = { x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }}
    onpointermove={(event) => {
      if (!drag) return;
      turn((event.clientX - drag.x) * 0.01, (event.clientY - drag.y) * 0.01);
      drag = { x: event.clientX, y: event.clientY };
    }}
    onpointerup={() => (drag = null)}
    onpointercancel={() => (drag = null)}
  ></canvas>
  <Button type="button" variant="ghost" size="sm" onclick={reset}>
    {t(Q['projects.questions.model_reset'])}
  </Button>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-project-question-model__root {
    display: grid;
    gap: var(--smrt-spacing-2);
    justify-items: start;
  }
  canvas {
    width: 100%;
    max-width: 22.5rem;
    height: 13.75rem;
    cursor: grab;
    touch-action: none;
  }
}
@layer smrt.theme {
  canvas {
    background: var(--smrt-color-surface-container-highest);
    border-radius: var(--smrt-radius-small);
  }
}
</style>
