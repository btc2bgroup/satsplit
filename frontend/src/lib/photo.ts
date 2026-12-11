/** Long enough to keep small print legible on a tall receipt. */
const MAX_EDGE = 2400;

/**
 * Shrink a photo and re-encode it as JPEG before it leaves the device.
 * Re-encoding also drops the EXIF data, which can hold the GPS position.
 */
export async function preparePhoto(file: File): Promise<{ dataUrl: string; base64: string }> {
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    try {
      await image.decode();
    } catch {
      throw new Error("This photo can't be opened here. Please try a JPEG or PNG.");
    }
    const scale = Math.min(1, MAX_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const context = canvas.getContext("2d")!;
    // JPEG has no transparency; without this a transparent PNG turns black.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    return { dataUrl, base64: dataUrl.slice(dataUrl.indexOf(",") + 1) };
  } finally {
    URL.revokeObjectURL(source);
  }
}
