import { defineConfig } from 'vite';

export default defineConfig({
  base: './', // works at a domain root or under a sub-path like /cycly/
  server: { fs: { allow: ['..'] } }, // profiles/ lives one level up
  build: { target: 'es2020', chunkSizeWarningLimit: 1200 },
});
