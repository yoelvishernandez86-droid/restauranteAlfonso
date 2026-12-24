# Informe de revisión de la documentación

Este documento conserva el registro de la revisión exclusivamente documental
realizada en `20a7d03`. Las secciones hasta su inventario describen aquel trabajo
y sus resultados históricos. La sección final, «Correcciones funcionales
posteriores», registra la solución y las pruebas añadidas después sobre esa base.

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

Ninguno de estos comportamientos se corrigió durante la tarea documental de
`20a7d03`. Los cuatro primeros se han corregido posteriormente con regresiones
automatizadas; su causa, solución y evidencia figuran al final de este informe.
Los restantes continúan pendientes y no forman parte de esa corrección.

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

## Correcciones funcionales posteriores: consolidación del paso uno

Trabajo posterior sobre la base `20a7d03`, el 24 de diciembre de 2026. Su alcance
es resolver exclusivamente los cuatro defectos del motor indicados en el registro
histórico. Se mantienen los valores predeterminados del restaurante, las reglas
de prioridad, el diseño, las dependencias y la primera fase de desarrollo.

### Causas, soluciones y regresiones

| Defecto | Causa exacta | Corrección y evidencia permanente |
| --- | --- | --- |
| Agrupaciones interiores | La búsqueda convencional probaba solo `ceil(guestCount / seatsPerTable)`, aunque las sillas reales no alcanzaran. La excepción también calculaba cabeceras y su cota superior suponiendo mesas homogéneas. | `getTableAssignmentResult` amplía los tamaños convencionales hasta agotar las mesas libres. Solo después considera excepciones por tamaño ascendente y valida sus cabeceras reales. La regresión «agrupa 11, 12 y 13 cuando la mesa 11 tiene una silla» exige incluir la mesa seleccionada; las 19 pruebas de `tableAssignment.regression.test.ts` cubren además automático, prioridades, sillas, configuraciones y excepciones. |
| Referencias temporales contradictorias | Las consultas capturaban una referencia, pero `getBookings` podía leer otra. El resumen recalculaba el motivo con opciones originales y podía generar otros mocks. El código de confirmación consultaba `Date.now()` por separado. | Las operaciones capturan una referencia o respetan la explícita; `getBookings` exige recibirla. Resumen y reconciliación reutilizan las ocupaciones ya resueltas. La confirmación deriva el código de su propia referencia. Las 22 pruebas de `reservationClock.regression.test.ts` controlan el reloj sin esperas y contrastan disponibilidad, asignación, rechazo, reconciliación y confirmación. |
| Fecha civil desplazada en zonas extremas | La etiqueta interpretaba los campos civiles como un instante al mediodía UTC y lo convertía a otra zona. En Kiritimati ese instante ya pertenecía al día siguiente. | `formatReservationDate` valida fecha y zona, pero presenta sus campos civiles mediante una representación y un formato ambos UTC. La zona sigue interpretando horas locales cuando se solicitan instantes, no etiquetas civiles. Hay 48 combinaciones de ocho fechas y seis zonas, más un día omitido en Samoa y una zona inválida, en `reservationDate.regression.test.ts`. |
| Años anteriores al 100 | `Date.UTC` reinterpretaba los años bajos como 1900–1999; las claves tampoco completaban las cuatro cifras del año. Además, las conversiones antiguas necesitaban preservar los segundos del offset y distinguir muestras anteriores a la era común. | El helper `createUtcCalendarDate` usa `setUTCFullYear`; aritmética y calendario lo reutilizan. Las claves completan el año, el validador usa reglas gregorianas y la conversión conserva segundos y era. Las regresiones fijan suma, resta, mes, año, bisiestos, diferencias, UTC e históricos IANA, incluido el inicio del año 1. |

La búsqueda interior reutiliza `interiorCandidates` y `validateAssignment`.
Dentro de cada tamaño conserva recorrido, inversión por origen y desempates;
la primera solución del menor tamaño válido gana. El recorrido convencional
completo precede a cualquier excepción, aunque esta pudiera usar menos mesas.
La excepción requiere la bandera activa, respeta la alternativa de terraza y
solo devuelve candidatos que realmente usan cabeceras. No cambia la búsqueda
de terraza ni permite mezclar zonas o ignorar una mesa específica.

