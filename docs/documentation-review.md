# Informe de revisión de la documentación

Revisión realizada el 24 de diciembre de 2026 sobre la base `f1b9b85`.
El alcance es exclusivamente documental: no se modifica lógica, nombres,
reglas, valores de configuración, dependencias, JSX renderizado ni diseño.
No se desarrolla la segunda fase del motor de reservas.

## Alcance e inventario

El repositorio inicial contiene 157 archivos versionados. Se revisaron los 125
archivos propios de texto correspondientes a código, configuración, datos y
documentación, incluidos los seis JSON estrictos propios. Los 30 recursos
visuales, el lock y el marcador `.gitkeep` se inventariaron como exclusiones.
Las dependencias instaladas y los directorios generados tampoco se documentaron.

Se documentaron 116 archivos existentes y se añadió este informe: 117 archivos
en el cambio. Tres archivos conservaron su documentación, que ya describe
correctamente su función: `frontend/eslint.config.js`, `frontend/vite.config.ts`
y `frontend/index.html`. Los seis JSON estrictos propios se leyeron sin editarlos.

La revisión se organizó por configuración y estructura, tipos, mocks, reglas,
utilidades, motor, servicio, estado, componentes, páginas, idiomas, estilos,
pruebas y backend. Antes de editar se analizó el recorrido completo entre esos
bloques; después hubo revisión cruzada de los contratos y los comentarios.

Los encabezados explican responsabilidades y dependencias concretas. Las
funciones describen entradas, resultados, efectos y condiciones pertinentes;
los tipos distinguen borradores, entidades físicas, ocupaciones simuladas,
configuración y resultados. Los CSS se comentan por bloques sin describir cada
propiedad. Las pruebas conservan sus nombres descriptivos y añaden contexto en
los grupos, auxiliares y casos complejos.

## Correcciones de contenido

Se corrigieron o eliminaron 235 apariciones de las fórmulas genéricas recurrentes
detectadas en el frontend original:

| Texto o familia detectada | Apariciones originales | Restantes en código |
| --- | ---: | ---: |
| Encabezado «Implementación propia del frontend…» | 38 | 0 |
| «Ejecuta la lógica…» | 85 | 0 |
| «Describe el tipo o contrato…» | 33 | 0 |
| «Contrato o tipo…» | 1 | 0 |
| «Constante exportada…» | 7 | 0 |
| «Caso de regresión o simulación.» | 60 | 0 |
| «Grupo de pruebas.» | 6 | 0 |
| Encabezado CSS genérico de reservas | 5 | 0 |

También se sustituyeron los marcadores Python por explicaciones específicas y
se ampliaron comentarios correctos donde faltaba contexto. Las descripciones
de marcadores similares reflejan la ausencia real de implementación; no les
atribuyen endpoints, hooks ni entidades que todavía no existen.

Se precisaron especialmente estas decisiones:

- La fábrica de configuración combina objetos, conserva referencias de arrays
  y no valida ni congela. La fachada del servicio sí valida antes de crearse.
- Las 20 mesas y 42 sillas son el inventario inicial inyectable. El máximo de
  grupo, duración, antelación y llegadas por franja son parámetros operativos.
- Una agrupación pertenece a una zona. Las coordenadas alimentan el dibujo;
  el motor no determina adyacencia geométrica mediante ellas.
- La disponibilidad de una mesa significa que puede formar parte de una
  asignación para todo el grupo, además de estar libre en el intervalo.
- Las horas se convierten a instantes únicos en la zona del restaurante;
  huecos y repeticiones estacionales quedan indisponibles.
- Las pruebas recorren 92.928 combinaciones de muestras representativas,
  1.320 comparaciones de servicio/plano y 17 escenarios JSON. No prueban todos
  los subconjuntos posibles ni renderizan una interfaz de navegador.
- Confirmar devuelve un código simulado sin persistir ni enviar contacto.
  Los módulos Django siguen siendo estructura documental.

## Ejemplos reales de antes y después

