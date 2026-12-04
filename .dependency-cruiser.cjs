module.exports = {
  forbidden: [
    {
      name: 'module-public-interface-only',
      severity: 'error',
      from: { path: '(^|/)apps/api/src/modules/([^/]+)/' },
      to: {
        path: '(^|/)apps/api/src/modules/[^/]+/',
        pathNot: [
          '(^|/)apps/api/src/modules/$2/',
          '(^|/)apps/api/src/modules/[^/]+/index\\.[cm]?[jt]sx?$',
        ],
      },
    },
  ],
  options: {
    doNotFollow: { path: '(^|/)node_modules/' },
    tsConfig: { fileName: 'tsconfig.json' },
  },
};
