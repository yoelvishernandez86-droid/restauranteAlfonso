# Restaurante Alfonso

Sitio web del Restaurante Alfonso, construido con React, TypeScript y Vite.
La interfaz está en español y ofrece traducciones al inglés, alemán y francés.

## Requisitos

- Node.js compatible con las versiones declaradas por Vite.
- npm.

## Desarrollo y validación

Desde la carpeta `frontend`:

```bash
npm ci
npm run dev
npm run lint
npm run build
```

La aplicación de producción se genera en `frontend/dist`.

## Estructura

- `frontend/src/pages`: páginas y secciones de la página principal.
- `frontend/src/components`: componentes compartidos de navegación y marca.
- `frontend/src/hooks`: hooks de interfaz, incluido el efecto de aparición al
  desplazarse.
- `frontend/src/locales` y `frontend/src/i18n`: textos y configuración de
  idiomas.
- `frontend/src/styles`: estilos globales, tipografía, variables y utilidades.
- `frontend/src/assets`: imágenes, ilustraciones y otros recursos visuales.
- `backend`: estructura inicial para Django; la configuración, dependencias y
  aplicaciones todavía no están implementadas.

Las rutas de frontend implementadas actualmente son `/` y `/carta`.
