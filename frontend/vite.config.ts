/**
 * Define la configuración de Vite para el cliente de Restaurante Alfonso.
 * Activa el complemento oficial de React para procesar JSX y facilitar el
 * desarrollo con recarga rápida de módulos.
 * /api comparte origen con React. Conserva Host y Origin para que Django pueda
 * comprobar CSRF sin CORS ni cabeceras de origen reescritas por el proxy.
 */
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': { target: process.env.DJANGO_PROXY_TARGET ?? 'http://127.0.0.1:8000', changeOrigin: false } } },
})
