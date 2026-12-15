// Blockloom 2D. World and clip space use +Y up, with positive Z rotation counterclockwise.
// The same geometry drives picking, the editor and play. No project code or paths enter shaders.
function shapes(scene) {
  const visible = [];
  for (const actor of scene.actors) {
    let placement, visual, render;
    for (const c of actor.components) {
      if (c.component === "Place") placement = c.placement;
      if (c.component === "Look") visual = c.visual;
      if (c.component === "Render") render = c;
    }
    if (!placement || render?.visible === false || !visual) continue;
    const circle = visual.shape === "Circle";
    if (!circle && visual.shape !== "Rect") continue;
    const [x, y, z] = placement.position;
    const angle = (placement.rotation[2] * Math.PI) / 180;
    const [sx, sy] = placement.stretch ?? [1, 1];
    const w = (circle ? visual.radius : visual.size[0] / 2) * Math.abs(sx * placement.scale);
    const h = (circle ? visual.radius : visual.size[1] / 2) * Math.abs(sy * placement.scale);
    if (!(w > 0 && h > 0)) continue;
    visible.push({
      actor,
      x,
      y,
      w,
      h,
      c: Math.cos(angle),
      s: Math.sin(angle),
      circle,
      depth: z + (render?.layer ?? 0),
      color: visual.color,
    });
  }
  return visible.sort((a, b) => a.depth - b.depth);
}

export function pickActor(scene, x, y) {
  const items = shapes(scene);
  for (let i = items.length - 1; i >= 0; i--) {
    const a = items[i];
    const dx = x - a.x,
      dy = y - a.y;
    const u = (a.c * dx + a.s * dy) / a.w;
    const v = (a.c * dy - a.s * dx) / a.h;
    if (a.circle ? u * u + v * v <= 1 : Math.max(Math.abs(u), Math.abs(v)) <= 1) return a.actor;
  }
  return null;
}

function rgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [((value >>> 16) & 255) / 255, ((value >>> 8) & 255) / 255, (value & 255) / 255];
}

// Each instance carries a center, half extents, rotation, shape, stroke, color and projection.
const sizes = [4, 4, 4, 2];
const stride = sizes.reduce((a, b) => a + b);
const strideBytes = stride * 4;
const selectedInk = [1, 0.62, 0.11];
const axes = [
  [0.35, 0.72, 0.36],
  [0.9, 0.28, 0.3],
];

class Batch {
  data = new Float32Array(stride * 256);

  add(x, y, w, h, c, s, circle, line, color, opacity) {
    const offset = this.count++ * stride;
    if (offset === this.data.length) {
      const grown = new Float32Array(offset * 2);
      grown.set(this.data);
      this.data = grown;
    }
    this.data.set(
      [
        x,
        y,
        w,
        h,
        c,
        s,
        +circle,
        line,
        color[0],
        color[1],
        color[2],
        opacity,
        2 / this.width,
        2 / this.height,
      ],
      offset,
    );
  }

  grid(zoom, center) {
    // Mirror the native editor's ten subdivisions and origin axes.
    const luminance = this.background.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    const ink =
      luminance[0] * 0.2126 + luminance[1] * 0.7152 + luminance[2] * 0.0722 > 0.35 ? [0, 0, 0] : [1, 1, 1];
    let spacing = zoom;
    while (spacing < 8) spacing *= 10;
    // Keep the dense end of each zoom interval from overpowering small sprites.
    const minor = Math.min(0.16, spacing / 120);
    for (let axis = 0; axis < 2; axis++) {
      const offset = center[axis] * zoom;
      const half = (axis ? this.height : this.width) / 2;
      const start = Math.ceil((offset - half) / spacing);
      const count = Math.ceil((2 * half) / spacing);
      for (let i = 0; i <= count; i++) {
        const index = start + i;
        const pos = index * spacing - offset;
        const color = index === 0 ? axes[axis] : ink;
        const alpha = index === 0 ? 0.9 : index % 10 === 0 ? 0.28 : minor;
        this.add(
          axis ? 0 : pos,
          axis ? pos : 0,
          axis ? this.width / 2 : 0.5,
          axis ? 0.5 : this.height / 2,
          1,
          0,
          false,
          0,
          color,
          alpha,
        );
      }
    }
  }

