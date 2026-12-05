import { resolve } from 'node:path';
import { defineWorkspace } from 'vitest/config';

export default defineWorkspace([
  {
    test: {
      name: 'shared',
      include: ['packages/shared/test/**/*.test.ts'],
    },
  },
  {
    resolve: {
      alias: {
        '@webintentos/shared': resolve(__dirname, 'packages/shared/src/index.ts'),
      },
    },
    test: {
      name: 'server',
      include: ['apps/server/test/**/*.test.ts'],
    },
  },
  {
    resolve: {
      alias: {
        '@webintentos/shared': resolve(__dirname, 'packages/shared/src/index.ts'),
      },
    },
    test: {
      name: 'web',
      include: ['apps/web/test/**/*.test.ts'],
    },
  },
]);
