import { imagePixels } from "./model-data.js";
import { projectBytes, totalArea } from "./limits.js";

export async function readImage(file, { bytes = projectBytes, area = totalArea } = {}) {
  if (bytes < 1024 || area < 1) throw Error("No room for this image. Remove unused assets first.");
  const image = await createImageBitmap(file);
  const { width, height } = image;
  if (width * height <= 4096 && width * height <= area && width * height * 8 + 128 <= bytes) {
    try {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      return {
        width,
        height,
        pixels: imagePixels(ctx.getImageData(0, 0, width, height).data, width, height),
      };
    } finally {
      image.close();
    }
  }
  const worker = new Worker("/image-worker.js", { type: "module" });
  try {
    const result = await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data));
      worker.onerror = () => reject(Error("Image import failed. Reload Studio and try again."));
      worker.postMessage({ image, bytes, area }, [image]);
    });
    if (result.width !== width || result.height !== height) {
      if (
        !confirm(
          file.name +
            " is " +
            width +
            " × " +
            height +
            ". Import a " +
            result.width +
            " × " +
            result.height +
            " copy to fit this project? The original file stays unchanged.",
        )
      )
        throw Error("Image import canceled.");
    }
    return result;
  } finally {
    worker.terminate();
  }
}
