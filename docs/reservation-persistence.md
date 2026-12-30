# Persistencia de reservas — paso 2.4

La referencia es la [arquitectura aprobada](backend-architecture.md). Los
servicios internos utilizan el [motor Python](reservation-engine-python.md)
como autoridad. No se añaden rutas de reservas ni integración con React.
La evidencia de ejecución se registra en el [informe](backend-step-2.4-report.md).

## Modelos y responsabilidades

| Aplicación | Modelo | Responsabilidad |
| --- | --- | --- |
| `tables` | `Restaurant` | Fila estable de Alfonso, configuración activa y revisión de disponibilidad; punto común de bloqueo. |
| `tables` | `RestaurantConfigurationVersion` | Política tipada, esquema de reglas, JSON validado de asignación, versión por restaurante y autor/instante/motivo de activación. |
| `tables` | `RestaurantTable` | Identidad física y número visible estables; no se renumeran ni se reciclan. |
| `tables` | `ConfigurationTable` | Inventario ordenado de una versión: zona, coordenadas y sillas habituales. |
| `reservations` | `Reservation` | Titular, autor, origen, contacto original/vigente, estado, revisión y condiciones confirmadas. |
| `reservations` | `ResourceBlock` | Único compromiso operativo de una reserva: intervalo, sillas y bandera de bloqueo. |
| `reservations` | `TableAllocation` | Mesas ordenadas del bloque; copia deliberada del intervalo y bandera para la exclusión GiST. |
| `reservations` | `ReservationEvent` | Evento inmutable por revisión, actor, motivo, operación UUID y fotografías anterior/posterior. |
| `reservations` | `IdempotencyRecord` | Ámbito, clave, huella de solicitud y resultado original de la operación confirmada. |

Las FKs históricas utilizan `PROTECT`, incluidas referencias opcionales a usuarios.
Hasta aprobar retención y anonimización, no se elimina una identidad referenciada.
No se desarrolla gestión de cuentas ni se modifica el modelo de usuario existente.
Los datos originales de contacto no dependen de cambios posteriores de perfil.

Cada reserva guarda versión de configuración y motor, inicio/fin absolutos,
duración aplicada, fecha/hora civiles, zona IANA, preferencia, zona asignada,
cabeceras, excepcionalidad y modo. Las mesas se reconstruyen por `position`;
los eventos conservan los resultados anteriores al reprogramar. Un grupo de
varias mesas sigue siendo una reserva con un bloque y un único consumo de sillas.

## Inicialización

Desde `backend`, con el entorno y PostgreSQL preparados según la
[guía de instalación](backend-setup.md):

```bash
python manage.py migrate --noinput
python manage.py initialize_restaurant
```

La inicialización es explícita, transaccional e idempotente. La unicidad del slug
`alfonso` permite crear la fila estable antes de admitir tráfico. Bajo su bloqueo
se crea y activa una versión solo si todavía no hay configuración activa. Repetir
el comando no cambia versiones posteriores, reservas ni revisiones.

Se utiliza `DEFAULT_RESTAURANT_CONFIGURATION`: 20 mesas, 42 sillas compartidas,
apertura 12:00, primera reserva 13:00, cierre 22:00, último inicio 20:30, duración
90 minutos, franjas de 30, dos llegadas, máximo 22 y antelación online de 60 minutos.
Se conservan las prioridades aprobadas. No se importan ocupaciones mock ni se
crean cuentas, grupos o reservas de demostración.

Las migraciones iniciales crean el esquema; no importan constantes del dominio
para insertar datos. El comando usa la configuración aprobada del código de la
entrega y conserva después esa fotografía persistida. No debe emplearse para
sobrescribir configuraciones ya activadas.

## Protocolo común de escritura

`core.persistence.restaurant_transaction(restaurant_id)` ejecuta
`transaction.atomic()` y evalúa `Restaurant.objects.select_for_update().get(...)`
dentro de ella. El aislamiento de conexión es PostgreSQL `READ COMMITTED`.
Todos los comandos, incluida la activación y la inicialización, usan esa fila.

La operación resuelve actor, permiso, origen e idempotencia después del bloqueo;
lee la configuración activa y las revisiones vigentes; captura una única
`timezone.now()` del servidor después de esperar y la comparte con la validación
y las marcas temporales. Selecciona compromisos y llegadas de la base primaria,
ejecuta el motor y escribe reserva, bloque, mesas, evento, revisiones y resultado
idempotente dentro de la misma transacción. La respuesta se devuelve al salir
del bloque atómico. Si un llamador introduce una transacción exterior, debe
esperar también su commit antes de comunicar una confirmación o ejecutar efectos.

