import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import {
  launchCameraAsync,
  requestCameraPermissionsAsync,
} from 'expo-image-picker';
import {
  Accuracy,
  getCurrentPositionAsync,
  requestForegroundPermissionsAsync,
} from 'expo-location';
import {
  PHOTO_JPEG_QUALITY_PERCENT,
  PHOTO_MAX_EDGE_PX,
} from '../../../packages/config/params.js';
import { planResize } from '../../../packages/mobile-core/src/images.js';
import type { Device } from './device.js';

// The phone's camera, shrunk to PHOTO_MAX_EDGE_PX and saved as JPEG, and its GPS.
export const expoDevice: Device = {
  async takePhoto() {
    if (!(await requestCameraPermissionsAsync()).granted) return 'denied';
    const shot = await launchCameraAsync({
      mediaTypes: ['images'],
      quality: 1,
    });
    const asset = shot.canceled ? null : shot.assets[0];
    if (!asset) return null;
    const size = planResize(asset.width, asset.height, {
      maxEdgePx: PHOTO_MAX_EDGE_PX,
      quality: PHOTO_JPEG_QUALITY_PERCENT / 100,
    });
    const image = await ImageManipulator.manipulate(asset.uri)
      .resize({ width: size.width, height: size.height })
      .renderAsync();
    const saved = await image.saveAsync({
      compress: size.quality,
      format: SaveFormat.JPEG,
      base64: true,
    });
    return saved.base64 ? { uri: saved.uri, base64: saved.base64 } : null;
  },
  async locate() {
    if (!(await requestForegroundPermissionsAsync()).granted) return 'denied';
    const { coords } = await getCurrentPositionAsync({
      accuracy: Accuracy.High,
    });
    return {
      lat: coords.latitude,
      lng: coords.longitude,
      accuracyMetres: Math.round(coords.accuracy ?? 0),
    };
  },
};
