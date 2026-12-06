import type { StorybookConfig } from '@storybook/react-native-web-vite';

// React Native components shown in the browser through react-native-web, so CI can build it.
const config: StorybookConfig = {
  stories: ['../src/**/*.stories.tsx'],
  framework: { name: '@storybook/react-native-web-vite', options: {} },
  core: { disableTelemetry: true },
};

export default config;