No hay llamadas externas ni reintentos automáticos dentro del bloqueo. Un error
SQL se propaga después del rollback. Un reintento debe usar una transacción nueva
y la misma clave; no se continúa utilizando una transacción rota. Una consulta
anterior de disponibilidad o una asignación del navegador no autoriza la escritura.
Los contratos de comandos no aceptan asignaciones decididas por el cliente.

`ServiceModel` y `ServiceQuerySet` bloquean `save`, `delete`, actualizaciones y
operaciones masivas del ORM fuera de un contexto de escritura. Los modelos no
se registran en admin. Scripts, tareas y futuros adaptadores deben llamar a los
servicios. La exclusión SQL no sustituye este protocolo para sillas y cupos;
una escritura SQL administrativa que lo eluda no ofrece esas garantías globales.

## Intervalos absolutos y rango representable del ORM

El intervalo de una selección se obtiene de `get_reservation_interval`: sus
extremos son microsegundos enteros desde el epoch Unix. El dominio conserva ese
contrato, incluso cuando un instante UTC cae fuera del rango de `datetime`.
Que una fecha civil sea válida en su zona no garantiza que sus dos extremos
puedan almacenarse y recuperarse con el ORM y el driver de PostgreSQL.

Antes de consultar disponibilidad para el intervalo candidato, `_assign` convierte
ambos extremos mediante `_representable_utc_interval`. La conversión suma los
microsegundos enteros a `1970-01-01T00:00:00+00:00`; no utiliza timestamps de coma
flotante ni aritmética de duración civil. Ambos extremos deben pertenecer al
rango UTC inclusivo `0001-01-01T00:00:00+00:00` a
`9999-12-31T23:59:59.999999+00:00`.

Si cualquiera queda fuera, el comando devuelve
`ServiceError("RESERVATION_INTERVAL_OUT_OF_RANGE")` antes de consultar nuevos
recursos o escribir. No ajusta la fecha ni recorta el intervalo. El rechazo no
modifica reservas, bloques, asignaciones, eventos, idempotencia ni revisiones.
Una clave de una operación rechazada no queda consumida.

El mismo par de `datetime` UTC convertidos se utiliza al consultar recursos,
aplicar la asignación y persistir reserva, bloque y mesas. `_apply_assignment`
no vuelve a calcular el final a partir de la duración. Las altas, reprogramaciones
y reactivaciones comparten esta lógica; la duración guardada sigue siendo la
aplicada por la configuración y las operaciones fallidas conservan íntegramente
sus condiciones anteriores.

Por ejemplo, `9999-12-31 13:00` en `Pacific/Honolulu`, con 90 minutos de duración,
empieza en un UTC representable pero termina en el año 10000: el dominio mantiene
su intervalo válido y la persistencia lo rechaza con ese error controlado.
A las 12:00 del mismo día, con una configuración que permita ese inicio, ambos
extremos UTC son representables y la reserva se puede persistir y recuperar.
Es una frontera técnica del almacenamiento, no un horizonte máximo de reservas.
El motor puro, sus reglas temporales y sus validaciones DST permanecen intactos.

## Configuración versionada

`apps.tables.selectors.configuration_to_domain(version)` reconstruye una
`RestaurantConfiguration` inmutable y validada. Se soporta el esquema 1;
`assignment_rules` exige exactamente los campos conocidos, listas enteras,
secuencias, parejas y mapa de claves canónicas. No acepta booleanos como enteros,
referencias inexistentes, duplicados ni propiedades arbitrarias.

| Servicio de `apps.tables.services` | Resultado |
| --- | --- |
| `create_configuration_version` | Valida y guarda una candidata completa, con número secuencial bajo el bloqueo. |
| `validate_configuration_version` | Convierte al dominio y devuelve conflictos de compatibilidad; no activa. |
| `activate_configuration_version` | Exige motivo y `expected_active_version_id`, repite la auditoría y activa atómicamente. |
| `initialize_restaurant` | Prepara Alfonso y su primera versión, sin sustituir una activa. |

Crear, previsualizar y activar requiere `tables.manage_configuration`. No se
crean roles ni se conceden permisos automáticamente. Una versión activada no
puede editarse ni eliminarse; tampoco su inventario. Los triggers lo hacen
efectivo incluso para actualizaciones masivas y SQL directo. Para recuperar
reglas de una versión antigua se crea una candidata nueva a partir de ella;
no se vuelve a activar una versión histórica alterando sus datos de activación.
Solicitar de nuevo la versión que ya está activa devuelve esa versión sin escribir.

