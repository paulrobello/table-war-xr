import { existsSync } from 'node:fs';
import { defineConfig, type Plugin, type UserConfig } from 'vite';
import { currentBuildId, versionManifestPlugin } from './scripts/build-version.ts';

const reviewDir = '.local/table-war-sfx/audition-dist';

function iwerEntryPlugin(): Plugin {
  return {
    name: 'table-war-xr-iwer-entry',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const mainScript = '<script type="module" src="/src/main.ts"></script>';
        if (!html.includes(mainScript)) {
          throw new Error('Cannot inject IWER entry: index.html is missing /src/main.ts script');
        }
        return html.replace(
          mainScript,
          `<script type="module" src="/scripts/xr-emu/iwer-entry.ts"></script>\n    ${mainScript}`,
        );
      },
    },
  };
}

export default defineConfig(({ command, mode }): UserConfig => {
  if (mode === 'audition') {
    if (
      command === 'build' &&
      (!existsSync('assets-source/audio/sfx/staging/rift-portal-ambient.ogg') ||
        !existsSync('assets-source/audio/music/staging/catalog.json') ||
        !existsSync('assets-source/audio/music/staging/tavern-war-room.ogg'))
    ) {
      throw new Error(
        'The private SFX and music review audio must be staged before building the audition (run python3 scripts/assets/master-sfx.py --build --verify && python3 scripts/assets/master-music.py --build --verify).',
      );
    }
    return {
      base: './',
      publicDir: false,
      assetsInclude: ['**/*.ogg', '**/*.mp3'],
      server: { host: '127.0.0.1', strictPort: true },
      preview: { host: '127.0.0.1', strictPort: true },
      build: {
        outDir: reviewDir,
        assetsInlineLimit: 0,
        rolldownOptions: { input: { audition: 'audition.html' } },
      },
    };
  }
  const isIwer = mode === 'iwer';
  const buildId = command === 'build' ? currentBuildId() : 'dev';
  return {
    resolve: {
      dedupe: ['three', 'troika-three-text'],
    },
    optimizeDeps: {
      exclude: ['@dimforge/rapier3d-compat'],
    },
    plugins: [
      ...(isIwer ? [iwerEntryPlugin()] : []),
      versionManifestPlugin(command === 'build' ? buildId : undefined),
    ],
    define: {
      __APP_BUILD: JSON.stringify(buildId),
      __TABLE_WAR_IWER__: JSON.stringify(isIwer),
    },
    server: {
      host: '0.0.0.0',
      port: 4274,
      strictPort: true,
      fs: {
        deny: [
          '.env',
          '.env.*',
          '*.{crt,pem,key,p12,pfx,cer,der}',
          '.npmrc',
          '.yarnrc.yml',
          '**/.git/**',
          '**/assets-source/audio/sfx/**',
          '**/assets-source/audio/music/**',
          '**/assets-source/audio/p6-sfx/**',
          '**/audition.html',
          '**/scripts/audition/**',
          '**/.local/table-war-sfx/**',
        ],
      },
    },
    preview: {
      host: '0.0.0.0',
      port: 4275,
      strictPort: true,
    },
    build: {
      target: 'es2023',
      sourcemap: false,
      outDir: isIwer ? 'dist-iwer' : 'dist',
      rolldownOptions: {
        input: {
          main: 'index.html',
        },
        output: {
          codeSplitting: {
            groups: [
              ...(isIwer ? [{ name: 'iwer', test: /node_modules[\\/]iwer[\\/]/ }] : []),
              { name: 'rapier', test: /node_modules[\\/]@dimforge[\\/]rapier3d-compat/ },
              { name: 'three', test: /node_modules[\\/]three[\\/]/ },
            ],
          },
        },
      },
    },
  };
});