En `reservation.service.ts`, `overlaps` tenía esta descripción:

```typescript
/**
 * Ejecuta la lógica de overlaps( en el flujo del frontend.
 */
```

Ahora explica el contrato temporal y su efecto en reservas consecutivas:

```typescript
/**
 * Detecta intersección entre intervalos semiabiertos [inicio, fin).
 * Así una mesa puede reutilizarse exactamente al terminar la reserva anterior.
 * @param firstStart - Inicio absoluto del primer intervalo, en milisegundos.
 * @param firstEnd - Fin exclusivo del primer intervalo, en milisegundos.
 * @param secondStart - Inicio absoluto del segundo intervalo, en milisegundos.
 * @param secondEnd - Fin exclusivo del segundo intervalo, en milisegundos.
 * @returns Si ambos intervalos comparten tiempo de ocupación.
 */
```

En `reservation.type.ts`, `ReservationDraft` pasó de «Describe el tipo o
contrato ReservationDraft utilizado por el frontend» a:

```typescript
/**
 * Selección temporal del asistente y datos de contacto escritos por el cliente.
 * Los valores null indican pasos pendientes o invalidados al reconciliar cambios;
 * todavía no representan una reserva confirmada ni almacenada.
 */
```

En las pruebas, «Grupo de pruebas.» dejó paso, por ejemplo, a una explicación
de las tres ocupaciones, los 22 tamaños de grupo y las 20 mesas que producen
las 1.320 comparaciones. Se eliminaron 60 comentarios repetidos sobre casos cuyo
nombre ya describía el comportamiento.

## Problemas funcionales y límites observados

Ninguno de estos comportamientos se ha corregido durante la documentación.

| Ubicación | Comprobación y consecuencia |
| --- | --- |
| `utils/reservationDate.ts` | `0099-01-01` supera el validador, pero sumar un día devuelve `1999-01-02`; convertir sus `12:00` en UTC devuelve `null`. `Date.UTC` interpreta los años 1–99 dentro del siglo XX. No afecta las fechas contemporáneas del restaurante. |
| `utils/reservationDate.ts` | `formatReservationDate('2026-03-28', 'Pacific/Kiritimati')` muestra el 29 de marzo. El ancla de mediodía UTC cambia de día en zonas UTC+12 o superiores admitidas por la configuración. En `Atlantic/Canary` muestra el 28. |
| `services/tableAssignmentEngine.ts` | Con una configuración válida que reduce a una silla habitual la mesa interior 11 y el total a 41, las mesas libres `[11,12,13]`, cuatro comensales y preferencia 11 producen `REQUESTED_TABLE_UNAVAILABLE`. Las tres mesas suman cinco plazas normales; la búsqueda convencional interior solo evalúa el número teórico de dos mesas y no amplía como terraza. |
| `services/reservation.service.ts` | Sin `options.reference`, `getReservationAvailability` toma varios instantes para el snapshot, los mocks y el motivo detallado. Un reloj controlado que cruza de `11:59:59.900` a `12:00:00.100` produce mesas habilitadas y asignación para las 12:00 junto con `INVALID_TIME`. La página actual pasa `reference` explícitamente. |
| `components/Navbar/Navbar.tsx` y `App.tsx` | Hay enlaces a `/opiniones` y `/contacto` sin rutas implementadas para esas vistas. |
| `Hero.tsx`, `Islas.tsx` y `Bebidas.tsx` | Algunos botones de carta/descubrimiento no tienen destino ni manejador. |
| `Bebidas.module.css` y `styles/variables.css` | Se usa `--space-13` sin declaración ni fallback, por lo que esa declaración de espaciado no aporta el valor esperado. |
| Idiomas | La navegación y varias secciones usan i18next; carta, reservas y pie conservan texto en español. Cambiar de idioma no traduce toda la aplicación. |

