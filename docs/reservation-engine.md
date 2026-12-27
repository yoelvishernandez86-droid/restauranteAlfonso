# Motor de reservas: primera fase

Referencia histórica del paso 1, conservada para las pruebas comparativas con
Python. Desde el paso 2.6, el flujo real usa la
[integración React/Django](frontend-backend-integration.md); la descripción
siguiente corresponde a la simulación original, fuera de la ruta productiva.

El motor calcula disponibilidad y asignaciones en el navegador. La página
`Reservas.tsx` recoge un borrador en cinco pasos y usa el servicio para mostrar
horas, habilitar mesas, reconciliar selecciones y simular una confirmación.
Todavía no existen peticiones a Django ni almacenamiento de nuevas reservas.

## Responsabilidades y recorrido de los datos

| Archivo | Responsabilidad |
| --- | --- |
| `frontend/src/types/reservation.type.ts` | Borrador, ocupaciones simuladas, preferencias, asignaciones y resultados del servicio. |
| `frontend/src/services/reservationConfig.ts` | Inventario inicial, parámetros, reglas de prioridad, construcción y validación de configuraciones. |
| `frontend/src/utils/reservationValidation.ts` | Formatos estrictos, límites de comensales y último inicio efectivo. |
| `frontend/src/utils/reservationDate.ts` | Días locales, zona horaria, conversión a instantes y formato de presentación. |
| `frontend/src/mocks/reservations.ts` | Ocupaciones relativas al día de referencia, calculadas en la zona del restaurante. |
| `frontend/src/services/tableAssignmentEngine.ts` | Búsqueda pura de agrupaciones a partir de mesas libres y capacidades. |
| `frontend/src/services/reservation.service.ts` | Horarios, llegadas, sillas simultáneas, solapamientos y adaptación al asistente. |
| `frontend/src/pages/reservations/reservationWizard.ts` | Reductor de pasos, transiciones, contacto, errores y resultado simulado. |
| `frontend/src/pages/reservations/Reservas.tsx` | Coordinación de la interfaz, validación de contacto y llamadas al servicio. |
| `frontend/src/components/reservations/` | Selectores, calendario, plano, progreso y formulario de contacto controlados por la página. |
| `frontend/tests/reservation.service.test.ts` | Reglas, configuraciones alternativas, integración e invariantes. |
| `frontend/tests/tableAssignment.regression.test.ts` | Capacidades interiores heterogéneas, ampliación de agrupaciones y prioridades. |
| `frontend/tests/reservationClock.regression.test.ts` | Reloj controlado, referencia única y coherencia de consulta, reconciliación y confirmación. |
| `frontend/tests/reservationDate.regression.test.ts` | Fechas civiles, años 1–99, offsets históricos y cambios estacionales. |
| `frontend/tests/assignmentScenarios.json` | 17 entradas y resultados físicos de referencia sin dependencias de React. |

La página crea una fachada mediante `createReservationService(configuration)`.
Así las franjas, el plano, la reconciliación y la confirmación usan las mismas
reglas. El servicio toma las reservas inyectadas en `options.reservations` o,
cuando se omiten, los mocks relativos. Un array vacío significa explícitamente
que no hay reservas, por lo que también desactiva esos mocks.

Cada operación pública toma `reference` al comenzar, o captura `new Date()` una
sola vez cuando no se proporciona. Esa misma referencia determina el día local,
los mocks, la antelación, el plano, las asignaciones y el motivo de rechazo.
Las consultas compuestas resuelven también sus ocupaciones una vez y las
reutilizan en sus comprobaciones internas. La fachada conserva configuración,
pero no conserva un reloj entre llamadas: otra consulta o confirmación puede
evaluar un instante posterior.

Cada consulta conserva solo las ocupaciones de la fecha solicitada, convierte
sus llegadas a instantes absolutos y calcula su final con la duración configurada.
Un índice por identificador permite consultar los intervalos de cada mesa. Si
los límites globales permiten reservar, el servicio elimina las mesas solapadas
y envía los identificadores libres al motor físico.

