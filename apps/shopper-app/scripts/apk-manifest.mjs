#!/usr/bin/env node
// Writes the website's download manifest for an Android build: version, where to get it, its
// size and its SHA-256 fingerprint, which the download page shows so people can check the file.
//   node scripts/apk-manifest.mjs <file.apk> <version> <download url> [play store url] > downloads.json
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function manifestFor(bytes, version, url, playStoreUrl = null) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Give the version as major.minor.patch, as in app.json');
  if (!/^https:\/\//.test(url)) throw new Error('The download address must use https');
  if (playStoreUrl !== null && !/^https:\/\/play\.google\.com\//.test(playStoreUrl)) {
    throw new Error('The Play Store address must be a play.google.com link');
  }
  return {
    android: {
      version,
      url,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      sizeBytes: bytes.length,
      playStoreUrl,
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, version, url, playStoreUrl] = process.argv.slice(2);
  if (!file || !version || !url) {
    console.error('Usage: apk-manifest.mjs <file.apk> <version> <download url> [play store url]');
    process.exit(1);
  }
  statSync(file);
  console.log(JSON.stringify(manifestFor(readFileSync(file), version, url, playStoreUrl ?? null), null, 2));
}