  fill(scene, { center = [0, 0], zoom = 1, grid, selected }, width, height) {
    if (!(Number.isFinite(zoom) && zoom > 0)) throw new Error("Invalid zoom: reset the view");
    this.width = width;
    this.height = height;
    this.count = 0;
    this.background = rgb(scene.world.background);
    if (grid) this.grid(zoom, center);
    let outline;
    for (const a of shapes(scene)) {
      const x = (a.x - center[0]) * zoom,
        y = (a.y - center[1]) * zoom;
      const w = a.w * zoom,
        h = a.h * zoom;
      if (
        Math.abs(x) > width / 2 + Math.abs(a.c) * w + Math.abs(a.s) * h + 2 ||
        Math.abs(y) > height / 2 + Math.abs(a.s) * w + Math.abs(a.c) * h + 2
      )
        continue;
      this.add(x, y, w, h, a.c, a.s, a.circle, 0, rgb(a.color), 1);
      if (a.actor.id === selected) outline = [x, y, w, h, a.c, a.s, a.circle];
    }
    if (outline) this.add(...outline, 1, selectedInk, 1);
  }
}

const wgsl = `
struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) local: vec2f,
  @location(1) shape: vec4f,
  @location(2) color: vec4f,
}

@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) rect: vec4f,
    @location(1) style: vec4f, @location(2) color: vec4f, @location(3) projection: vec2f) -> Vertex {
  let corner = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0;
  let p = corner * (rect.zw + vec2f(1.0 + style.w));
  let rotated = mat2x2f(style.xy, vec2f(-style.y, style.x)) * p;
  return Vertex(vec4f((rect.xy + rotated) * projection, 0.0, 1.0), p, vec4f(rect.zw, style.zw), color);
}

@fragment fn fragment(v: Vertex) -> @location(0) vec4f {
  let edge = abs(v.local) - v.shape.xy;
  let ellipse = length(v.local / v.shape.xy) - 1.0;
  let d = select(max(edge.x, edge.y), ellipse, v.shape.z > 0.0);
  let width = max(fwidth(d), 0.000001);
  let filled = 0.5 - d / width;
  let stroke = 0.5 + v.shape.w / max(length(dpdx(v.local)), 0.000001) - abs(d) / width;
  let coverage = clamp(select(filled, stroke, v.shape.w > 0.0), 0.0, 1.0);
  return vec4f(v.color.rgb, v.color.a * coverage);
}
`;

async function webGPU(canvas, adapter, fail) {
  const device = await adapter.requestDevice();
  let context;
  try {
    const format = navigator.gpu.getPreferredCanvasFormat();
    const module = device.createShaderModule({ code: wgsl });
    let offset = 0;
    const attributes = sizes.map((n, shaderLocation) => {
      const attribute = { shaderLocation, offset, format: "float32x" + n };
      offset += n * 4;
      return attribute;
    });
    const blend = { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" };
    const pipeline = await device.createRenderPipelineAsync({
      layout: "auto",
      vertex: {
        module,
        entryPoint: "vertex",
        buffers: [{ arrayStride: strideBytes, stepMode: "instance", attributes }],
      },
      fragment: {
        module,
        entryPoint: "fragment",
        targets: [
          { format, blend: { color: blend, alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" } } },
        ],
      },
      primitive: { topology: "triangle-strip" },
    });
    context = canvas.getContext("webgpu");
    context.configure({ device, format, alphaMode: "opaque" });
    device.lost.then((info) => {
      if (info.reason !== "destroyed") fail();
    });
    device.addEventListener("uncapturederror", fail);
    let buffer;
    return {
      backend: "WebGPU",
      limit: device.limits.maxTextureDimension2D,
      draw(batch) {
        if (!buffer || buffer.size < batch.data.byteLength) {
          buffer?.destroy();
          buffer = device.createBuffer({
            size: batch.data.byteLength,
            usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
          });
        }
        if (batch.count) device.queue.writeBuffer(buffer, 0, batch.data, 0, batch.count * stride);
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: context.getCurrentTexture().createView(),
              loadOp: "clear",
              storeOp: "store",
              clearValue: [...batch.background, 1],
            },
          ],
        });
        pass.setPipeline(pipeline);
        pass.setVertexBuffer(0, buffer);
        pass.draw(4, batch.count);
        pass.end();
        device.queue.submit([encoder.finish()]);
      },
      destroy() {
        device.removeEventListener("uncapturederror", fail);
        context.unconfigure();
        buffer?.destroy();
        device.destroy();
      },
    };
  } catch (error) {
    device.destroy();
    throw error;
  }
}

