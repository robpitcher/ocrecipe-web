import { imageMimeTypes, operationalDefaults } from "@ocrecipe/shared";

const fileTypeSet = new Set<string>(imageMimeTypes);

export const supportedImageAccept = imageMimeTypes.join(",");
export const supportedImageTypes =
  "JPEG, PNG, GIF, BMP, WEBP, ICO, TIFF, and MPO";
export const maximumImageMegabytes =
  operationalDefaults.imageMaxBytes / (1024 * 1024);

export function validateRecipeImage(file: File): string | undefined {
  if (!fileTypeSet.has(file.type.toLowerCase())) {
    return "Choose a JPEG, PNG, GIF, BMP, WEBP, ICO, TIFF, or MPO image.";
  }
  if (file.size === 0) {
    return "The selected image is empty.";
  }
  if (file.size > operationalDefaults.imageMaxBytes) {
    return `The selected image is larger than ${maximumImageMegabytes} MB.`;
  }
  return undefined;
}

export function readableFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} bytes`;
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