Los cuatro primeros casos se comprobaron con consultas aisladas al código
existente; no se añadieron pruebas permanentes ni se modificó el motor. Los
restantes se contrastaron leyendo los componentes, las rutas y los estilos.
También se observaron reglas heredadas o duplicadas en `AdelantoCarta.module.css`
y una media query redundante anidada en `Cierre.module.css`; no se modificaron.

La ausencia de persistencia, autenticación, concurrencia, gestión de clientes,
camareros y administración pertenece al alcance pendiente del producto. La
futura integración con Django deberá resolver esas responsabilidades.

## Verificaciones

Entorno utilizado: Node.js `22.22.2` y npm `10.9.7`, con las dependencias ya
instaladas. No se modificaron manifiestos, versiones ni lock.

| Comprobación | Resultado |
| --- | --- |
| Revisión de cambios mediante Git | Solo documentación, comentarios y espacios asociados. |
| Equivalencia de 104 archivos no Python ni Markdown, excluyendo recursos visuales | Satisfactoria: TypeScript/TSX/JS impresos sin comentarios idénticos; CSS sin comentarios con cadenas y separación conservadas; HTML, JSON/JSONC y patrones/configuración equivalentes. |
| Equivalencia de 21 módulos Python | AST idéntico tras excluir el docstring del módulo. No se añadieron declaraciones ejecutables. |
| Búsqueda de las ocho familias genéricas en código propio | Cero coincidencias. Los ejemplos históricos permanecen únicamente en este informe. |
| `npm test` | Correcto, incluida comprobación de tipos de pruebas. |
| Ejecución directa de la suite para obtener desglose | 76 pruebas aprobadas, seis grupos; cero fallos, omisiones o cancelaciones. |
| `npm run lint` | Correcto. |
| `npx tsc -b` | Correcto para cliente, configuración Vite y pruebas. |
| `npm run build` | Correcto; Vite 8.4.1 transforma 2.330 módulos y genera `frontend/dist`. |
| `git diff --check` | Correcto. |

La comparación usa la revisión base, no una copia creada después de editar.
Los helpers de comprobación se mantuvieron fuera del repositorio. La compilación
generó sus artefactos habituales ignorados por Git, sin incluirlos en el cambio.
Los resultados confirman que esta edición no altera el código comprobado;
no convierten los límites funcionales anteriores en funcionalidades resueltas.

## Archivos conservados y excluidos de edición

| Archivos | Motivo y cobertura documental |
| --- | --- |
| `frontend/eslint.config.js` | Leído completo; encabezado existente específico y correcto. |
| `frontend/vite.config.ts` | Leído completo; encabezado existente específico y correcto. |
| `frontend/index.html` | Leído completo; comentario existente de montaje y metadatos correcto. |
| `frontend/package.json` | JSON estricto; scripts y dependencias explicados en README. |
| `frontend/src/locales/es.json`, `en.json`, `de.json`, `fr.json` | JSON estricto; diccionarios leídos y descritos en i18n y README. |
| `frontend/tests/assignmentScenarios.json` | JSON estricto; 17 escenarios leídos y documentados desde las pruebas y la guía del motor. |
| `frontend/package-lock.json` | Lock generado, sin edición. Se consultó la metadata de engines para precisar el requisito de Node del README. |
| `frontend/src/assets/` (30 archivos: 17 PNG, 12 WebP y un SVG) | Recursos visuales excluidos de documentación interna; sus consumidores explican su uso. Sin cambios. |
| `backend/static/.gitkeep` | Marcador vacío para conservar el directorio, sin código que documentar. |
| `frontend/node_modules/`, `frontend/dist/` y cachés | Dependencias externas y artefactos generados, excluidos de la revisión de código propio y del commit. |

## Inventario exacto de archivos documentados

La siguiente lista incluye los 116 archivos existentes modificados y este
informe nuevo. Los archivos revisados sin cambios aparecen en la tabla anterior.

