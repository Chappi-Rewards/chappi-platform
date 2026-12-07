// Strips TypeScript from the shared packages' .mts files, which Next's compiler reads as
// JavaScript; webpack then treats the output as ordinary ES modules.
const ts = require('typescript');

module.exports = function mtsLoader(source) {
  const { outputText, sourceMapText } = ts.transpileModule(source, {
    fileName: this.resourcePath,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      sourceMap: true,
      verbatimModuleSyntax: false,
    },
  });
  this.callback(
    null,
    outputText,
    sourceMapText ? JSON.parse(sourceMapText) : undefined,
  );
};
