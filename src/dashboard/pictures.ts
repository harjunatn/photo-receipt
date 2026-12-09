/** A picture file, decoded so it can be measured and drawn again. */
export async function decodePicture(source: Blob): Promise<HTMLImageElement> {
  const address = URL.createObjectURL(source);
  try {
    const image = new Image();
    image.src = address;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(address);
  }
}

/**
 * A picture drawn again at most `side` pixels on its longer side, as `type`; as JPEG where this browser cannot write
 * that type. What was transparent becomes white.
 */
export async function redrawPicture(source: Blob | HTMLImageElement, side: number, type: 'image/webp' | 'image/jpeg', quality: number): Promise<Blob> {
  const image = source instanceof Blob ? await decodePicture(source) : source;
  const scale = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const write = (as: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, as, quality));
  const made = await write(type);
  // A browser that cannot write WebP hands back a PNG instead.
  if (made && made.type === type) return made;
  const jpeg = await write('image/jpeg');
  if (!jpeg) throw new Error('Gambar ini tidak bisa diolah di browser ini.');
  return jpeg;
}
