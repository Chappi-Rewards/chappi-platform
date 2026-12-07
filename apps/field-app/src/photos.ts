import { PHOTO_MAX_BYTES } from '../../../packages/config/params.js';
import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { Device } from './device.js';
import { PENDING, reach } from './sync.js';

export type PhotoProblem = 'photo_denied' | 'photo_too_large' | 'error';

// Decoded size of a base64 string.
const bytesOf = (base64: string) =>
  Math.floor((base64.length * 3) / 4) -
  (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);

// Takes a photo and sends it to Chappi; the URL goes into the record. With no connection and
// keepOffline, the photo comes back marked pending, to be sent with the rest of the work later.
// Null when the agent cancels the camera.
export async function takeAndSend(
  api: ChappiApi,
  device: Device,
  newId: () => string,
  keepOffline = false,
): Promise<{ url: string } | PhotoProblem | null> {
  const photo = await device.takePhoto();
  if (photo === 'denied') return 'photo_denied';
  if (!photo) return null;
  if (bytesOf(photo.base64) > PHOTO_MAX_BYTES) return 'photo_too_large';
  const sent = await reach(() =>
    api.POST('/v1/photos', {
      params: { header: { 'Idempotency-Key': newId() } },
      body: { contentType: 'image/jpeg', dataBase64: photo.base64 },
    }),
  );
  if (sent === 'offline')
    return keepOffline ? { url: `${PENDING}${photo.base64}` } : 'error';
  return sent.data ? { url: sent.data.url } : 'error';
}