Los mocks no consultan un reloj auxiliar: `getMockReservations` ya capturaba
una sola referencia por invocación, y el servicio ahora se la propaga siempre.
`createReservationService` conserva la configuración y resuelve el tiempo en
cada llamada; no fija un instante para toda la vida del formulario. Una reserva
válida a las 11:30 con 30 minutos de antelación puede dejar de serlo un milisegundo
más tarde, y una confirmación posterior debe rechazarla. Ese comportamiento se
comprueba aparte de la coherencia interna de una consulta.

`HH:mm` sigue representando una hora local sin segundos de entrada; la conversión
elige su segundo cero. Se siguen rechazando huecos y horas repetidas durante DST.
Las fechas civiles admitidas mantienen su día incluso si la zona omitió esa fecha
completa; ello no convierte una hora local inexistente en una reserva válida.

### Funciones y archivos modificados

| Archivo | Cambio concreto |
| --- | --- |
| `frontend/src/services/tableAssignmentEngine.ts` | Búsqueda progresiva convencional y excepcional en `getTableAssignmentResult`; JSDoc de esa función y de `getInteriorRequiredTables`. No se añade otro generador de combinaciones. |
| `frontend/src/services/reservation.service.ts` | Referencia resuelta en `getAvailableTables`, `getAvailableTimeSlots`, `getReservationAvailability`, `getTableAssignment` y `getTableAssignmentResult`; contrato obligatorio de referencia en `getBookings`; fuente de ocupación compartida en `reconcileReservationDraft`; código de `submitMockReservation` derivado del mismo instante; documentación de `createReservationService`. |
| `frontend/src/mocks/reservations.ts` | JSDoc de `getMockReservations` actualizado para expresar captura única y referencia propagada. No cambian los registros simulados. |
| `frontend/src/utils/reservationDate.ts` | Nuevo `createUtcCalendarDate`; cambios en `getDateTimeParts`, `getZonedDateTimeTimestamp`, `formatDateKey`, `addCalendarDays`, `addCalendarMonths`, `getDateDifferenceInDays` y `formatReservationDate`. `DateTimeParts` incorpora segundos. |
| `frontend/src/utils/reservationValidation.ts` | `isValidReservationDateKey` calcula los días de mes mediante las reglas bisiestas gregorianas. El rango de entrada permanece igual. |
| `frontend/src/components/reservations/ReservationCalendar.tsx` | Reutiliza el helper para día de semana, longitud de mes y etiqueta, y conserva las cuatro cifras del año al comparar meses. No cambia estilos ni distribución. |
| `frontend/tests/tableAssignment.regression.test.ts` | 19 regresiones físicas y de prioridades. |
| `frontend/tests/reservationClock.regression.test.ts` | 22 regresiones temporales y de coherencia entre operaciones e instancias. |
| `frontend/tests/reservationDate.regression.test.ts` | 64 regresiones de fechas civiles, años bajos y cambios estacionales. |
| `frontend/package.json` | El script de pruebas descubre `tests/*.test.ts` para incluir las tres suites nuevas. No se modifican dependencias ni versiones. |
| `docs/reservation-engine.md` | Describe la búsqueda progresiva, referencia por operación, fechas civiles, años bajos y nuevas suites. |
| `docs/documentation-review.md` | Conserva la revisión histórica y añade esta actualización de causas, correcciones y evidencia. |

No se elimina ni modifica la suite original de 76 pruebas ni sus escenarios JSON.
El archivo de configuración del restaurante y el lock conservan su contenido.

### Pruebas que fallaron antes y pasan después

Cada defecto tuvo una regresión ejecutada antes de modificar su implementación.
Las cifras siguientes corresponden a ejecuciones directas, con resultados
individuales de las pruebas, sin sumar una simulación interna como una prueba nueva.