La compatibilidad comprueba reservas confirmadas o llegadas cuyo final todavía
es posterior al reloj, y bloques que conservan compromisos vigentes/futuros:

- Disponibilidad e identidad de mesas y zona asignada, capacidades normales,
  cabeceras, excepcionalidad, límites físicos y máximo de grupo.
- Inicio civil original convertido a su mismo instante único con la zona
  candidata; apertura, primer inicio, último inicio configurado y cuadrícula;
  final original dentro del cierre único de ese día.
- Pico conjunto de sillas de los intervalos efectivos, recortados al presente,
  compensando entradas/salidas simultáneas.
- Llegadas contables de franjas actuales o futuras, agrupadas con el tamaño y
  ancla candidatos aunque procedan de versiones distintas o de recursos liberados.

La validación de una asignación existente reutiliza el validador físico del
motor; no ejecuta una nueva búsqueda ni exige la nueva prioridad. No aplica otra
vez antelación ni recalcula finales con la duración candidata. Una reserva de
20:30–22:00 sigue siendo compatible con una nueva duración predeterminada de 120
minutos si el resto de sus condiciones continúa siendo válido, aunque una nueva
solicitud a las 20:30 ya no quepa.

Un rechazo `CONFIGURATION_INCOMPATIBLE` incluye conflictos internos por regla y,
cuando corresponde, reserva, fecha/franja o instante del pico. No modifica la
versión activa, su revisión ni las reservas. `CONFIGURATION_CHANGED` señala una
expectativa obsoleta. No hay programación de activaciones futuras ni resolución
automática de conflictos.

## Contratos de reservas e identidad

`apps.reservations.services` recibe `ReservationSelection(date, time, guest_count,
preference)` y, cuando procede, `ReservationContact(name, phone, notes)`. Devuelve
`ReservationResult(reservation_id, snapshot)`. La fotografía es interna y contiene
contacto e historial de condiciones; no es una representación pública de disponibilidad.

El `ActorContext` de `core.actors` es una dependencia interna del servidor.
`user` debe venir de autenticación; `session_id`, un UUID persistente de la sesión
de invitado, debe ser emitido y recuperado por el servidor. Un futuro serializer
no debe construir ese contexto a partir de campos del cliente. El servicio vuelve
a consultar que el usuario siga activo y comprueba los permisos Django.

| Origen | Titular `customer_user` | Autor `created_by` | Política |
| --- | --- | --- | --- |
| `online` anónimo | `null` | `null` | Antelación online. |
| `online` autenticado | Usuario autenticado | Usuario autenticado | Antelación online, también para empleados. |
| `phone` | `null` por defecto | Empleado autorizado | Omite solo antelación. |
| `staff_manual` | Cliente vinculado explícitamente o `null` | Empleado autorizado | Omite solo antelación. |

Las altas de personal y todos los comandos de gestión requieren
`reservations.operate_reservation`. `is_staff` por sí solo no concede esa
capacidad. El flujo online no puede elegir otro titular. El contrato interno
de personal admite un cliente explícito; la futura interfaz deberá verificar
esa asociación. No se busca ni vincula por nombre o teléfono.

El contacto original se conserva exactamente. El vigente solo cambia mediante
un comando explícito con evento. Se exigen nombre/teléfono no vacíos y límites
técnicos de almacenamiento de 160/80 caracteres, respectivamente. Desde el paso
2.5, la normalización separada del teléfono comparte `core.validators.normalize_phone`
con la API: retira espacios ECMAScript y `().-`, conservando el original. No
presupone país ni acredita identidad. La [guía de API](reservation-api.md)
define los límites comerciales, unidades UTF-16 y diferencias técnicas respecto
al formulario. Este cambio se aplica a nuevas escrituras explícitas; no altera
las fotografías ni contactos históricos. Los comandos internos conservan sus
validaciones técnicas para las operaciones autorizadas del personal.

Ejemplo desde `python manage.py shell` tras la inicialización:

```python
from uuid import uuid4
from django.utils import timezone
from apps.tables.models import Restaurant
from apps.tables.selectors import configuration_to_domain
from apps.reservations.domain.dates import add_calendar_days, get_local_date_key
from apps.reservations.services import (
    ReservationContact, ReservationSelection, create_reservation,
)
from core.actors import ActorContext

restaurant = Restaurant.objects.get(slug="alfonso")
version = restaurant.active_configuration
configuration = configuration_to_domain(version)
tomorrow = add_calendar_days(
    get_local_date_key(timezone.now(), configuration.reservation.time_zone), 1,
)
context = ActorContext(session_id=uuid4())  # Guardar y reutilizar en la sesión real.
key = uuid4().hex                         # Reutilizar al reintentar esta operación.
selection = ReservationSelection(tomorrow, "13:00", 2)
contact = ReservationContact("Cliente de ejemplo", "+34 600 000 000")
result = create_reservation(
    restaurant.pk, selection, contact, context=context, idempotency_key=key,
    expected_configuration_id=version.pk,
)
```

La versión esperada es opcional en reservas; si se proporciona, una versión
activa distinta produce `CONFIGURATION_CHANGED`. El servicio siempre utiliza
la versión que lee bajo el bloqueo, incluso cuando no se envía esa expectativa.

## Modificaciones, estados y recursos

| Comando | Comportamiento |
| --- | --- |
| `create_reservation` | Confirma automáticamente tras validación y persistencia completas. |
| `reschedule_reservation` | Solo desde `confirmed`; excluye su bloque y llegada anteriores y aplica la configuración activa a la nueva selección. |
| `update_reservation_contact` | Cambia contacto/observaciones con revisión e historial; conserva versión, intervalo, duración y asignación, sin volver a aplicar antelación. |
| `arrive_reservation` | `confirmed → arrived`; conserva el compromiso y su único consumo. |
| `complete_reservation` | `arrived → completed`; trunca el final operativo al instante efectivo si corresponde, conservando el final confirmado. |
| `cancel_reservation` | `confirmed → cancelled`; desactiva bloque y asignaciones, conservando condiciones. |
| `mark_no_show` | `confirmed → no_show` manual desde el inicio; desactiva recursos y conserva historial. |
| `reactivate_reservation` | Desde cancelación/ausencia, con selección y motivo explícitos; vuelve a validar y asignar, con condiciones actuales y evento de corrección. |

Desde el paso 2.7, `reschedule_reservation` admite `contact` opcional para guardar
selección y contacto como un único comando, revisión y evento. Su ausencia
conserva el contrato y huella anteriores. El panel delega en este servicio; no
ejecuta primero un cambio de selección y después un cambio de contacto.

Los comandos de gestión requieren `expected_revision`; una revisión obsoleta
produce `RESERVATION_CHANGED`. Una modificación incompatible no deja cambios
parciales. Los estados no son un campo de edición arbitraria. Repetir una
operación con su misma clave recupera el resultado sin duplicar eventos.
Las correcciones de una llegada o finalización erróneas y los permisos de
autoservicio no se implementan anticipadamente.

Si una finalización manual se registra antes del inicio programado, se desactiva
el compromiso sin crear un intervalo vacío. Después del inicio se conserva el
intervalo operativo `[inicio, min(final confirmado, instante efectivo))`. Su bandera
puede seguir activa para conservar ese compromiso pasado, pero no intersecta
consultas posteriores al final efectivo. No existe todavía observación física
de mesas ni se deduce la salida real por el mero vencimiento programado.

Las llegadas se leen desde las reservas `confirmed`, `arrived` y `completed`,
una sola vez por reserva e independientemente del bloque. `cancelled` y `no_show`
no cuentan. Un bloque liberado no devuelve el cupo de una reserva completada.
No hay margen automático de llegada, sanción ni contador personal de ausencias.

El dominio acepta `arrivals=tuple(ExistingArrival(...))` de forma independiente
de sus recursos `ExistingReservation`. Omitir `arrivals` conserva la semántica
del paso 2.3. El selector consulta bloques por solapamiento absoluto, sin limitar
su fecha textual, y llegadas mediante una ventana absoluta amplia seguida del
filtrado civil del dominio. No depende del tzdata instalado en PostgreSQL.

## Idempotencia y auditoría

Cada comando de reservas exige clave de hasta 128 caracteres no vacía.
La unicidad es `(restaurant, scope, key)`; el ámbito se deriva de usuario activo
o sesión anónima del servidor, nunca del teléfono ni del código de confirmación.
El tipo de comando, selección, contacto, expectativas y motivo forman parte del
contenido comparable. Se guarda su SHA-256 sobre JSON canónico, no otra copia
editable del borrador.