```mermaid
flowchart TD
    A[Borrador: personas, fecha, hora y preferencia] --> B[Servicio ligado a configuracion]
    B --> C[Validar entrada y restricciones temporales]
    C --> D[Limitar llegadas y sillas simultaneas]
    D --> E[Obtener mesas libres por zona]
    E --> F[Motor de agrupaciones y prioridades]
    F --> G[Asignacion o motivo de rechazo]
    G --> H[Plano y resumen del asistente]
    H --> I[Reconciliar al cambiar selecciones]
    H --> J[Revalidar y devolver confirmacion simulada]
```

## Valores iniciales y restricciones

Estos valores describen la configuración predeterminada actual; no son números
inmutables incrustados en todo el flujo.

| Concepto | Valor inicial | Interpretación |
| --- | --- | --- |
| Mesas | 20: terraza 1–10, interior 11–20 | Inventario físico suministrado en `tables`. |
| Sillas | 42 compartidas | Límite simultáneo común; no son 42 plazas por zona. |
| Sillas habituales por mesa | 2; terraza 9 y 10 tienen 3 | Inventario descrito por `normalChairCount`, cuya suma inicial es 42. |
| Zona horaria | `Atlantic/Canary` | Se usa para interpretar fechas y horas del restaurante. |
| Apertura / cierre | `12:00` / `22:00` | Horario local del mismo día; la configuración actual exige apertura anterior al cierre. |
| Último inicio configurado | `20:30` | Además se acota por cierre menos duración. |
| Duración | 90 minutos | Tiempo transcurrido de ocupación de mesas y sillas. |
| Franja | 30 minutos | Separación de inicios y ventana para contar llegadas, anclada a la apertura. |
| Llegadas por franja | 2 reservas | Cada reserva cuenta una vez, aunque ocupe varias mesas. |
| Comensales por reserva | 1–22 | Límite de grupo; se valida contra el aforo y capacidad máxima de una zona. |
| Antelación mínima | 0 minutos | No añade margen adicional; el minuto actual y las horas pasadas siguen rechazándose. |
| Cabeceras interiores | Permitidas como último recurso | Regla activada por `allowIndoorHeadSeatsAsLastResort`. |

La capacidad física se parametriza mediante `assignment`: inicialmente hay dos
asientos de cálculo por mesa, capacidad individual de tres, una cabecera para
una mesa y dos cabeceras para un grupo. Por tanto, la capacidad teórica inicial
es `3` para una mesa y `tableCount * 2 + 2` para varias.

El cálculo también limita las plazas normales de cada mesa a
`min(normalChairCount, seatsPerTable)`. El inventario de sillas habituales y la
capacidad de cálculo tienen responsabilidades distintas: por ejemplo, la tercera
plaza de las mesas 9 y 10 consume una cabecera en el resultado inicial. Una
capacidad teórica suficiente no garantiza disponibilidad ni una combinación válida.

Las mesas de una asignación pertenecen a una única zona. Sus coordenadas `x`, `y`
sitúan el plano SVG; el motor usa identificadores y órdenes configurados para
priorizar agrupaciones. No calcula distancias geométricas ni impone una restricción
de adyacencia física a partir de esas coordenadas.

## Búsqueda y prioridades

La preferencia `{ kind: "specific", tableId }` obliga a incluir esa mesa y su
zona; no obliga a que sea la única mesa del grupo. Si no puede incluirse, la
asignación no se sustituye silenciosamente por otra mesa o zona.

