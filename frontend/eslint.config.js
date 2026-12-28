/**
 * Configura ESLint para el código TypeScript y React del cliente.
 * Combina las reglas recomendadas de JavaScript, TypeScript y hooks de React,
 * junto con las restricciones de actualización de componentes de Vite.
 * El entorno declara únicamente globals del navegador y excluye el directorio
 * generado `dist`, manteniendo las reglas alineadas con el frontend.
 */
import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'test-results', 'playwright-report']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
])
