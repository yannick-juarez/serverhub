import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteStaticCopy } from 'vite-plugin-static-copy'
import { compressDevServer, inlineIcons, publicAndPlatformPages } from './vite.dev-plugins'

// https://vite.dev/config/
export default defineConfig({
  define: {
    CESIUM_BASE_URL: JSON.stringify('/cesium'),
  },
  build: {
    // Monaco Editor alone is ~3.8MB — suppress misleading size warning
    chunkSizeWarningLimit: 4096,
    // Two separate pages: index.html is public (landing, login), app.html is the platform. The backend reads the
    // manifest to serve, without a session, only the files index.html leads to.
    manifest: true,
    rollupOptions: { input: ['index.html', 'app.html'] },
  },
  server: {
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${process.env.DEV_BACKEND_PORT ?? '4000'}`,
        changeOrigin: true,
        ws: true,
      },
    },
  },
  resolve: {
    dedupe: ['three'],
  },
  optimizeDeps: {
    // Apps are lazy-loaded, so a scan starting from index.html misses dependencies only one app imports. Found later,
    // they re-bundle the dependencies mid-session: the open page then mixes two copies of React ("Invalid hook call",
    // "Cannot read properties of null (reading 'useRef')") or fails with "Failed to fetch dynamically imported module".
    // Scanning every source file finds them all at startup.
    entries: ['index.html', 'app.html', 'src/**/*.{ts,tsx}', '!src/**/*.{test,spec}.{ts,tsx}', '!src/**/*.d.ts'],
    include: [
      'react-icons/lib',
      'react-icons/bi', 'react-icons/cg', 'react-icons/fa', 'react-icons/fa6', 'react-icons/hi', 'react-icons/hi2',
      'react-icons/io', 'react-icons/io5', 'react-icons/lu', 'react-icons/md', 'react-icons/ri', 'react-icons/tb',
    ],
  },
  plugins: [
    react(),
    inlineIcons(),
    publicAndPlatformPages(),
    compressDevServer(),
    viteStaticCopy({
      targets: [
        {
          src: 'node_modules/cesium/Build/Cesium/**',
          dest: 'cesium',
        },
        {
          // Dossier folders from the repository root, served at /dossiers/<id>/...
          src: '../samples/*',
          dest: 'dossiers',
        },
      ],
    }),
  ],
})
