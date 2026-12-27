# Motor Python de reservas — paso 2.3

El dominio Python calcula asignaciones y disponibilidad de forma determinista.
Recibe configuración, compromisos existentes, un instante de referencia y la
política efectiva de la operación. No lee el reloj, variables de entorno,
usuarios, modelos, PostgreSQL ni peticiones HTTP. Consultar no crea una reserva.

La referencia de comportamiento es el motor TypeScript del paso 1, conservado
sin cambios, y la referencia de diseño es la
[arquitectura aprobada](backend-architecture.md). La
[guía TypeScript](reservation-engine.md) documenta el flujo que sigue utilizando
React; esta guía describe el dominio utilizado por los
[servicios persistentes del paso 2.4](reservation-persistence.md).

## Organización y responsabilidades

| Archivo | Responsabilidad |
| --- | --- |
| `backend/apps/reservations/domain/configuration.py` | Inventario, políticas, prioridades, configuración inmutable y validación de coherencia. |
| `backend/apps/reservations/domain/types.py` | Preferencia, resultado, asignación, ocupación absoluta, política efectiva y disponibilidad. |
| `backend/apps/reservations/domain/assignment.py` | Búsqueda física de mesas de una zona, capacidades, cabeceras, prioridades y desempates. |
| `backend/apps/reservations/domain/dates.py` | Formatos civiles estrictos, datos IANA reproducibles, conversión unívoca a instantes y cálculo temporal entero. |
| `backend/apps/reservations/domain/availability.py` | Horarios, antelación, intervalos, cupos, pico de sillas y consultas de disponibilidad. |
| `backend/apps/reservations/tests/` | Reglas de negocio, garantías temporales, nuevas políticas y comparación con TypeScript. |

Los tipos son dataclasses congeladas; las colecciones se capturan como tuplas o
mapas inmutables. Una llamada no reordena ni modifica la configuración, las
reservas o los identificadores recibidos. Los resultados conservan el orden
decidido por el motor, que forma parte del contrato.

## Entradas y resultados

`RestaurantConfiguration` reúne `reservation`, `tables` y `assignment`. La
política temporal incorpora `first_reservation_time` separado de `opening_time`;
las reglas físicas conservan todos los órdenes y arrays del motor TypeScript.
La validación detecta incoherencias entre horarios, capacidades, sillas,
inventario y referencias de prioridades antes de utilizar una configuración.
`DEFAULT_RESTAURANT_CONFIGURATION` activa 13:00/60 minutos;
`LEGACY_RESTAURANT_CONFIGURATION` conserva 12:00/cero minutos para la paridad.
`create_restaurant_configuration(...)` combina cambios sobre una base explícita
y valida el resultado. `validate_restaurant_configuration(...)` devuelve
diagnósticos y `assert_valid_configuration(...)` los convierte en `ValueError`.

El esquema también comprueba que las parejas tengan exactamente dos IDs sin
duplicados, los números visibles sean positivos y únicos, las banderas sean booleanos y
los orígenes de las preferencias de ocho personas pertenezcan a la terraza.
Estas comprobaciones hacen efectivo el esquema tipado aprobado; no cambian
prioridades ni permiten recursos adicionales. Los diagnósticos históricos de
configuración conservan sus nombres cuando les corresponde la misma condición.
Una numeración visible duplicada devuelve el diagnóstico `uniqueTableNumbers`,
independientemente de que los IDs físicos sigan siendo distintos.

`TablePreference()` solicita asignación automática.
`TablePreference(kind="specific", table_id=1)` obliga a incluir esa mesa y su
zona, permitiendo añadir otras mesas si el grupo lo necesita.

`TableAssignment` contiene `zone`, `table_ids`, `guest_count`, `required_tables`,
`head_seats_used`, `is_exceptional` y `assignment_mode`. El resultado detallado
es excluyente: asignación y motivo `None`, o asignación `None` y un código de
rechazo. Las consultas de inventario y de franjas mantienen sus estados de
disponibilidad para que el adaptador pueda representarlos.