En modo automático, el motor intenta terraza antes de interior convencional.
El interior convencional comienza por `ceil(guestCount / seatsPerTable)` mesas
y no utiliza cabeceras. Si las plazas normales reales no bastan, amplía el tamaño
de la agrupación hasta encontrar la primera solución válida o agotar las mesas
libres. Para cada tamaño conserva las prioridades interiores configuradas.
Por eso el resultado usa el menor número de mesas entre las soluciones
convencionales, aunque una excepción con cabeceras pudiera usar menos.
Si no hay solución convencional, la excepción recorre los tamaños desde una
mesa y acepta el primero válido con cabeceras reales, respetando los límites
físicos y la bandera de excepción. En inventarios heterogéneos puede necesitar
tantas mesas como el mínimo teórico convencional o incluso más; la necesidad
de cabeceras se calcula con las plazas normales reales del candidato.
Cuando se pide una mesa interior concreta, una solución posible en terraza impide
usar esa excepción; el resultado es `INDOOR_EXCEPTION_NOT_ALLOWED`.

En terraza se intenta primero el mínimo teórico de mesas. Si las capacidades
individuales no permiten ese tamaño, la búsqueda prueba agrupaciones mayores.
Para los candidatos del mínimo teórico, las reglas de ordenación consideran:

1. Prioridades específicas de mesas individuales para grupos de tres o de hasta dos.
2. Secuencia preferente del origen, con variantes para la mesa 2 y otros orígenes.
3. Alternativas configuradas para grupos de tres mesas: inicialmente 4, 6 y 8
   junto a la pareja 1–2, respetando el orden del origen.
4. Coincidencia exacta con secuencias preferentes, parejas habituales completas,
   posición del origen y menor amplitud entre identificadores.
5. Desempate lexicográfico numérico de los identificadores.

Cuando la búsqueda necesita ampliar ese mínimo, ordena los candidatos del primer
tamaño viable únicamente por `candidateRank` y `compareTableIds`. Esa rama no
repite los desempates adicionales de parejas, posición del origen o amplitud.

En interior se generan combinaciones siguiendo `interiorTableOrder`; determinados
orígenes invierten ese orden mediante `interiorReverseOrderOrigins`. Se prefieren
grupos consecutivos en el orden configurado, después la posición de la mesa origen
y finalmente el desempate numérico. La continuidad es una preferencia de selección,
no una prohibición absoluta de combinar mesas no consecutivas.

Antes de devolver una asignación, se comprueba que las mesas existen, están libres,
no se repiten, comparten zona, incluyen el origen obligatorio y respetan plazas
normales, cabeceras, capacidad teórica y sillas totales.

## Tiempo, solapamientos y aforo

Las fechas de entrada deben ser reales y tener formato `YYYY-MM-DD`; las horas
deben ajustarse exactamente a `HH:mm`. No se recortan espacios ni se aceptan
segundos. Los inicios se alinean respecto a la apertura, que puede ser, por
ejemplo, `13:15`; no se presupone que todas las franjas empiecen a una hora exacta.

El último inicio efectivo es el mínimo entre `latestStartTime` y
`closingTime - durationMinutes`, ajustado hacia abajo a la cuadrícula de franjas
que comienza en la apertura. La validación horaria aislada no demuestra que la
fecha y hora representen un instante reservable.

Una fecha civil (`YYYY-MM-DD`) describe campos de calendario, no un instante.
`formatReservationDate` valida esos campos y la zona recibida, pero formatea una
representación auxiliar UTC también en UTC: cambiar de zona no puede convertir
el 28 en el 29 ni eliminar del rótulo un día que una zona haya omitido.
La zona sí interviene al convertir una fecha y una hora local a un instante.

`createUtcCalendarDate` construye la representación auxiliar con `setUTCFullYear`
para conservar los años 1–99. Días, meses, diferencias y cuadrícula del calendario
reutilizan esa construcción. Las claves conservan cuatro cifras de año y el
validador aplica las reglas bisiestas gregorianas sin la reinterpretación de
`Date.UTC` para años bajos. El contrato de entrada continúa admitiendo los años
0001–9999; no se ha recortado para evitar los casos históricos.

