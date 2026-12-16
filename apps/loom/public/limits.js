export const projectBytes = 128 * 1024 * 1024;
// Only the scene document and asset metadata enter the GPUI history.
export const documentBytes = 8 * 1024 * 1024;
export const partBytes = 4 * 1024 * 1024;
export const maxParts = Math.ceil(projectBytes / (partBytes - 8196));
export const imageArea = 16 * 1024 * 1024;
export const imageEdge = 8192;
export const totalArea = 32 * 1024 * 1024;
