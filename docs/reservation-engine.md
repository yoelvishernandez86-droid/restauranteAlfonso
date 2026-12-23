# Motor de asignación de reservas

## Arquitectura

- `reservationConfig.ts`: configuración inicial y contrato completo del restaurante
  (horarios, límites, sillas, mesas y reglas de asignación).
- `tableAssignmentEngine.ts`: funciones puras de asignación y validación.
- `reservation.service.ts`: disponibilidad temporal, reservas simuladas y adaptación al formulario.
- `reservation.type.ts`: contratos TypeScript serializables.
- `reservation.service.test.ts`: reglas, invariantes e integración.
- `assignmentScenarios.json`: casos de comportamiento reutilizables con Django.

## Capacidad física

La capacidad por mesa, los asientos por mesa y las cabeceras disponibles proceden
de `RestaurantConfiguration.assignment`. Con los valores iniciales, una mesa
individual admite tres comensales y dos o más mesas tienen una capacidad de
`tableCount * 2 + 2`.

El interior utiliza convencionalmente el valor configurado de asientos por mesa.
Las cabeceras interiores solo se permiten como último recurso y mediante
`reservation.allowIndoorHeadSeatsAsLastResort`.

## Prioridades

1. Restricciones obligatorias.
2. Mesa específica incluida en la asignación.
3. Terraza para asignación automática.
4. Distribuciones convencionales antes que excepcionales.
5. Secuencias preferentes configuradas.
6. Alternativas 4, 6 y 8 para agrupaciones originadas en las mesas 1 o 2.
7. Parejas habituales y reducción de movimiento.
8. Desempate numérico determinista.

Las capacidades de mesa, límites de cabeceras, prioridades y distribuciones de
mesas se inyectan dentro de `RestaurantConfiguration.assignment`. Los recursos
físicos se inyectan mediante `RestaurantConfiguration.tables`.

## Motivos de rechazo

- `INVALID_GUEST_COUNT`
- `INVALID_TIME`
- `SLOT_FULL`
- `INSUFFICIENT_CHAIRS`
- `NO_AVAILABLE_TABLES`
- `REQUESTED_TABLE_UNAVAILABLE`
- `NO_VALID_COMBINATION`
- `INDOOR_EXCEPTION_NOT_ALLOWED`

## Pruebas

Ejecutar:

```bash
npm run lint
npm test
npm run build
```

Los escenarios JSON se cargan directamente desde las pruebas de Node y pueden
convertirse en casos equivalentes de Django REST Framework.

## Flujo de una solicitud

```mermaid
flowchart TD
    A[Entrada de reserva] --> B[Validar comensales, fecha y hora]
    B --> C[Construir contexto de disponibilidad]
    C --> D[Comprobar franja y sillas]
    D --> E[Buscar asignacion de terraza]
    E -->|Sin resultado| F[Buscar interior convencional]
    F -->|Sin resultado| G[Evaluar excepcion interior]
    G --> H[Validar candidato]
    H --> I[Resultado estructurado]
```

## Contratos JSON

Solicitud resumida:

```json
{
  "guestCount": 8,
  "preference": { "kind": "specific", "tableId": 1 },
  "freeTableIds": [1, 2, 3, 5, 6, 7, 8, 9, 10],
  "occupiedChairs": 0
}
```

Respuesta exitosa:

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

## Precedencia de motivos

1. `INVALID_GUEST_COUNT`
2. `INVALID_DATE`
3. `INVALID_TIME`
4. `SLOT_FULL`
5. `INSUFFICIENT_CHAIRS`
6. `REQUESTED_TABLE_UNAVAILABLE` para una selección incompatible
7. `NO_AVAILABLE_TABLES` para asignación automática sin mesas libres
8. `INDOOR_EXCEPTION_NOT_ALLOWED`
9. `NO_VALID_COMBINATION`

## Validación estricta

Las fechas se aceptan exclusivamente en formato `YYYY-MM-DD` y deben representar
una fecha real. Las horas se aceptan exclusivamente en formato `HH:mm`, dentro
del horario configurado y de un intervalo válido de `reservation.slotMinutes`
(30 minutos en la configuración inicial).

Las entradas inválidas producen `INVALID_DATE`, `INVALID_TIME` o
`INVALID_GUEST_COUNT`; no se normalizan automáticamente. Una configuración
inválida se rechaza al crearla, y los datos internos de reservas que no cumplen
el contrato también pueden producir un error explícito en lugar de tratarse como
una reserva válida.
La antelación mínima se configura en `reservation.minimumAdvanceMinutes`; su
valor inicial es `0`, que conserva el comportamiento anterior.

## Zona horaria y cambios estacionales

Las fechas y horas locales se interpretan con la zona IANA de
`RestaurantConfiguration`, nunca con la zona horaria del navegador o del proceso.
Una hora local que no existe durante el salto de primavera, o que aparece dos
veces durante el cambio de otoño, no se considera reservable y se informa como
`INVALID_TIME`; el motor no desplaza la hora ni elige una de las dos ocurrencias
de forma implícita. La antelación mínima, la duración de la reserva y los
solapamientos se calculan entre instantes absolutos, de modo que siguen siendo
deterministas aunque el intervalo cruce un cambio horario.

## Cobertura verificable

La suite permanente incluye:

- 92.928 simulaciones de asignación sobre mascaras de terraza, interior,
  comensales, preferencias y excepciones.
- 1.320 comprobaciones de integración entre el plano y el servicio.
- 17 escenarios JSON independientes.
- Cero incumplimientos en la simulación exhaustiva final.

## Limitaciones de esta fase

No se implementan primera reserva a las 13:00 por una regla fija, backend,
persistencia real, autenticación ni paneles de gestión. La primera hora y la
antelación mínima se derivan de la configuración recibida.

Django REST Framework deberá validar nuevamente la entrada y controlar la
concurrencia de reservas mediante transacciones y bloqueos de base de datos.

## Configuración inyectable

`createRestaurantConfiguration()` crea una configuración aislada a partir de los
valores iniciales del restaurante. Las pruebas pueden sobrescribir `reservation`,
`tables` o `assignment` sin modificar la configuración global. Los servicios
resuelven disponibilidad, reconciliación y confirmación usando el mismo objeto de
configuración; `createReservationService(configuration)` mantiene esa configuración
ligada a todas sus operaciones.

`createReservationService(configuration)` crea una fachada funcional con la
misma API pública del servicio actual, ligada a una configuración aislada.

La última hora efectiva se calcula como el mínimo entre la última hora configurada
y `closingTime - durationMinutes`, ajustado hacia abajo a una franja válida.
