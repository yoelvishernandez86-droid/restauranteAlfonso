# Restaurante Alfonso

Aplicación del Restaurante Alfonso, construida con React, TypeScript y Vite.
Actualmente ofrece inicio, carta y un asistente de reservas con cálculo local de
disponibilidad. El contacto y la confirmación son una demostración: no se guardan
reservas ni se envían datos a un servidor.

i18next ofrece español, inglés, alemán y francés para la navegación y las
secciones que consumen sus diccionarios. La carta, las reservas y el pie mantienen
textos propios en español, por lo que la traducción todavía es parcial.

Para empezar a mantener el proyecto, lee este recorrido y después la
[guía del motor de reservas](docs/reservation-engine.md). El
[informe de documentación](docs/documentation-review.md) recoge el inventario,
las verificaciones y los problemas funcionales observados sin corregir.

## Requisitos

- Para las dependencias fijadas en el lock actual: Node.js 22 desde 22.13.0,
  o Node.js 24 o superior. La revisión se ha validado con Node.js 22.22.2.
- npm.

## Desarrollo y validación

Desde la carpeta `frontend`:

```bash
npm ci
npm run dev
npm run lint
npm test
npx tsc -b
npm run build
```

Las pruebas usan el runner integrado de Node.js y eliminan los tipos mediante
`--experimental-strip-types`. `npm test` comprueba primero los tipos de las
pruebas. `npx tsc -b` comprueba los tres contextos TypeScript y `npm run build`
repite esa comprobación antes de empaquetar el cliente.

La aplicación de producción se genera en `frontend/dist`; `npm run preview`
permite servir esa compilación localmente. El backend aún no tiene un comando
de arranque operativo ni dependencias declaradas.

## Arranque y arquitectura del cliente

`frontend/index.html` contiene el punto de montaje `#root` y carga `src/main.tsx`.
Ese módulo importa fuentes, estilos globales e i18next y monta `App` dentro de
`StrictMode` y `BrowserRouter`. Los efectos con suscripciones y temporizadores
incluyen limpiezas para su desmontaje.

`App.tsx` declara las rutas `/`, `/carta` y `/reservas`, con `Header` y `Footer`
compartidos. También entrega la misma configuración a `Reservas` y `Footer`:
el horario mostrado y el utilizado por el formulario parten del mismo objeto.
`routes/AppRouter.tsx` sigue siendo un marcador; no organiza las rutas actuales.

Home compone Hero, AdelantoCarta, Ambiente, Islas, Bebidas y Cierre. Varias
secciones usan `useScrollReveal`: un `IntersectionObserver` activa una única vez
`data-visible` y los CSS Modules deciden cómo mostrar la animación. Los estilos
globales reúnen reset, tokens, tipografía y utilidades; cada componente importa
su módulo CSS para su presentación local.

`Header` mantiene la apertura del menú móvil y gestiona Escape, recorrido del
foco, bloqueo del desplazamiento e interacción con el contenido principal.
`LanguageSelector` cambia la instancia compartida de i18next; el detector usa
primero `localStorage` (`alfonso-language`) y después el idioma del navegador.
`context/LanguageContext.tsx` no implementa un proveedor propio.

## Datos y responsabilidades

| Área | Fuente y estado actual |
| --- | --- |
| Carta | Catálogo local dentro de `Carta.tsx`, con contratos de presentación en `carta.types.ts`. Los precios son textos, incluidos S/M e importes por persona. |
| Reservas existentes | `mocks/reservations.ts` construye ocupaciones relativas a hoy y mañana; las consultas también admiten ocupaciones explícitas para pruebas. |
| Reglas e inventario | `reservationConfig.ts` reúne horarios, límites, sillas, mesas y prioridades. La fábrica combina valores; la fachada del servicio valida la configuración. |
| Cálculo físico | `tableAssignmentEngine.ts` busca agrupaciones de una zona a partir de mesas libres; no conoce fechas, React ni peticiones HTTP. |
| Disponibilidad temporal | `reservation.service.ts` convierte horas a instantes, detecta solapamientos, limita llegadas y sillas, y llama al motor físico. |
| Estado del formulario | `Reservas.tsx` coordina consultas y eventos; `reservationWizard.ts` concentra el borrador, los pasos, errores y fases visuales. |
| Servicios futuros | `api.ts` y los servicios de carta, reseñas y camareros son marcadores. Sus tipos, mocks y hooks asociados tampoco implementan acceso a datos. |
| Servidor | `backend` reserva paquetes para Django; no implementa persistencia, autenticación, modelos, vistas o endpoints. |

