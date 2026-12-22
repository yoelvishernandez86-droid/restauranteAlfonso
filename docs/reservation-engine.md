# Motor de asignación de reservas

## Arquitectura

- `reservationConfig.ts`: capacidades, zonas, posiciones, parejas y prioridades provisionales.
- `tableAssignmentEngine.ts`: funciones puras de asignación y validación.
- `reservation.service.ts`: disponibilidad temporal, reservas simuladas y adaptación al formulario.
- `reservation.type.ts`: contratos TypeScript serializables.
- `reservation.service.test.ts`: reglas, invariantes e integración.
- `assignmentScenarios.json`: casos de comportamiento reutilizables con Django.

## Capacidad física

Una mesa individual admite tres comensales. Dos o más mesas tienen una capacidad de
`tableCount * 2 + 2`. Las agrupaciones disponen de dos cabeceras como máximo.

El interior utiliza convencionalmente dos comensales por mesa. Las cabeceras interiores
solo se permiten como último recurso y mediante `allowIndoorHeadSeatsAsLastResort`.

## Prioridades

1. Restricciones obligatorias.
2. Mesa específica incluida en la asignación.
3. Terraza para asignación automática.
4. Distribuciones convencionales antes que excepcionales.
5. Secuencias preferentes configuradas.
6. Alternativas 4, 6 y 8 para agrupaciones originadas en las mesas 1 o 2.
7. Parejas habituales y reducción de movimiento.
8. Desempate numérico determinista.

Las agrupaciones de las mesas 9 y 10, así como las preferencias de alternativas
provisionales, pueden modificarse desde `TABLE_ASSIGNMENT_CONFIG`.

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
