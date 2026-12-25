import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Vite 配置：负责把 React + TypeScript + Tailwind 编译成浏览器能运行的代码
// base: './' 让打包后的 Electron 桌面软件能通过本地文件路径正确加载资源
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
  },
})
