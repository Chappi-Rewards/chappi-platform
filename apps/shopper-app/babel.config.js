// The shared packages use .mts for TypeScript modules; Expo's preset only treats .ts and .tsx
// as TypeScript, so .mts files get the TypeScript transform here.
const presetPath = require.resolve('babel-preset-expo', { paths: [require.resolve('expo/package.json')] });
const typescriptPlugin = require.resolve('@babel/plugin-transform-typescript', { paths: [presetPath] });

module.exports = function config(api) {
  api.cache(true);
  return {
    presets: [presetPath],
    overrides: [{ test: (file) => Boolean(file && file.endsWith('.mts')), plugins: [[typescriptPlugin, { allowDeclareFields: true }]] }],
  };
};