| Operación pública | Contrato |
| --- | --- |
| `assignment.get_table_assignment_result(...)` | Cálculo físico con configuración, IDs libres, comensales, preferencia y sillas ocupadas. |
| `availability.get_assignment_result(...)` | Validación completa, asignación o motivo de rechazo. |
| `availability.get_table_assignment(...)` | Misma evaluación, devolviendo solo asignación o `None`. |
| `availability.get_available_tables(...)` | Inventario con posibilidad de integrar una asignación específica válida para el grupo. |
| `availability.get_time_slots(...)` / `get_available_time_slots(...)` | Cuadrícula de inicios y estado `available` o `unavailable`. |
| `availability.get_reservation_availability(...)` | Inventario, asignación automática, asignación solicitada y motivo, calculados con un mismo contexto. |
| `availability.get_table_capacity(...)` | Capacidad física teórica de un número de mesas, acotado al tamaño de la zona más numerosa. |

Las consultas temporales reciben `configuration`, `reservations` y `reference`
como argumentos obligatorios por nombre; `policy` vale `ONLINE_POLICY` si no se
proporciona otra política efectiva. Un conjunto vacío de ocupaciones se expresa
explícitamente como `reservations=()`.

Ejemplo reproducible, ejecutado desde `backend`:

```python
from datetime import datetime, timezone

from apps.reservations.domain.availability import get_assignment_result
from apps.reservations.domain.configuration import DEFAULT_RESTAURANT_CONFIGURATION
from apps.reservations.domain.types import TablePreference

result = get_assignment_result(
    "2026-12-27", "13:00", 3, TablePreference(),
    configuration=DEFAULT_RESTAURANT_CONFIGURATION,
    reservations=(),
    reference=datetime(2026, 12, 26, 10, tzinfo=timezone.utc),
)
assert result.reason is None
assert result.assignment.table_ids == (9,)
assert result.assignment.head_seats_used == 1
```

`ExistingReservation(start_at, end_at, guest_count, table_ids)` representa un
compromiso activo que el servidor proporciona al motor. Ambos extremos son
`datetime` conscientes de zona, el fin es posterior al inicio y se compara el
tiempo absoluto. Cada reserva conserva sus comensales, mesas e intervalo propio.
No se recalcula su fin con la duración actual ni se vuelve a asignar según las
prioridades nuevas. Tampoco se exige que una reserva ya confirmada cumpla la
primera hora, cuadrícula o antelación de la configuración consultada.

El adaptador persistente selecciona los compromisos que consumen recursos y
excluye una única vez la reserva que se modifica. Suministra todas las fechas
que puedan afectar al intervalo consultado y a su franja de llegadas, incluidas
reservas iniciadas el día anterior. El motor no filtra por igualdad textual de
fecha ni decide estados de persistencia: esa selección corresponde al adaptador.

Desde el paso 2.4, las consultas aceptan además `arrivals`, una secuencia explícita
de `ExistingArrival(start_at)`. Las sillas y mesas se calculan exclusivamente
desde `reservations`; el cupo se calcula exclusivamente desde `arrivals` cuando
se proporciona, incluso si es una tupla vacía. Omitirlo (`None`) mantiene el
contrato del paso 2.3: cada compromiso cuenta también como una llegada. Así se
conserva la paridad y se permite que una reserva completada siga contando como
llegada aunque su bloque ya no interseque la consulta. El adaptador persistente
selecciona bloques activos y reservas `confirmed/arrived/completed` de forma
independiente y excluye ambos consumos propios al modificar.

`domain/compatibility.py` comprueba condiciones ya confirmadas antes de activar
una versión. Reutiliza la validación física del motor para la asignación guardada,
sin buscar otra combinación ni exigir otra prioridad. Comprueba el horario con
el final original, sin utilizar la duración nueva ni volver a aplicar antelación.

`reference` es un `datetime` consciente de zona proporcionado explícitamente.
Cada consulta compuesta reutiliza ese mismo instante. Los servicios persistentes
lo capturan de nuevo al validar una escritura; una consulta anterior no
garantiza disponibilidad ni autoriza una confirmación posterior.

`ReservationPolicy` es una dependencia interna del servidor. `ONLINE_POLICY`
aplica la antelación configurada; `AUTHORIZED_STAFF_POLICY` omite únicamente ese
margen. El servicio de aplicación resuelve los permisos antes de elegir
la política: ningún campo de una petición del cliente debe deserializarse como
esa política. El dominio no autentica actores ni considera que declararse
personal sea una autorización.

## Reglas físicas conservadas

