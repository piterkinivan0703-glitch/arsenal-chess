import { defineConfig } from "vite";

export default defineConfig({
  server: {
    host: "0.0.0.0",
    allowedHosts: true,
    proxy: {
      // Email-авторизация обслуживается тем же Cloudflare Worker, что и API.
      "/auth": {
        target: process.env.ARSENAL_API_TARGET ?? "http://localhost:8787",
        changeOrigin: true,
      },
      // Онлайн-сервер «Арсенала» (packages/server). Браузер ходит на
      // тот же хост по пути /ws — vite проксирует на backend (ws-апгрейд).
      // Целевой адрес можно переопределить: ARSENAL_WS_TARGET=ws://host:port
      "/ws": {
        target: process.env.ARSENAL_WS_TARGET ?? "ws://localhost:8787",
        ws: true,
      },
    },
  },
});