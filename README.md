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
npm test
npm run build
```

Las pruebas usan el test runner integrado de Node.js con TypeScript nativo
(Node.js 22.12 o posterior).

La aplicación de producción se genera en `frontend/dist`.

## Estructura

- `frontend/src/pages`: inicio, carta y reserva multipaso.
- `frontend/src/components`: componentes compartidos y pasos de reserva.
- `frontend/src/hooks`: hooks de interfaz, incluido el efecto de aparición al
  desplazarse.
- `frontend/src/services`: disponibilidad/configuración de reservas, preparada
  para sustituir su simulación por la API de Django.
- `frontend/src/mocks` y `frontend/src/types`: datos simulados y tipos de
  dominio.
- `frontend/src/locales` y `frontend/src/i18n`: textos y configuración de
  idiomas.
- `frontend/src/styles`: estilos globales, tipografía, variables y utilidades.
- `frontend/src/assets`: imágenes, ilustraciones y otros recursos visuales.
- `backend`: estructura inicial para Django; la configuración, dependencias y
  aplicaciones todavía no están implementadas.

Las rutas de frontend implementadas actualmente son `/`, `/carta` y
`/reservas`.