- Una asignación utiliza mesas libres durante todo el intervalo y una sola
  zona. La preferencia específica nunca se sustituye por otra mesa.
- Las sillas se comparten entre ambas zonas. Agrupar mesas no incrementa su
  stock. Las plazas normales reales son
  `min(normal_chair_count, seats_per_table)` por mesa.
- Inicialmente una mesa admite tres personas, con una cabecera; una agrupación
  admite hasta `2 × número de mesas + 2`, con dos cabeceras para todo el grupo.
  Las mesas 9 y 10 conservan tres sillas habituales; su tercera plaza cuenta como
  cabecera cuando `seats_per_table=2`.
- Automático intenta terraza, interior convencional e interior excepcional en
  ese orden. Interior convencional amplía el grupo de mesas cuando las plazas
  normales reales no bastan. La excepción exige cabeceras reales y la bandera
  de configuración, y recorre los tamaños desde una mesa.
- Una alternativa en terraza impide recurrir a la excepción interior incluso
  cuando se pide expresamente una mesa interior.
- Terraza conserva prioridades para grupos pequeños y de tres personas,
  parejas, secuencias por origen, variantes de origen 2, alternativas 4/6/8 y
  preferencias para ocho personas. En el mínimo teórico se conservan todos los
  criterios y el desempate numérico. Al ampliar ese mínimo se ordena solo por
  `candidateRank` y comparación de IDs, como en la rama original.
- Interior sigue `interior_table_order`, lo invierte en los orígenes
  configurados, prioriza continuidad, posición del origen y comparación
  numérica. La continuidad es una preferencia; las coordenadas del plano no
  restringen agrupaciones.

## Tiempo, solapamientos, sillas y cupos

Las fechas civiles admiten años `0001–9999` en formato ASCII exacto
`YYYY-MM-DD`; se valida el calendario gregoriano. Las horas exigen `HH:mm`,
sin espacios, segundos ni normalización silenciosa. No se ha añadido un
horizonte máximo de reserva.

La cuadrícula de inicios permanece anclada en la apertura. Se descartan los
inicios anteriores a la primera reserva permitida y posteriores al último inicio
configurado. La primera hora es un umbral: si no coincide con la cuadrícula, se
ofrece la primera franja posterior.

El límite definitivo depende de la fecha. Se convierte la hora de cierre de ese
día a su único instante y cada candidato debe cumplir
`fin absoluto = inicio absoluto + duración` y `fin absoluto ≤ cierre absoluto`.
El último inicio efectivo es la última franja que respeta esas condiciones.
No se resta la duración a una hora civil para decidir el límite: un día de
cambio de horario puede tener más o menos tiempo transcurrido entre apertura y
cierre. La duración nunca se acorta ni alarga para hacer encajar una reserva.

`get_configured_latest_start(configuration)` calcula únicamente el límite de
cuadrícula establecido por la configuración, sin descontar duración.
`get_ordinary_latest_start(configuration)` aplica además la duración civil y
calcula la última franja de un día sin transición; se utiliza para validar el
horario recurrente. Los helpers de disponibilidad
`get_effective_latest_start(configuration, date)` e
`is_valid_reservation_time_value(value, configuration, date)` requieren la fecha.
`get_reservation_interval(date, time, configuration)` devuelve el par de
microsegundos absolutos o `None` cuando la selección no cabe en ese día.

La validación estructural es independiente de la fecha consultada. Conserva los
diagnósticos `durationOutsideOpeningHours` si la duración excede la ventana civil
de apertura a cierre, y `firstReservationTime` si desde el umbral inicial no cabe
ninguna franja completa de la cuadrícula en un día ordinario. La igualdad en el
límite es válida. Una configuración que solo permitiría reservar gracias a la
hora adicional de otoño se rechaza al construirla y al utilizarla; esa modalidad
excepcional no está aprobada.

Una configuración recurrente válida puede quedarse sin franjas en una fecha
concreta por el salto de primavera o por un cierre ambiguo o inexistente. Esto
se representa como disponibilidad vacía, sin invalidar el horario recurrente.
El límite ordinario nunca recorta el cálculo fechado: en otoño pueden aparecer
inicios posteriores a ese límite cuando sean únicos y terminen antes del cierre
absoluto. Así se conservan ambas garantías de forma independiente.