- [.gitignore](../.gitignore)
- [README.md](../README.md)
- [backend/.gitignore](../backend/.gitignore)
- [backend/apps/__init__.py](../backend/apps/__init__.py)
- [backend/apps/accounts/__init__.py](../backend/apps/accounts/__init__.py)
- [backend/apps/menu/__init__.py](../backend/apps/menu/__init__.py)
- [backend/apps/qrcodes/__init__.py](../backend/apps/qrcodes/__init__.py)
- [backend/apps/reservations/__init__.py](../backend/apps/reservations/__init__.py)
- [backend/apps/reviews/__init__.py](../backend/apps/reviews/__init__.py)
- [backend/apps/staff/__init__.py](../backend/apps/staff/__init__.py)
- [backend/apps/tables/__init__.py](../backend/apps/tables/__init__.py)
- [backend/config/__init__.py](../backend/config/__init__.py)
- [backend/config/asgi.py](../backend/config/asgi.py)
- [backend/config/settings/__init__.py](../backend/config/settings/__init__.py)
- [backend/config/settings/base.py](../backend/config/settings/base.py)
- [backend/config/settings/development.py](../backend/config/settings/development.py)
- [backend/config/settings/production.py](../backend/config/settings/production.py)
- [backend/config/urls.py](../backend/config/urls.py)
- [backend/config/wsgi.py](../backend/config/wsgi.py)
- [backend/core/__init__.py](../backend/core/__init__.py)
- [backend/core/permissions.py](../backend/core/permissions.py)
- [backend/core/utils.py](../backend/core/utils.py)
- [backend/core/validators.py](../backend/core/validators.py)
- [backend/manage.py](../backend/manage.py)
- [backend/requirements/base.txt](../backend/requirements/base.txt)
- [backend/requirements/development.txt](../backend/requirements/development.txt)
- [backend/requirements/production.txt](../backend/requirements/production.txt)
- [docs/documentation-review.md](../docs/documentation-review.md)
- [docs/reservation-engine.md](../docs/reservation-engine.md)
- [frontend/src/App.tsx](../frontend/src/App.tsx)
- [frontend/src/components/Button/Button.module.css](../frontend/src/components/Button/Button.module.css)
- [frontend/src/components/Button/Button.tsx](../frontend/src/components/Button/Button.tsx)
- [frontend/src/components/Button/ButtonLink.tsx](../frontend/src/components/Button/ButtonLink.tsx)
- [frontend/src/components/Footer/Footer.module.css](../frontend/src/components/Footer/Footer.module.css)
- [frontend/src/components/Footer/Footer.tsx](../frontend/src/components/Footer/Footer.tsx)
- [frontend/src/components/Header/Header.module.css](../frontend/src/components/Header/Header.module.css)
- [frontend/src/components/Header/Header.tsx](../frontend/src/components/Header/Header.tsx)
- [frontend/src/components/LanguageSelector/LanguageSelector.module.css](../frontend/src/components/LanguageSelector/LanguageSelector.module.css)
- [frontend/src/components/LanguageSelector/LanguageSelector.tsx](../frontend/src/components/LanguageSelector/LanguageSelector.tsx)
- [frontend/src/components/Logo/Logo.module.css](../frontend/src/components/Logo/Logo.module.css)
- [frontend/src/components/Logo/Logo.tsx](../frontend/src/components/Logo/Logo.tsx)
- [frontend/src/components/MobileMenu/MobileMenu.module.css](../frontend/src/components/MobileMenu/MobileMenu.module.css)
- [frontend/src/components/MobileMenu/MobileMenu.tsx](../frontend/src/components/MobileMenu/MobileMenu.tsx)
- [frontend/src/components/Navbar/Navbar.module.css](../frontend/src/components/Navbar/Navbar.module.css)
- [frontend/src/components/Navbar/Navbar.tsx](../frontend/src/components/Navbar/Navbar.tsx)
- [frontend/src/components/reservations/ReservationCalendar.module.css](../frontend/src/components/reservations/ReservationCalendar.module.css)
- [frontend/src/components/reservations/ReservationCalendar.tsx](../frontend/src/components/reservations/ReservationCalendar.tsx)
- [frontend/src/components/reservations/ReservationContactStep.tsx](../frontend/src/components/reservations/ReservationContactStep.tsx)
- [frontend/src/components/reservations/ReservationDateStep.tsx](../frontend/src/components/reservations/ReservationDateStep.tsx)
- [frontend/src/components/reservations/ReservationPeopleStep.tsx](../frontend/src/components/reservations/ReservationPeopleStep.tsx)
- [frontend/src/components/reservations/ReservationSteps.module.css](../frontend/src/components/reservations/ReservationSteps.module.css)
- [frontend/src/components/reservations/ReservationTablePlan.module.css](../frontend/src/components/reservations/ReservationTablePlan.module.css)
- [frontend/src/components/reservations/ReservationTablePlan.tsx](../frontend/src/components/reservations/ReservationTablePlan.tsx)
- [frontend/src/components/reservations/ReservationTableStep.tsx](../frontend/src/components/reservations/ReservationTableStep.tsx)
- [frontend/src/components/reservations/ReservationTimeStep.tsx](../frontend/src/components/reservations/ReservationTimeStep.tsx)
- [frontend/src/components/reservations/StepProgress.module.css](../frontend/src/components/reservations/StepProgress.module.css)
- [frontend/src/components/reservations/StepProgress.tsx](../frontend/src/components/reservations/StepProgress.tsx)
- [frontend/src/context/LanguageContext.tsx](../frontend/src/context/LanguageContext.tsx)
- [frontend/src/hooks/useAvailability.ts](../frontend/src/hooks/useAvailability.ts)
- [frontend/src/hooks/useMenu.ts](../frontend/src/hooks/useMenu.ts)
- [frontend/src/hooks/useReservations.ts](../frontend/src/hooks/useReservations.ts)
- [frontend/src/hooks/useScrollReveal.ts](../frontend/src/hooks/useScrollReveal.ts)
- [frontend/src/i18n/index.ts](../frontend/src/i18n/index.ts)
- [frontend/src/main.tsx](../frontend/src/main.tsx)
- [frontend/src/mocks/dishes.ts](../frontend/src/mocks/dishes.ts)
- [frontend/src/mocks/reservations.ts](../frontend/src/mocks/reservations.ts)
- [frontend/src/mocks/reviews.ts](../frontend/src/mocks/reviews.ts)
- [frontend/src/mocks/waiters.ts](../frontend/src/mocks/waiters.ts)
- [frontend/src/pages/carta/Carta.module.css](../frontend/src/pages/carta/Carta.module.css)
- [frontend/src/pages/carta/Carta.tsx](../frontend/src/pages/carta/Carta.tsx)
- [frontend/src/pages/carta/CartaCategoria.tsx](../frontend/src/pages/carta/CartaCategoria.tsx)
- [frontend/src/pages/carta/carta.types.ts](../frontend/src/pages/carta/carta.types.ts)
- [frontend/src/pages/home/home.tsx](../frontend/src/pages/home/home.tsx)
- [frontend/src/pages/home/sections/adelanto-carta/AdelantoCarta.module.css](../frontend/src/pages/home/sections/adelanto-carta/AdelantoCarta.module.css)
- [frontend/src/pages/home/sections/adelanto-carta/AdelantoCarta.tsx](../frontend/src/pages/home/sections/adelanto-carta/AdelantoCarta.tsx)
- [frontend/src/pages/home/sections/ambiente/Ambiente.module.css](../frontend/src/pages/home/sections/ambiente/Ambiente.module.css)
- [frontend/src/pages/home/sections/ambiente/Ambiente.tsx](../frontend/src/pages/home/sections/ambiente/Ambiente.tsx)
- [frontend/src/pages/home/sections/bebidas/Bebidas.module.css](../frontend/src/pages/home/sections/bebidas/Bebidas.module.css)
- [frontend/src/pages/home/sections/bebidas/Bebidas.tsx](../frontend/src/pages/home/sections/bebidas/Bebidas.tsx)
- [frontend/src/pages/home/sections/cierre/Cierre.module.css](../frontend/src/pages/home/sections/cierre/Cierre.module.css)
- [frontend/src/pages/home/sections/cierre/Cierre.tsx](../frontend/src/pages/home/sections/cierre/Cierre.tsx)
- [frontend/src/pages/home/sections/hero/Hero.module.css](../frontend/src/pages/home/sections/hero/Hero.module.css)
- [frontend/src/pages/home/sections/hero/Hero.tsx](../frontend/src/pages/home/sections/hero/Hero.tsx)
- [frontend/src/pages/home/sections/islas/Islas.module.css](../frontend/src/pages/home/sections/islas/Islas.module.css)
- [frontend/src/pages/home/sections/islas/Islas.tsx](../frontend/src/pages/home/sections/islas/Islas.tsx)
- [frontend/src/pages/home/sections/welcome/Welcome.module.css](../frontend/src/pages/home/sections/welcome/Welcome.module.css)
- [frontend/src/pages/home/sections/welcome/Welcome.tsx](../frontend/src/pages/home/sections/welcome/Welcome.tsx)
- [frontend/src/pages/reservations/Reservas.module.css](../frontend/src/pages/reservations/Reservas.module.css)
- [frontend/src/pages/reservations/Reservas.tsx](../frontend/src/pages/reservations/Reservas.tsx)
- [frontend/src/pages/reservations/reservationWizard.ts](../frontend/src/pages/reservations/reservationWizard.ts)
- [frontend/src/routes/AppRouter.tsx](../frontend/src/routes/AppRouter.tsx)
- [frontend/src/services/api.ts](../frontend/src/services/api.ts)
- [frontend/src/services/menu.service.ts](../frontend/src/services/menu.service.ts)
- [frontend/src/services/reservation.service.ts](../frontend/src/services/reservation.service.ts)
- [frontend/src/services/reservationConfig.ts](../frontend/src/services/reservationConfig.ts)
- [frontend/src/services/review.service.ts](../frontend/src/services/review.service.ts)
- [frontend/src/services/tableAssignmentEngine.ts](../frontend/src/services/tableAssignmentEngine.ts)
- [frontend/src/services/waiter.service.ts](../frontend/src/services/waiter.service.ts)
- [frontend/src/styles/global.css](../frontend/src/styles/global.css)
- [frontend/src/styles/reset.css](../frontend/src/styles/reset.css)
- [frontend/src/styles/typography.css](../frontend/src/styles/typography.css)
- [frontend/src/styles/utilities.css](../frontend/src/styles/utilities.css)
- [frontend/src/styles/variables.css](../frontend/src/styles/variables.css)
- [frontend/src/types/dish.types.ts](../frontend/src/types/dish.types.ts)
- [frontend/src/types/reservation.type.ts](../frontend/src/types/reservation.type.ts)
- [frontend/src/types/review.types.ts](../frontend/src/types/review.types.ts)
- [frontend/src/types/waiter.types.ts](../frontend/src/types/waiter.types.ts)
- [frontend/src/utils/formatDate.ts](../frontend/src/utils/formatDate.ts)
- [frontend/src/utils/formatPrice.ts](../frontend/src/utils/formatPrice.ts)
- [frontend/src/utils/reservationDate.ts](../frontend/src/utils/reservationDate.ts)
- [frontend/src/utils/reservationValidation.ts](../frontend/src/utils/reservationValidation.ts)
- [frontend/src/utils/validators.ts](../frontend/src/utils/validators.ts)
- [frontend/tests/reservation.service.test.ts](../frontend/tests/reservation.service.test.ts)
- [frontend/tsconfig.app.json](../frontend/tsconfig.app.json)
- [frontend/tsconfig.json](../frontend/tsconfig.json)
- [frontend/tsconfig.node.json](../frontend/tsconfig.node.json)
- [frontend/tsconfig.tests.json](../frontend/tsconfig.tests.json)
