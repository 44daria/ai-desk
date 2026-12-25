import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { ensureWebBridge } from './api/webBridge'

// 若在浏览器通过 http://127.0.0.1:3845 直接访问，自动挂载本地轻量 HTTP/SSE 后端桥接层
ensureWebBridge()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