Misma clave, ámbito y contenido devuelven la fotografía original almacenada,
aunque haya posteriores cambios de reserva o configuración. Cambiar contenido
produce `IDEMPOTENCY_KEY_REUSED`. Fallos de validación o escritura no dejan
registros de éxito ni consumen una clave. No hay caducidad ni purga automática;
su política depende de la futura retención aprobada.

Cada cambio confirmado incrementa la revisión de reserva, añade un evento único
por revisión e incrementa la revisión del restaurante en la misma transacción.
Los eventos y registros idempotentes son de solo adición también en PostgreSQL.
Las fotografías de eventos e idempotencia contienen datos personales y quedan
reservadas a servicios internos autorizados.

## Restricciones e índices

Las migraciones declaran FKs protegidas, códigos públicos únicos, versiones únicas
por restaurante, identidades positivas y únicas, revisiones/comensales/sillas
positivos, intervalos positivos y unicidades de mesa y posición por bloque.
Hay índices de restaurante/inicio/estado, cliente/inicio, evento/reserva/instante
y recurso/restaurante/intervalo.

La exclusión `allocation_active_table_no_overlap` combina igualdad de mesa y
solapamiento de `tstzrange(starts_at, ends_at, '[)')`, con GiST y condición
`blocks_availability = true`. Dos intervalos consecutivos comparten una mesa
válidamente. Dos asignaciones activas solapadas se rechazan incluso si se
escriben fuera del motor.

Los triggers de integridad diferidos comprueban al commit que cada reserva tenga
su bloque y al menos una mesa, que posiciones e intervalos estén sincronizados,
que la configuración esté activada y pertenezca al restaurante, que mesas y
versión coincidan y que exista un evento para la revisión vigente. También
protegen contacto/identidad originales y las transiciones estructurales. Las
comprobaciones diferidas permiten sustituir asignaciones dentro de una única
transacción sin aceptar estados parciales al finalizarla.

No se presenta esa exclusión como protección de sillas o llegadas: ambas sumas
temporales se garantizan mediante el bloqueo común y la revalidación del motor.
No hay protección frente a un administrador que deshabilite triggers o eluda el
protocolo global. El rol SQL de ejecución debe estar separado del de migraciones
y limitado según el despliegue; esa infraestructura no se crea en este paso.

## Verificación y límites

Desde `backend`, con PostgreSQL real:

```bash
python manage.py check --database default
python manage.py makemigrations --check --dry-run
python manage.py migrate --check
python manage.py test apps.reservations.tests_persistence --verbosity 2
python manage.py test --verbosity 2
```

La suite pura continúa independiente de Django y PostgreSQL:

```bash
python -m unittest discover -s apps/reservations/tests -t . -v
```

Las pruebas nuevas viven en `tests_persistence` para mantener esa independencia.
Usan `TransactionTestCase`; las carreras abren conexiones distintas, sincronizan
el comienzo, acotan las esperas SQL y comprueban el estado confirmado. Una prueba
consulta `pg_stat_activity` para demostrar una espera de bloqueo real y cruza
la antelación online antes de permitir que el servicio tome el reloj.

El paso 2.4 no implementó API; el paso 2.5 incorpora la
[API pública](reservation-api.md). El paso 2.7 incorpora el
[panel y API de personal](staff-operations.md), con sesión y roles Django.
Siguen fuera de alcance el panel de configuración del encargado, registro,
puntos, ocupación física, contador personal, autoservicio, notificaciones y
retención/anonimización.
La activación audita el conjunto de compromisos relevantes bajo un bloqueo global;
es una estrategia inicial de consistencia, no una prueba de carga. El alcance
de rendimiento se ha medido en el [paso 2.8](backend-step-2.8-report.md) con
1.000 visitas históricas y 24 reservas del día. El selector de compatibilidad
acota llegadas a un margen absoluto de tres días antes de la referencia y al
futuro; después aplica la misma comprobación civil exacta en la zona candidata.
Así evita recorrer el histórico terminado sin cambiar las reglas de activación.
Se mantienen los índices existentes, sin cachés añadidas.

## Configuración del encargado (fase 4)

Los servicios versionados de este documento también sirven la API privada y los
formularios de `/encargado`. La versión preparada conserva su configuración
activa de origen en `base_configuration`, y se comprueba dentro del mismo
bloqueo al preparar y activar. Las identidades de encargado y el permiso
`tables.manage_configuration` son obligatorios también en los servicios.
Consulta [la guía de fase 4](manager-configuration.md) para contratos, histórico,
confirmación, compatibilidad y pruebas. No cambia el motor de reservas.
