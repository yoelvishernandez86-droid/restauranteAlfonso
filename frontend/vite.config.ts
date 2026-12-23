/**
 * Define la configuración de Vite para el cliente de Restaurante Alfonso.
 * Activa el complemento oficial de React para procesar JSX y facilitar el
 * desarrollo con recarga rápida de módulos.
 * La configuración mantiene los valores predeterminados de Vite para el
 * servidor, la resolución de módulos y la generación de producción.
 */
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
})