const glVertex = `#version 300 es
layout(location=0) in vec4 rect;
layout(location=1) in vec4 style;
layout(location=2) in vec4 tint;
layout(location=3) in vec2 projection;
out vec2 local;
out vec4 shape;
out vec4 color;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  local = corner * (rect.zw + 1.0 + style.w);
  vec2 rotated = mat2(style.xy, -style.y, style.x) * local;
  gl_Position = vec4((rect.xy + rotated) * projection, 0.0, 1.0);
  shape = vec4(rect.zw, style.zw);
  color = tint;
}`;

const glFragment = `#version 300 es
precision highp float;
in vec2 local;
in vec4 shape;
in vec4 color;
out vec4 outputColor;
void main() {
  vec2 edge = abs(local) - shape.xy;
  float ellipse = length(local / shape.xy) - 1.0;
  float d = shape.z > 0.0 ? ellipse : max(edge.x, edge.y);
  float width = max(fwidth(d), 0.000001);
  float filled = 0.5 - d / width;
  float stroke = 0.5 + shape.w / max(length(dFdx(local)), 0.000001) - abs(d) / width;
  float coverage = clamp(shape.w > 0.0 ? stroke : filled, 0.0, 1.0);
  outputColor = vec4(color.rgb, color.a * coverage);
}`;

function webGL(canvas, fail) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false });
  if (!gl) throw new Error("Game View unavailable: enable WebGPU or WebGL2 and reload");
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, glVertex],
    [gl.FRAGMENT_SHADER, glFragment],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    throw new Error("Game View shader failed: update the browser and reload");
  }
  gl.useProgram(program);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  let offset = 0;
  sizes.forEach((n, i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, n, gl.FLOAT, false, strideBytes, offset);
    gl.vertexAttribDivisor(i, 1);
    offset += n * 4;
  });
  canvas.addEventListener("webglcontextlost", fail);
  let allocated = 0;
  return {
    backend: "WebGL2",
    limit: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
    draw(batch) {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.clearColor(...batch.background, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (!batch.count) return;
      if (allocated < batch.data.byteLength) {
        allocated = batch.data.byteLength;
        gl.bufferData(gl.ARRAY_BUFFER, allocated, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, batch.data, 0, batch.count * stride);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, batch.count);
    },
    destroy() {
      canvas.removeEventListener("webglcontextlost", fail);
      gl.deleteBuffer(buffer);
      gl.useProgram(null);
      gl.deleteProgram(program);
    },
  };
}

export async function createRenderer(canvas, world) {
  if (world?.mode === "ThreeD") return (await import("./renderer3d.js")).createScene(canvas);
  const batch = new Batch();
  let destroyed = false;
  let failure;
  const fail = () => {
    if (destroyed || failure) return;
    failure = new Error("Game View lost the graphics device: reload to retry");
    canvas.dispatchEvent(new CustomEvent("renderererror", { detail: failure }));
  };
  let renderer;
  try {
    if (navigator.gpu) {
      // The first cold Vulkan probe may return null, like the GPUI host's.
      const adapter = (await navigator.gpu.requestAdapter()) ?? (await navigator.gpu.requestAdapter());
      if (adapter) renderer = await webGPU(canvas, adapter, fail);
    }
  } catch {
    // An adapter can be present even if the device or shader is unavailable.
  }
  renderer ??= webGL(canvas, fail);
  return {
    backend: renderer.backend,
    draw(scene, options = {}) {
      if (destroyed) return;
      if (failure) throw failure;
      const width = canvas.clientWidth,
        height = canvas.clientHeight;
      if (!width || !height) return;
      const scale = Math.min(window.devicePixelRatio, renderer.limit / Math.max(width, height));
      const w = Math.max(1, Math.round(width * scale)),
        h = Math.max(1, Math.round(height * scale));
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      batch.fill(scene, options, width, height);
      renderer.draw(batch);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      renderer.destroy();
    },
  };
}
