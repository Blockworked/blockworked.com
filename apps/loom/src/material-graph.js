import { Color, Vector4 } from "three/webgpu";
import { vec4, dot, fract, materialColor, mix, sin, smoothstep, step, time, uniform, uv } from "three/tsl";
import { graphFor, graphOrder } from "../public/shader-graph.js";

// Only trusted TSL operations enter the renderer. Keep constants in uniforms
// so arbitrary color changes cannot influence generated shader source.
export function applyGraph(material, shader, resources) {
  const graph = graphFor(resources, shader.source);
  const values = [];
  function evaluate(n) {
    const a = values[n.a],
      b = values[n.b],
      x = values[n.x];
    switch (n.node) {
      case "Const":
        return uniform(new Vector4(...n.color));
      case "Time":
        return vec4(time);
      case "Uv":
        return vec4(uv(), 0, 1);
      case "Base":
        return materialColor;
      case "Secondary":
        return vec4(uniform(new Color(shader.color)), 1);
      case "Speed":
        return vec4(uniform(shader.speed));
      case "Strength":
        return vec4(uniform(shader.strength));
      case "X":
        return vec4(x.x);
      case "Y":
        return vec4(x.y);
      case "Dot":
        return vec4(dot(a, b));
      case "Add":
        return a.add(b);
      case "Mul":
        return a.mul(b);
      case "Mix":
        return mix(a, b, values[n.t]);
      case "Sin":
        return sin(x);
      case "Fract":
        return fract(x);
      case "Step":
        return step(values[n.edge], x);
      case "Smoothstep":
        return smoothstep(values[n.lo], values[n.hi], x);
    }
  }
  for (const i of graphOrder(graph)) values[i] = evaluate(graph.nodes[i]);
  material.colorNode = values[graph.output];
  material.transparent = true;
  material.alphaTest = 0.001;
}