`getZonedDateTimeTimestamp` exige que una fecha y hora locales se correspondan
con un único instante en la zona IANA configurada. Las horas inexistentes del
salto de primavera y las ambiguas del cambio de otoño quedan indisponibles. No
se desplazan ni se elige una ocurrencia implícitamente. La antelación mínima y
la duración se comparan como tiempo absoluto, incluso al cruzar estos cambios.
La conversión conserva además los segundos de los offsets históricos de la zona;
`HH:mm` representa el segundo cero de ese minuto local. Las muestras que caen
antes del año 1 reconstruyen la era que informa `Intl` para no confundir el año
astronómico cero con un año positivo.

La ocupación usa intervalos semiabiertos `[inicio, fin)`: una mesa se libera
exactamente al final de la reserva. Para las sillas se recortan los intervalos
existentes a la ventana candidata y se ordenan eventos de entrada y salida.
Todos los cambios del mismo instante se suman antes de comprobar el aforo. Esto
evita contar como simultáneas reservas que ocupan partes diferentes de la ventana
o sumar artificialmente una salida y una entrada consecutivas.

Las reservas existentes se consideran datos internos tipados. El servicio rechaza
con `RangeError` una hora local inválida o ambigua de una reserva del día; no es
un validador completo de registros externos. Todas las ocupaciones usan la duración
de la configuración vigente, pues `MockReservation` no almacena duración individual.

## Contratos de consulta y confirmación

Las consultas de disponibilidad admiten `AvailabilityOptions`: configuración,
instante `reference` y reservas existentes opcionales. Inyectar los tres permite
reproducir la misma consulta sin depender del reloj ni de los datos de demostración.

| Operación | Resultado y uso |
| --- | --- |
| `isValidReservationTime(time, configuration?)` | Valida formato y horario; no fecha, disponibilidad o cambios estacionales. |
| `getTableCapacity(tableCount, configuration?)` | Capacidad teórica del número de mesas, acotado al tamaño de la zona más numerosa. |
| `getAvailableTimeSlots(date, guestCount, options?)` | Horario completo con estados `available` o `unavailable`; un inicio necesita una asignación automática posible. Una fecha pasada o un inicio DST inválido conserva las franjas deshabilitadas. |
| `getAvailableTables(date, time, guestCount, options?)` | Inventario con `available` por mesa: prueba si puede pertenecer a una asignación específica válida. Los tiempos pasados o DST inválidos conservan las mesas con `available: false`. |
| `getReservationAvailability(date, time, guestCount, preference, options?)` | Plano, asignación automática, asignación solicitada y motivo de rechazo. |
| `getTableAssignment(date, time, guestCount, preference, options?)` | Asignación o `null`, sin conservar el código de rechazo. |
| `getTableAssignmentResult(date, time, guestCount, preference, options?)` | `{ assignment, reason: null }` o `{ assignment: null, reason }`. |
| `reconcileReservationDraft(draft, reference?, configuration?, reservations?)` | Conserva las selecciones compatibles y elimina las dependientes que dejaron de ser válidas. |
| `submitMockReservation(draft, reference?, configuration?, reservations?)` | Promesa con `{ confirmationCode }` después de revalidar; rechaza con un error si la selección falla. |

Una fecha con formato o calendario inválidos o un grupo fuera de rango devuelve
`[]` en las consultas de franjas y mesas. La consulta de mesas también devuelve
`[]` si la hora no cumple el formato o el horario configurado. Una fecha pasada,
una antelación insuficiente o una hora DST inexistente o ambigua conserva el
inventario con marcas falsas y las franjas correspondientes como `unavailable`.
La variante simple de asignación devuelve `null` ante esas restricciones y la
variante detallada conserva el código de rechazo.
`getReservationAvailability` conserva el inventario con todas sus marcas falsas
ante entradas inválidas. Los errores en datos internos pueden lanzar excepciones
en lugar de convertirse en un resultado de disponibilidad.