| Suite o grupo | Antes de corregir | Después de corregir |
| --- | --- | --- |
| Agrupación interior: 19 regresiones | 11 correctas, 8 fallidas. El caso 11–12–13 rechazaba la reserva; otras pérdidas afectaban capacidades normales y cabeceras reales. | 19 correctas; el caso principal devuelve `[11,12,13]`, sin cabeceras y conservando la mesa 11. |
| Reloj e integración: 22 regresiones | 10 correctas, 12 fallidas: 11 por lecturas o referencias temporales y una por el caso interior de integración. | 22 correctas, sin lecturas auxiliares ni contradicción del resumen. |
| Formato civil: 50 regresiones iniciales | 41 correctas, 9 fallidas: las ocho fechas de Kiritimati y el día civil omitido de Samoa. | 50 correctas. `2026-03-28` muestra el sábado 28 en las seis zonas solicitadas. |
| Años bajos: 8 regresiones iniciales | Una correcta y 7 fallidas en claves, aritmética, formato y conversión. | Las ocho correctas; se añaden otras dos para la cuadrícula UTC y el cruce al año astronómico cero. |
| Límites de calendario y DST: 4 regresiones | 4 correctas. | 4 correctas; no se debilita la política de rechazo de horas inexistentes o ambiguas. |

La suite final de fechas tiene 64 casos: los 62 iniciales más dos que verifican
el helper y el cruce de era. Las tres suites nuevas reúnen 105 pruebas; junto con
las 76 existentes, el conjunto contiene 181 pruebas en 12 grupos.
Los registros de las ejecuciones rojas y verdes se conservaron durante el trabajo
fuera del repositorio; las pruebas permanentes contienen los escenarios reproducibles.

La suite original sigue incluyendo 92.928 evaluaciones de asignación, 1.320
comparaciones entre plano y servicio y 17 escenarios JSON. Esas comprobaciones
se ejecutan dentro de los casos existentes; no se cuentan de nuevo como 94.265
pruebas independientes ni sustituyen las regresiones específicas.

### Auditoría de coherencia y verificaciones finales

El flujo interior de integración usa una configuración heterogénea, ocupaciones
de ambas zonas y una mesa específica. Compara las marcas de cada mesa con una
solicitud concreta, comprueba la franja, conserva el borrador reconciliado y
confirma con la misma referencia y ocupación. Una consulta posterior produce
el mismo resultado, porque confirmar no persiste ni modifica los mocks.

Los fixtures congelados descubren escrituras en inventario, reglas, reservas
y borrador. Se clonan antes de congelarlos para no congelar las referencias
compartidas de la configuración predeterminada. Otra prueba usa dos fachadas con
horarios, zonas y antelación distintos, e intenta sustituir su configuración por
`options.configuration`: cada instancia conserva su configuración efectiva.

| Comprobación coordinada | Resultado |
| --- | --- |
| `npm test` con las cuatro suites y comprobación de tipos | Correcto. |
| Conteo del conjunto | 181 pruebas en 12 grupos. |
| ESLint | Pendiente de la ejecución final coordinada. |
| TypeScript de los tres contextos | Pendiente de la ejecución final coordinada. |
| Compilación de producción | Pendiente de la ejecución final coordinada. |
| Matriz de zonas horarias del proceso | Pendiente de la ejecución final coordinada. |
| Valores originales de configuración y dependencias | Sin cambios funcionales; verificación final de Git pendiente. |
| `git diff --check` | Pendiente de la ejecución final coordinada. |

### Alcance pendiente y criterio de cierre

Las rutas sin vistas, botones sin acción, traducción parcial y observaciones CSS
continúan pendientes: están fuera de estos cuatro defectos y no se corrigieron.
La confirmación sigue siendo simulada y su código no tiene garantía de unicidad;
dos confirmaciones con la misma referencia pueden compartir código.
La fábrica conserva referencias de arrays conforme al contrato documentado;
las operaciones comprobadas no las modifican ni comparten un reloj entre servicios.

El contrato de entrada de fechas continúa siendo 0001–9999. La aritmética puede
normalizar un desplazamiento que salga de ese dominio hacia el año 0 o 10000;
esta tarea no amplía el contrato para aceptar esos resultados como nuevas entradas.
Las regresiones históricas se ejecutan con los datos IANA/ICU disponibles en Node;
no implementan una base de zonas horarias propia.

Las regresiones específicas demuestran la corrección de los cuatro defectos.
El veredicto definitivo de preparación del paso uno queda condicionado a terminar
satisfactoriamente las verificaciones coordinadas anteriores. No se implementan
Django, persistencia, autenticación ni concurrencia durante esta consolidación.
