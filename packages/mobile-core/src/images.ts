// Photos (shop fronts, unbarcoded products, delivery shortages, audits) are shrunk on the
// phone before upload, so they send on a slow connection. The limits come from the caller;
// they are not yet in packages/config/params.ts (BACKLOG).
export interface ImageLimits {
  maxEdgePx: number;
  quality: number;
}

export interface Photo {
  uri: string;
  width: number;
  height: number;
}

export interface CompressedPhoto extends Photo {
  bytes: number;
}

// Apps implement this with expo-image-manipulator (U01); tests use a fake.
export interface ImageCompressor {
  compress(
    photo: Photo,
    target: { width: number; height: number; quality: number },
  ): Promise<CompressedPhoto>;
}

function whole(value: number, what: string): number {
  if (!Number.isInteger(value) || value <= 0)
    throw new RangeError(`${what} must be a positive whole number`);
  return value;
}

// Fits the longest edge within the limit, keeps the shape and never enlarges.
export function planResize(width: number, height: number, limits: ImageLimits) {
  whole(width, 'Width');
  whole(height, 'Height');
  whole(limits.maxEdgePx, 'Maximum edge');
  if (!(limits.quality > 0 && limits.quality <= 1))
    throw new RangeError('Quality must be above 0 and at most 1');
  const scale = Math.min(1, limits.maxEdgePx / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    quality: limits.quality,
  };
}

export function compressPhoto(
  compressor: ImageCompressor,
  photo: Photo,
  limits: ImageLimits,
): Promise<CompressedPhoto> {
  return compressor.compress(
    photo,
    planResize(photo.width, photo.height, limits),
  );
}
