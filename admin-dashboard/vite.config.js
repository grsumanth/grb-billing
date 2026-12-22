import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command }) => ({
  plugins: [react()],
  // Production builds: assets served at /admin/ path by Express
  // Dev server: assets at / (Vite handles proxy)
  base: command === 'build' ? '/admin/' : '/',
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true
      }
    }
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          // Split heavy charting library into its own chunk
          echarts: ['echarts', 'echarts-for-react'],
          // Split React core into its own chunk
          react: ['react', 'react-dom', 'react-router-dom'],
          // Group remaining vendor libs
          vendor: ['axios', 'lucide-react', 'clsx', 'tailwind-merge']
        }
      }
    }
  }
}));