Si el cierre de una fecha es ambiguo o inexistente, el día completo queda fuera
de reserva: se devuelve `INVALID_TIME` para una solicitud y ninguna franja en la
consulta del día. No se escoge una ocurrencia mediante `fold` ni se desplaza el
cierre. El personal conserva esta restricción; su excepción sigue afectando
únicamente a la antelación mínima.

La zona IANA inicial es `Atlantic/Canary`, independiente de la zona local del
equipo. Las horas inexistentes y ambiguas se rechazan, sin elegir silenciosamente
una ocurrencia. El cargador lee directamente `tzdata.zoneinfo` mediante
`importlib.resources`; el pin `tzdata==2026.6` de requisitos determina la misma
fuente en Linux y Windows. Las pruebas no dependen de la versión IANA instalada
por el sistema operativo. Se conservan offsets históricos con segundos y los
años bajos sin reinterpretarlos como 1900–1999.

La duración y la antelación se comparan como tiempo absoluto. El cálculo usa
enteros y evita timestamps de coma flotante o límites de `time_t` que varían
entre plataformas. Una fecha civil y un instante son conceptos distintos:
el día que se muestra no se convierte a otra fecha al formatear una zona.
`get_zoned_datetime_timestamp(...)` permite comprobar los milisegundos Unix de
la referencia TypeScript, incluidos extremos cuyo UTC equivalente caería en el
año 0 o 10000. Internamente los intervalos conservan microsegundos enteros.
También `get_local_date_key(...)` y `get_local_minute_of_day(...)` pueden
observar años locales 0 o 10000 al convertir referencias conscientes próximas
a los extremos. Se conserva esa observación para comparar el día y la hora sin
recortar el contrato ni lanzar por un desbordamiento de `datetime`; las fechas
de entrada de nuevas reservas siguen limitadas a `0001–9999`.

Se rechazan los días pasados y el minuto local actual completo, también con
antelación cero. La política del personal conserva esta frontera y las demás
restricciones físicas y temporales.

Los intervalos son semiabiertos `[inicio, fin)`. Una reserva puede comenzar
exactamente cuando termina otra, liberándose mesas y sillas en ese instante.
Las mesas se bloquean por cualquier intersección absoluta con el candidato.
Las sillas se calculan recortando las ocupaciones a su ventana y barriendo los
eventos de entrada y salida. Se compensan todos los eventos simultáneos antes
de medir el pico, evitando sumar reservas que nunca coinciden entre sí.

El cupo por franja cuenta inicios en `[inicio de franja, fin de franja)`, incluso
inicios existentes fuera de cuadrícula. Cada reserva cuenta una vez aunque
ocupe varias mesas. Este cupo no limita el total de reservas simultáneas.

La precedencia de rechazo de la solicitud completa se conserva:
`INVALID_GUEST_COUNT → INVALID_DATE → INVALID_TIME → SLOT_FULL →
INSUFFICIENT_CHAIRS → motor físico`. El motor físico conserva sus ramas y
motivos: `REQUESTED_TABLE_UNAVAILABLE`, `NO_AVAILABLE_TABLES`,
`INDOOR_EXCEPTION_NOT_ALLOWED` y `NO_VALID_COMBINATION`. Datos internos o
configuraciones incoherentes generan `ValueError`; no se presentan como una
indisponibilidad ordinaria del restaurante.

## Diferencias deliberadas respecto a TypeScript

| Aspecto | Referencia TypeScript | Dominio Python aprobado |
| --- | --- | --- |
| Apertura / primera reserva | 12:00 / derivada de apertura | 12:00 / parámetro independiente a las 13:00. |
| Antelación online | 0 minutos | 60 minutos. |
| Operación autorizada del personal | Sin política de actor | Puede omitir solo antelación mínima; conserva todas las demás restricciones. |
| Intervalos existentes | El final se reconstruye usando la duración consultada | Cada compromiso trae sus extremos absolutos y conserva sus condiciones. |
| Cierre al cambiar de horario | Límite civil `cierre − duración` | Límite calculado para cada fecha con duración y cierre absolutos; día no reservable si el cierre no tiene un instante único. |
| Numeración visible | No valida duplicados de `number` | Numeración positiva y única, con diagnóstico `uniqueTableNumbers`. |
| Dependencias | Puede capturar reloj y utilizar mocks si se omiten | Referencia temporal, ocupaciones y configuración explícitas; no hay reloj ni mocks implícitos. |
| Inmutabilidad | Arrays `readonly` y fachada por referencia | Datos capturados en estructuras inmutables en tiempo de ejecución. |
| Zona horaria | Base IANA del runtime `Intl` | Paquete `tzdata` fijado y cargado directamente para reproducibilidad. |
| Interfaz | Borrador, contacto y confirmación de demostración | Solo cálculo de dominio; no genera códigos `ALF-SIM`, envíos, contactos o persistencia. |