La reconciliación conserva el contacto. Sin día o comensales borra hora y
preferencia; si la hora deja de estar disponible también borra ambas; si solo
falla la mesa o agrupación, elimina la preferencia y mantiene la hora. Devuelve
el mismo objeto cuando la selección completa sigue siendo reservable. Un borrador
incompleto puede devolverse como copia aunque sus campos no cambien de valor.

La validación de nombre, teléfono y observaciones pertenece actualmente a
`Reservas.tsx`. `submitMockReservation` comprueba la selección reservable y sus
recursos, pero no vuelve a validar el contacto. Su código `ALF-SIM-…` se deriva
del mismo `reference.getTime()` utilizado para revalidar, sin una segunda lectura
del reloj. Es un código de demostración sin garantía de unicidad. Confirmar no
añade una ocupación al mock ni impide repetir la misma reserva.

## Motivos de rechazo y precedencia

Para solicitudes tipadas y configuraciones válidas, la operación detallada del
servicio aplica estas fases antes de llamar al motor físico:

1. `INVALID_GUEST_COUNT`: grupo fuera del rango entero permitido.
2. `INVALID_DATE`: fecha con formato incorrecto o día inexistente.
3. `INVALID_TIME`: horario inválido, fecha/hora pasada, antelación insuficiente
   u hora local inexistente o ambigua.
4. `SLOT_FULL`: ya se ha alcanzado el número de llegadas de esa franja.
5. `INSUFFICIENT_CHAIRS`: el grupo supera el fondo de sillas en algún instante.

Después, el motor puede informar `REQUESTED_TABLE_UNAVAILABLE` para una mesa
específica inexistente, ocupada o sin agrupación válida;
`NO_AVAILABLE_TABLES` cuando no hay mesas libres para una solicitud automática;
`INDOOR_EXCEPTION_NOT_ALLOWED` cuando la terraza evita una excepción interior;
o `NO_VALID_COMBINATION` si la búsqueda automática no produce una agrupación.
Estos resultados dependen de la rama de búsqueda y no forman una lista lineal
de prioridades independiente de la preferencia.

El motor físico también verifica la forma de sus argumentos, identificadores
libres y valor de `occupiedChairs` antes de buscar. Esas comprobaciones tienen
su propio orden; no debe extrapolarse la precedencia temporal del servicio a
llamadas directas con argumentos mal formados.

Ejemplo de entrada directa al motor, sin fecha ni hora:

```json
{
  "guestCount": 8,
  "preference": { "kind": "specific", "tableId": 1 },
  "freeTableIds": [1, 2, 3, 5, 6, 7, 8, 9, 10],
  "occupiedChairs": 0
}
```

Con el inventario y reglas iniciales, la respuesta es:

```json
{
  "assignment": {
    "zone": "terraza",
    "tableIds": [1, 2, 6],
    "guestCount": 8,
    "requiredTables": 3,
    "headSeatsUsed": 2,
    "isExceptional": false,
    "assignmentMode": "specific"
  },
  "reason": null
}
```

Estos son contratos internos de TypeScript y ejemplos serializables, no endpoints
HTTP implementados. `AvailabilityOptions.reference` es un `Date` y el contexto
interno utiliza `Map`; no todos los tipos del servicio son DTO JSON directos.

## Construcción y validación de configuraciones

`createRestaurantConfiguration(overrides)` combina valores iniciales con cambios
parciales de `reservation`, `tables` o `assignment`. Crea objetos contenedores
nuevos, pero conserva referencias a inventarios y arrays de reglas que no se
reemplazan; el tipado `readonly` no congela los datos en tiempo de ejecución.
No modifica los valores iniciales al construir la configuración y tampoco la valida.

