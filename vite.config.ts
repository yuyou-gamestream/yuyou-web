import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue()],

  // 开发期把 /api 转给网关：卡片图用的是相对 URL（`<img src="/api/hosts/image…">`），
  // 而页面在 5173 —— 不代理的话图片请求会打到 vite 自己身上。
  server: {
    proxy: {
      '/api': { target: 'http://127.0.0.1:5141', changeOrigin: true },
      '/auth': { target: 'http://127.0.0.1:5141', changeOrigin: true },
    },
  },
})

