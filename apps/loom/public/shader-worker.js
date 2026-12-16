import { check_shader, initSync } from "./blockloom_web.js";

// Validate text locally. Never attach hand-written source to a project or renderer.
self.onmessage = ({ data: { module, source } }) => {
  try {
    initSync({ module });
    check_shader(source);
    self.postMessage(null);
  } catch (error) {
    self.postMessage(String(error).slice(0, 4096));
  }
};
