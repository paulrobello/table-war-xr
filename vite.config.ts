import { defineConfig, type UserConfig } from 'vite';

export default defineConfig(({ mode }): UserConfig => {
  const isIwer = mode === 'iwer';
  return {
    resolve: {
      dedupe: ['three', 'troika-three-text'],
    },
    optimizeDeps: {
      exclude: ['@dimforge/rapier3d-compat'],
    },
    define: {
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
              { name: 'rapier', test: /node_modules[\\/]@dimforge[\\/]rapier3d-compat/ },
              { name: 'three', test: /node_modules[\\/]three[\\/]/ },
            ],
          },
        },
      },
    },
  };
});