Las primeras cuatro diferencias responden a decisiones expresas de la
arquitectura. El cierre absoluto y la unicidad visible corrigen las omisiones
detectadas en la auditoría del paso 2.3: hacen efectivas las restricciones de
duración/cierre e identidad del inventario sin introducir prioridades nuevas.
Las restantes delimitan el motor puro y refuerzan su contrato sin cambiar las
reglas de asignación. La configuración de paridad conserva 12:00 y
cero minutos para demostrar primero la equivalencia del comportamiento anterior.
Las pruebas nuevas activan después los valores aprobados. No se ha modificado el
motor TypeScript, la configuración que utiliza React ni sus pruebas.

Hay una diferencia de datos IANA identificada expresamente para una zona
alternativa: Node.js 22.22.2 utiliza ICU 78.2 con tz **2025c**, mientras que
`tzdata==2026.6`, fijado desde el paso 2.2, contiene IANA **2026f**. Esta versión
incorpora que Cuba no retrasa sus relojes el 1 de noviembre de 2026. En
`America/Havana`, `2026-11-01 00:30` y `01:30` son instantes únicos con offset
−04:00 en esa fuente; la primera hora resultaba ambigua según la previsión
anterior de Node. La [publicación IANA 2026f](https://www.iana.org/time-zones/releases/2026f)
documenta ese cambio. No es una nueva regla de reservas ni se ha cambiado el pin
para ocultar la discrepancia: se mantiene la fuente reproducible del backend y
se prueba por separado esta diferencia. Los casos de pliegue a medianoche de
Havana se comprueban en 2025, donde ambas fuentes coinciden, y los de 2026
verifican los instantes actualizados. La configuración actual `Atlantic/Canary`
conserva equivalencia exacta con TypeScript.

Cualquier actualización futura de `tzdata` o Node debe revisar esta comparación
y volver a ejecutar la suite temporal; una misma cadena de zona IANA no implica
por sí sola una misma versión de sus datos.

## Pruebas y ejecución

Desde `backend`, con los requisitos fijados instalados y Node.js 22.22.2:

```bash
python -m unittest discover -s apps/reservations/tests -t . -v
```

La suite pura no necesita configurar Django ni arrancar PostgreSQL. Reutiliza
el archivo original `frontend/tests/assignmentScenarios.json`, sin copiar una
versión divergente. El puente nuevo de pruebas ejecuta los módulos TypeScript
originales con el runtime nativo de Node para comparar asignaciones, orden,
cabeceras, excepcionalidad y códigos. Los resultados Python se comparan con los
de TypeScript, no con snapshots generados por el propio portado.

Las pruebas incluyen configuraciones alternativas, grupos y preferencias,
inventarios heterogéneos, disponibilidad de mesas y franjas, sillas compartidas,
llegadas fuera de cuadrícula, intervalos consecutivos, duraciones individuales,
primer inicio, políticas online y de personal, cambios estacionales, offsets
históricos, extremos del calendario e inmutabilidad.

Desde `frontend` se mantienen `npm test`, `npm run lint` y `npm run build`.
Desde `backend`, `python manage.py test` ejecuta también las pruebas existentes
de infraestructura y cuentas contra PostgreSQL real. El
[workflow de CI](../.github/workflows/ci.yml) conserva ambos recorridos y añade
el dominio aislado en Linux y Windows con Node y la fuente IANA fijada.

El [informe del paso 2.3](backend-step-2.3-report.md) registra las cantidades,
comandos efectivamente ejecutados y limitaciones. Que el workflow esté preparado
no acredita un run remoto ni demuestra todavía concurrencia de escrituras:
las transacciones, exclusiones SQL y confirmación persistida pertenecen al paso
2.4 y posteriores.
