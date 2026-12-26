import { validateProject, MAX_PROJECT_BYTES } from "./validate.js";

self.onmessage = async ({ data: file }) => {
  try {
    if (!file.size || file.size > MAX_PROJECT_BYTES)
      throw Error("Invalid file size: choose a web project up to 128 MiB.");
    const project = JSON.parse(await file.text());
    validateProject(project);
    self.postMessage({ project });
  } catch (e) {
    const invalid = "Cannot read this project: choose a .blockloom file downloaded from Studio.";
    self.postMessage({ error: e instanceof SyntaxError || e instanceof TypeError ? invalid : e.message || invalid });
  }
};
