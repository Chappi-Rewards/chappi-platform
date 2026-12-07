import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

// The shared packages live outside this folder and import their TypeScript sources with .js and
// .mjs extensions, as Node's ESM rules require. webpack maps those to the .ts, .tsx and .mts
// files; .mts goes through mts-loader.cjs, as Next's compiler reads it as JavaScript.
/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  experimental: { externalDir: true },
  webpack(webpackConfig) {
    webpackConfig.resolve.extensionAlias = {
      '.js': ['.ts', '.tsx', '.js'],
      '.mjs': ['.mts', '.mjs'],
    };
    webpackConfig.module.rules.push({
      test: /\.mts$/,
      use: [path.join(here, 'mts-loader.cjs')],
    });
    return webpackConfig;
  },
};
export default config;
