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
- `backend`: estructura inicial para Django organizada en `config`, `core` y
  `apps`. Sus módulos Python contienen sólo documentación; aún no implementan
  ajustes, rutas, permisos, utilidades, validadores, modelos ni endpoints.

Las rutas de frontend implementadas actualmente son `/`, `/carta` y
`/reservas`.

## Configuración y contratos

- `frontend/tsconfig.json` es el proyecto solución de TypeScript y enlaza las
  configuraciones específicas del navegador, Node/Vite y pruebas.
- `frontend/tsconfig.app.json` mantiene los tipos del navegador separados de
  `frontend/tsconfig.node.json` y `frontend/tsconfig.tests.json`, que habilitan
  tipos Node sólo para sus respectivos contextos.
- `frontend/package.json` declara scripts y dependencias del cliente; el test
  runner de Node se ejecuta con el runtime nativo y no requiere framework
  adicional.
- Los manifiestos JSON de idiomas contienen traducciones, mientras que los
  escenarios JSON de reservas se describen y verifican desde
  `frontend/tests/reservation.service.test.ts`, porque JSON estricto no admite
  comentarios.
- `backend/requirements/` reserva archivos por entorno para dependencias, pero
  actualmente están vacíos; los módulos de settings también son marcadores.

Los manifiestos JSON estrictos, las dependencias, los recursos visuales y los
artefactos compilados no llevan comentarios inline: su propósito se documenta
aquí y en los módulos que los consumen. Los `tsconfig*.json` usan JSONC, por lo
que explican en el propio archivo la separación de entornos.
