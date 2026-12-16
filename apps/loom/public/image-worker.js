import { packImage } from "./image-codec.js";
import { imageArea, imageEdge } from "./limits.js";

// Keep large pixel reads and compression off the editor's input thread.
self.onmessage = ({ data: { image, bytes, area } }) => {
  try {
    const ratio = Math.min(
      1,
      imageEdge / Math.max(image.width, image.height),
      Math.sqrt(Math.min(imageArea, area) / (image.width * image.height)),
    );
    let width = Math.max(1, Math.floor(image.width * ratio));
    let height = Math.max(1, Math.floor(image.height * ratio));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    for (;;) {
      canvas.width = width;
      canvas.height = height;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, 0, 0, width, height);
      let length = 0;
      try {
        const pixels = packImage(ctx.getImageData(0, 0, width, height).data, width, height);
        length = pixels.reduce((sum, chunk) => sum + chunk.length + 3, 2);
        if (length <= bytes) {
          self.postMessage({ width, height, pixels });
          return;
        }
      } catch (error) {
        if (!error.message.includes("exceeds 8 MiB")) throw error;
      }
      const scale = length ? Math.min(0.85, Math.sqrt(bytes / length) * 0.95) : 0.7;
      if (width <= 1 && height <= 1) throw Error("No room for this image. Remove unused assets first.");
      width = Math.max(1, Math.floor(width * scale));
      height = Math.max(1, Math.floor(height * scale));
    }
  } catch (error) {
    self.postMessage({ error: error.message });
  } finally {
    image.close();
  }
};
