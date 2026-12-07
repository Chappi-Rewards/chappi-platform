// What the field app needs from the phone itself. Root wires the Expo implementation in
// deviceExpo.ts; tests pass a fake, so the logic runs without a camera or GPS.
export interface JpegPhoto {
  uri: string;
  base64: string;
}

export interface Position {
  lat: number;
  lng: number;
  accuracyMetres: number;
}

export interface Device {
  // A compressed JPEG of what the camera saw; null when the agent cancels.
  takePhoto(): Promise<JpegPhoto | 'denied' | null>;
  locate(): Promise<Position | 'denied' | null>;
}
