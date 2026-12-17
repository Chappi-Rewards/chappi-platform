// Metro for a pnpm workspace: watch the whole repository, and resolve the TypeScript sources
// that the shared packages import with a .js or .mjs extension, as Node's ESM rules require.
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const root = path.resolve(__dirname, '../..');
const config = getDefaultConfig(__dirname);
config.watchFolders = [root];
config.resolver.nodeModulesPaths = [
  path.resolve(__dirname, 'node_modules'),
  path.resolve(root, 'node_modules'),
];
config.resolver.sourceExts = [...config.resolver.sourceExts, 'mts'];
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  const next = resolve ?? context.resolveRequest;
  if (name.startsWith('.') && /\.m?js$/.test(name)) {
    // Without an extension first, so platform files such as storage.web.ts win on web.
    for (const ext of ['', '.ts', '.tsx', '.mts']) {
      try {
        return next(context, name.replace(/\.m?js$/, ext), platform);
      } catch {
        // Try the next extension, then the name as written.
      }
    }
  }
  return next(context, name, platform);
};
module.exports = config;
