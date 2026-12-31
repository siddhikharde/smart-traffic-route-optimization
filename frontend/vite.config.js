import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const proxyTarget =
    env.VITE_API_PROXY_TARGET ||
    'https://smart-traffic-route-optimization-4jan.onrender.com'
  const mlProxyTarget =
    env.VITE_ML_PROXY_TARGET ||
    'https://smart-traffic-route-optimization.onrender.com'

  return {
    plugins: [react()],

    server: {
      proxy: {
        '/api': {
          target: proxyTarget,
          changeOrigin: true,
          secure: true,
        },
        '/ml-api': {
          target: mlProxyTarget,
          changeOrigin: true,
          secure: true,
          rewrite: (path) => path.replace(/^\/ml-api/, ''),
        },
      },
    },
  }
})