`validateRestaurantConfiguration(configuration)` devuelve una lista de claves
de error: comprueba inventario, referencias de prioridades, formatos y relaciones
horarias, intervalos positivos, aforo y coherencia de las capacidades, entre otras
restricciones. `createReservationService(configuration)` llama a ese validador
y lanza `RangeError` si la lista no está vacía. Las funciones sueltas del servicio
no repiten esa validación estructural completa en cada consulta.

La fachada conserva la referencia de la configuración y la impone sobre cualquier
`options.configuration` recibido por sus métodos. No almacena reservas entre
llamadas; si se inyectan ocupaciones para consultar, deben proporcionarse también
al reconciliar y confirmar para evaluar el mismo escenario.

## Pruebas y alcance de la cobertura

Desde `frontend`:

```bash
npm test
npm run lint
npx tsc -b
npm run build
```

`npm test` comprueba los tipos del proyecto de pruebas y ejecuta el runner nativo
de Node sobre `tests/*.test.ts`. La suite original `reservation.service.test.ts`
mantiene sus seis grupos de reglas iniciales, preferencias, configuración,
integración de los servicios del plano, simulaciones e invariantes externos.
Las tres suites de regresión adicionales comprueban los cuatro defectos
registrados en el [informe de documentación](documentation-review.md).

La integración compara `table.available` con el resultado de solicitar esa mesa
para 3 ocupaciones controladas × 22 tamaños de grupo × 20 mesas = 1.320 casos.
No renderiza React ni automatiza interacciones de navegador.

La simulación recorre 12 máscaras representativas de mesas libres de terraza,
8 cantidades de mesas interiores libres desde la 11, 22 tamaños de grupo,
22 preferencias —automática, mesas 1–20 y mesa inexistente 21— y dos estados de
la excepción interior: `12 × 8 × 22 × 22 × 2 = 92.928` evaluaciones.
El oráculo usa fórmulas independientes de las búsquedas de producción y contrasta
existencia de solución, capacidad, unicidad y respeto de la mesa seleccionada.
La enumeración es exhaustiva dentro de ese producto de muestras; no incluye las
1.024 máscaras posibles de terraza ni todos los subconjuntos de interior.

Los 17 escenarios JSON fijan resultados exactos y códigos de rechazo. Otras
pruebas comprueban estabilidad al invertir el orden de entrada, límites de aforo,
reservas consecutivas y cambios de horario. La medición de tiempos incluida
no establece un umbral de rendimiento ni representa una prueba de carga.

Las regresiones del reloj sustituyen `Date` temporalmente y restauran su valor
al terminar: no usan esperas reales. Comprueban una lectura implícita por
operación y ninguna con referencia explícita, cruces de antelación, medianoche
y franja, además de confirmaciones posteriores con un instante actualizado.
Un flujo de integración contrasta plano, asignación específica, franjas,
reconciliación y confirmación con la misma configuración y ocupación; los datos
congelados y las fachadas distintas comprueban ausencia de mutaciones o interferencias.

Las regresiones de fechas cubren Atlantic/Canary, Europe/Madrid,
Pacific/Kiritimati, Pacific/Honolulu, America/Havana y UTC, con días próximos a
cambios estacionales, mes y año. Incluyen bisiestos, años 1–99, offsets históricos
con segundos y el rechazo previo de horas inexistentes o ambiguas. Las fechas
civiles y los instantes locales tienen comprobaciones separadas.

## Límite de la fase e integración futura

Esta fase no implementa persistencia, autenticación, llamadas HTTP, transacciones,
bloqueos concurrentes, paneles de administración ni gestión operativa de clientes
o camareros. Los módulos de `backend` son estructura documental para Django.

La integración futura deberá proporcionar ocupaciones reales, validar de nuevo
la entrada y la configuración en el servidor y confirmar de forma atómica la
disponibilidad y la escritura. Los escenarios JSON pueden reutilizarse como base
de pruebas equivalentes; esa portabilidad no significa que Django ya ejecute el
motor ni garantice las reservas actuales.