El formulario avanza por comensales, fecha, hora, mesa y contacto. Al aceptar una
selección, el servicio reconcilia el borrador: descarta hora o mesa cuando ya no
encajan con los datos anteriores. El plano indica si cada mesa puede formar
parte de una asignación para todo el grupo, no solo si está desocupada.

Antes de confirmar, la página valida nombre, teléfono y observaciones y vuelve
a comprobar disponibilidad. `submitMockReservation` revalida la selección con
un instante nuevo y devuelve un código `ALF-SIM-…`; no valida el contacto por su
cuenta ni incorpora una ocupación nueva a los mocks. El bloqueo de doble envío
es local a esa interfaz, sin garantías de concurrencia entre clientes.

Las fechas y horas del restaurante se interpretan en la zona configurada,
inicialmente `Atlantic/Canary`, y no en la zona del navegador. Los tiempos
inexistentes o ambiguos durante cambios estacionales no se pueden reservar.
La [guía del motor](docs/reservation-engine.md) detalla capacidades físicas,
prioridades, intervalos, contratos y alcance de las simulaciones.

## Estructura

- `frontend/src/pages`: inicio, carta y reserva multipaso.
- `frontend/src/components`: componentes compartidos y pasos de reserva.
- `frontend/src/hooks`: aparición al desplazarse y marcadores de hooks de datos.
- `frontend/src/services`: motor, configuración y disponibilidad de reservas,
  junto con marcadores de futuros servicios de datos.
- `frontend/src/mocks` y `frontend/src/types`: ocupaciones simuladas y contratos
  de reservas; los otros dominios mantienen archivos de estructura.
- `frontend/src/locales` y `frontend/src/i18n`: textos y configuración de
  idiomas.
- `frontend/src/styles`: estilos globales, tipografía, variables y utilidades.
- `frontend/src/assets`: imágenes, ilustraciones y otros recursos visuales.
- `frontend/tests`: suite nativa de Node y escenarios JSON de asignación.
- `docs`: funcionamiento del motor e informe de revisión documental.
- `backend`: estructura inicial para Django organizada en `config`, `core` y
  `apps`. Sus módulos Python contienen sólo documentación; aún no implementan
  ajustes, rutas, permisos, utilidades, validadores, modelos ni endpoints.

Los subpaquetes de `backend/apps` reservan cuentas, carta, QR, reservas, reseñas,
personal y mesas. `backend/core` reserva permisos, utilidades y validadores;
`config` separa ajustes por entorno, rutas y entradas ASGI/WSGI. Esa estructura
no implica que Django pueda arrancar todavía.

## Configuración y contratos

- `frontend/tsconfig.json` es el proyecto solución de TypeScript y enlaza las
  configuraciones específicas del navegador, Node/Vite y pruebas.
- `frontend/tsconfig.app.json` comprueba el cliente con DOM y tipos de Vite;
  `frontend/tsconfig.node.json` comprueba la configuración de Vite en Node.
  `frontend/tsconfig.tests.json` sustituye `types` por Node, pero hereda la
  biblioteca DOM del contexto del cliente.
- `frontend/package.json` declara scripts y dependencias del cliente; el test
  runner de Node se ejecuta con el runtime nativo y no requiere framework
  adicional.
- Los manifiestos JSON de idiomas contienen traducciones, mientras que los
  escenarios JSON de reservas se describen y verifican desde
  `frontend/tests/reservation.service.test.ts`, porque JSON estricto no admite
  comentarios.
- `backend/requirements/` reserva archivos por entorno para dependencias, pero
  actualmente solo contiene comentarios y no declara paquetes. Los módulos de
  settings también son marcadores.

Los manifiestos JSON estrictos, las dependencias, los recursos visuales y los
artefactos compilados no llevan comentarios inline: su propósito se documenta
aquí y en los módulos que los consumen. Los `tsconfig*.json` usan JSONC, por lo
que explican en el propio archivo la separación de entornos.

## Qué comprueban las pruebas

La suite contrasta reglas, configuraciones alternativas, cambios de hora,
reconciliación y estado del asistente. Incluye 17 escenarios JSON, 1.320
comparaciones entre disponibilidad del plano y servicio, y 92.928 simulaciones
de un conjunto acotado de máscaras, grupos y preferencias. No recorre todos los
subconjuntos físicos posibles ni renderiza el navegador.

La futura integración con Django deberá volver a validar entradas y confirmar
disponibilidad y escritura de forma atómica. Los contratos actuales y los
escenarios de prueba sirven para preparar ese trabajo; esta fase no lo implementa.
