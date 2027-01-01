# Operativa del personal — pasos 2.7 y 2.8

El panel está en `/personal`. Usa React, las fuentes Inter/Playfair y los tokens
negro/blanco/naranja existentes. Botones, campos y enlaces de teléfono tienen
objetivos de al menos 48 px; los diálogos nativos conservan recorrido de teclado,
foco, Escape y fondo inerte. La agenda presenta hora civil, contacto, comensales,
números visibles de mesas, zona, estado, observaciones y origen. Las altas del
personal identifican el acceso institucional o administrativo que las introdujo.

## Preparación y acceso

Aplicar migraciones con la configuración del backend habitual:

```bash
cd backend
.venv/bin/python manage.py migrate
```

La fase 3 sustituye el acceso individual del camarero por un dispositivo
institucional. El encargado crea su cuenta por el [procedimiento protegido](accounts-authentication.md#crear-la-cuenta-privada-del-encargado)
y autoriza la tablet introduciendo sus credenciales en `/personal`. El servidor
inicia sesión como usuario técnico con contraseña inutilizable y solo permiso
`operate_reservation`; no conserva las credenciales del encargado ni abre su sesión privada.
Cualquier camarero puede usar después esa tablet sin identificarse.

Cada dispositivo conserva un usuario Django estable y un registro de autorización.
`/encargado` permite consultar y revocar accesos. La revocación y los comandos
operativos comparten el bloqueo del restaurante: una operación admitida antes de
revocar puede completar su commit, pero las posteriores se rechazan. Revocar
inactiva al usuario e invalida sus sesiones. Reautorizar la misma tablet conserva
su usuario y ámbito `user:ID`, invalida sesiones antiguas y registra otro evento.
Salir conserva únicamente la referencia de dispositivo emitida en la sesión por
el servidor; si se borran las cookies no se puede prometer recuperar esa identidad.

| Capacidad | Cliente | Dispositivo institucional | Encargado |
| --- | --- | --- | --- |
| Reserva online anónima | Sí | Sí | Sí |
| Reservas propias y datos de cliente | Sí | No | Consulta autorizada de clientes |
| Agenda actual/futura y operativa | No | Sí | Sí |
| Histórico general | No | No | Sí |
| Corregir ausencia con justificación | No | No | Sí |
| Autorizar/revocar dispositivos | No | No | Sí |

## Sesiones, auditoría y recuperación

La tablet usa `/api/v1/staff/` con `sessionid`/`csrftoken`. El encargado usa
`/api/v1/manager/` con `alfonso_manager_sessionid` y `alfonso_manager_csrftoken`.
El middleware selecciona estas cookies antes de autenticación y CSRF de Django.
La sesión administrativa caduca en 15 minutos. Iniciarla o cerrarla en la misma
tablet no altera los permisos ni las cookies de su acceso institucional.
Las contraseñas del encargado no se guardan en URL, código ni almacenamiento web;
los campos de autorización no solicitan al navegador recordar la clave.

Login exige CSRF también anónimo y credenciales de encargado con
`manage_institutional_access`. Logout rota CSRF y puede cerrar una sesión revocada.
`staff/session` no crea sesiones invitadas de reservas ni devuelve datos de clientes.
Las respuestas conservan `no-store`, cookies seguras y límites descritos en
[autenticación](accounts-authentication.md). `is_staff` no concede operativa.

Los autores de nuevas operaciones son la identidad institucional o el encargado,
sin atribución a camareros individuales. Se conservan los autores históricos.
No se devuelve `customer_user_id`, ni el contacto original, teléfono normalizado
o eventos internos en la agenda. `customer_reference` mantiene la referencia opaca
por reserva de la fase 2 y los autores online siguen ocultos en las respuestas.
No se vinculan cuentas por teléfono, nombre o email.

Las intenciones inciertas conservan cuerpo, clave y usuario técnico en memoria,
incluso al retirar la agenda o cerrar el formulario. Solo comprobar o reautorizar
la misma identidad permite renovar CSRF y ofrecer «Repetir la misma operación».
Otra identidad no recupera el recibo. La revocación no descarta la intención.
Si la sesión/cookies se pierde y no puede recuperarse el dispositivo original,
el encargado debe comprobar PostgreSQL/histórico antes de registrar una reserva
equivalente. Un error de red o permisos no demuestra que el commit haya fallado.

## Agenda y actualización automática

La fecha inicial procede del reloj del servidor y de la zona activa, no del reloj
del dispositivo. Se consultan reservas por su `local_date` original, incluidos
estados terminales, ordenadas por hora y creación. Se usa el índice
`(restaurant, local_date, local_time)` y precarga de recursos/mesas/autores.
No se calcula disponibilidad ni asignación en JavaScript.

La lectura usa el mismo `REPEATABLE READ READ ONLY` de la API pública: versión,
revisión y filas pertenecen a una fotografía coherente. Un sondeo cada **30 s**
se ejecuta solo con pestaña visible y conexión disponible; se recupera al volver
a la pestaña o reconectar. No hay sondeos del panel fuera de su ruta ni varias
lecturas en vuelo para la misma selección, tampoco con StrictMode.

`known_date` y `known_revision` permiten responder `unchanged=true` con
`reservations=[]`, evitando la consulta y transmisión de las filas. El cliente
conserva entonces sus filas anteriores. El servidor comprueba ambos valores:
al pasar medianoche cambia el día aunque no haya escrituras. Cambiar fecha
cancela/descarta lecturas antiguas, y una revisión inferior nunca reemplaza una
agenda reciente. Los fallos dejan un aviso y permiten reintentar; las últimas
filas conocidas no se presentan como una agenda actualizada con éxito.

## Reservas del personal y ciclo de vida

«Reservar mesa» abre un único formulario: nombre, teléfono internacional,
comensales, fecha y hora; origen telefónico por defecto. Puede elegirse «En el
restaurante» y, opcionalmente, una mesa específica y observaciones. La asignación
automática es la opción inicial. Franjas y límites proceden del servidor. Una
consulta de modificación excluye su propio consumo de mesas, sillas y cupo.

Tras seleccionar fecha, hora y grupo, el formulario consulta
`staff/availability/tables/`, con `reservation_id` durante una modificación.
Indica disponibles/no disponibles y deshabilita las mesas incompatibles. Conserva
la preferencia seleccionada si queda ocupada, bloqueando el guardado hasta que
el empleado revise su elección. Cambios relevantes cancelan/descartan respuestas
anteriores; no se mezcla otra versión o inventario. Se actualiza cada 30 segundos
solo con formulario visible/conectado y al recuperar visibilidad/conexión. La
asignación automática puede cambiar entre consulta y confirmación; el motor
vuelve a validar bajo bloqueo al guardar.

Todos los canales llaman al mismo `create_reservation`. La política de personal
solo omite la antelación mínima online, como se aprobó anteriormente. Conserva
fecha no pasada, primer inicio, cuadrícula, cierre, duración, capacidad física,
sillas compartidas, cupo y exclusión de mesas. El servidor deriva al autor de la
sesión; el alta del personal no necesita cuenta del cliente y no admite recibir
titular, autor, estado, reloj ni asignación definitiva.

| Operación | Transición | Efecto |
| --- | --- | --- |
| Llegada | `confirmed → arrived` | Conserva recursos; la visita sigue activa. |
| Finalización | `arrived → completed` | Libera/trunca el bloque operativo al instante efectivo; conserva final confirmado, cupo e histórico. |
| Ausencia manual | `confirmed → no_show` | Permitida desde el inicio; libera recursos, conserva histórico/titular. |
| Cancelación | `confirmed → cancelled` | Desactiva recursos, conserva reserva y eventos. |
| Modificación | Solo `confirmed` | Revalida selección y guarda selección/contacto juntos; conserva identidad, originales, origen, autor y titular. |

El backend impone estas transiciones. No se finaliza una reserva al registrar la
llegada ni por vencimiento automático. La fase 5 registra una ocupación física
al llegar y la libera expresamente al finalizar, sin cambiar el intervalo
original confirmado. Tanto el plano como la agenda conservan por defecto el
final confirmado y permiten indicar una duración estimada desde la llegada.
Las reglas de estimaciones vencidas y confirmación de sobrepasos se describen en
[ocupación física](physical-occupancy.md).

Cancelar o registrar ausencia requiere confirmación táctil. Las filas terminales
siguen visibles en su fecha y se conservan en PostgreSQL. Clientes registrados y
anónimos tienen el mismo ciclo operativo; las ausencias no modifican cuentas,
contadores, restricciones ni puntos.

## Atomicidad, concurrencia y recuperación

La capa de personal comprueba ámbito/fecha bajo el bloqueo común del restaurante
y delega en los servicios existentes. Se mantienen revisión esperada, exclusión
GiST, bloques, cupo, historial y revisión global. `reschedule_reservation` acepta
ahora contacto opcional: `_edit` asigna y guarda contacto en la misma transacción
y genera **un** evento/revisión. No combina dos comandos independientes. Si
falla asignación, evento o idempotencia, se conserva íntegra la reserva original.

Cada escritura exige `expected_revision` (salvo alta) e `Idempotency-Key`.
Revisiones obsoletas, transiciones inválidas y disponibilidad incompatible dan
`409`. Misma clave/usuario/cuerpo devuelve el recibo original tras el commit,
con orden JSON estable, aunque haya cambios posteriores. El recibo incluye los
IDs internos y los números visibles congelados de las mesas. Fotografías previas
sin números los recuperan de identidades SQL inmutables, conservando IDs, orden
y zona originales. No se relee la reserva actual para representar un reintento.

El recibo amplía las condiciones civiles, intervalo, duración y offsets originales,
preferencia, referencia opaca del titular e identidad del empleado autor cuando
corresponde. Para altas y modificaciones,
`captureConfirmationConditions` congela configuración e inventario y
`confirmedReservation` valida las condiciones solicitadas. Se comprueba además
la correspondencia ID/número visible/zona. Se admiten alternativas automáticas
válidas del inventario, sin exigir la asignación de una consulta anterior.
Las transiciones contrastan ID, código, estado, revisión y todos los datos que
deben conservarse con una fotografía serializada inmutable de la reserva origen.
Una respuesta HTTP 201 incoherente no publica éxito ni borra la intención.

Un empleado puede recuperar su recibo idempotente después de medianoche sin
adquirir acceso general al histórico: el comando verifica de nuevo usuario,
ámbito, clave y huella. Eso no autoriza otra operación ni la consulta del día
pasado; los permisos revocados siguen impidiendo el acceso.

El frontend crea una sola clave y serialización por intención. Doble pulsación
comparte promesa. Timeout, conexión perdida, 5xx o recibo incoherente conservan
cuerpo, clave y CSRF y bloquean edición y otra operación. Se ofrece
«Repetir la misma operación», «Comprobar sesión» y cierre de sesión seguro.
Tras volver a identificar al mismo empleado puede renovarse el token CSRF sin
cambiar cuerpo ni clave. Un conflicto de clave requiere al encargado. El diálogo permite cerrarse con
«Cerrar», «Retirar datos privados» o Escape cuando terminó el envío. Ocultarlo
retira formulario y agenda, conserva la intención en memoria y permite comprobar
o cerrar sesión. Una comprobación correcta no desbloquea una clave en conflicto
ni permite iniciar otra operación. Durante el POST en vuelo se impide cerrar el
diálogo. El navegador avisa al intentar recargar/salir con un intento pendiente, también
fuera de `/personal`. Navegar al sitio público muestra un aviso sin datos
privados y el enlace de recuperación; no abre otro formulario de reserva hasta
resolver el intento del personal.
Se respeta Retry-After.
Un rechazo recibido después de incertidumbre no se interpreta como rollback de
un commit anterior. Cerrar/recargar pierde el estado en memoria: el aviso indica
no hacerlo antes de resolver el intento. No hay almacenamiento persistente del
contacto ni recuperación web por código.

## Rutas y responsabilidades

Todas las rutas siguientes se sitúan bajo `/api/v1/staff/`; excepto `session` y
el intento de login y el cierre de sesión propia, requieren permiso operativo.
Todos los POST exigen CSRF.
Los POST de negocio requieren una clave idempotente y responden `201` también
al recuperar una operación. Formatos, límites, ejemplos públicos y errores se
describen en [OpenAPI](reservation-api.openapi.json).

| Ruta | Uso |
| --- | --- |
| `GET session/`, `POST login/`, `POST logout/` | Sesión Django del personal. |
| `GET agenda/` | `date` opcional y pareja `known_date`/`known_revision`. |
| `GET availability/slots/` | Fecha/grupo; `reservation_id` opcional al modificar. |
| `GET availability/tables/` | Contrato de mesas existente con política autorizada y exclusión opcional propia. |
| `POST reservations/` | Selección/contacto/versión y origen `phone`/`staff_manual`. |
| `POST reservations/{id}/edit/` | Selección/contacto/versión y `expected_revision`. |
| `POST reservations/{id}/arrive/` | Llegada. |
| `POST reservations/{id}/complete/` | Finalización de visita. |
| `POST reservations/{id}/no-show/` | Ausencia manual. |
| `POST reservations/{id}/cancel/` | Cancelación. |

| Componente | Responsabilidad |
| --- | --- |
| `accounts/migrations/0002_staff_roles.py`, `set_staff_role` | Roles Django y asignación explícita desde servidor. |
| `core/permissions.py` | Permiso HTTP y resolución autorizada del actor. |
| `staff/{views,serializers}.py` | Sesión/CSRF y frontera HTTP estricta; sin lógica de asignación. |
| `staff/services.py` | Agenda consistente, ámbito de personal y adaptación al motor/comandos centrales. |
| `reservations/public_services.py` | Consultas compartidas; política/exclusión recibidas únicamente de código interno autorizado. |
| `reservations/services.py` | Motor central, bloqueo, escritura, revisiones, eventos e idempotencia. |
| `staff-api.ts` | Transporte existente, decodificación y adaptación de DTO operativos. |
| `staffFlow.ts`, `useStaff.ts` | Sesión en memoria, revisiones, sondeos y recuperación de intenciones. |
| `StaffPanel.tsx`, `StaffReservationForm.tsx` | Presentación táctil y captura de datos, sin reglas físicas duplicadas. |

## Verificación

Desde `frontend`: `npm test`, `npm run lint`, `npx tsc -b`, `npm run build`,
`npm run test:browser`. Playwright cubre escritorio/móvil y añade tablet para el
panel. Las APIs controladas solo existen en pruebas.

Desde `backend`, con Python/dependencias, PostgreSQL, Node y Chromium preparados:

```bash
.venv/bin/python -m unittest discover -s apps/reservations/tests -t . -v
.venv/bin/python manage.py check --database default
.venv/bin/python manage.py makemigrations --check --dry-run
.venv/bin/python manage.py test
.venv/bin/python manage.py test e2e.browser_scenarios --verbosity 2
```

La suite live reutiliza su arranque Vite/Django y una base `test_` creada por
Django. Prueba diez recorridos públicos (ocho anónimos y dos con sesión Django de
cliente existente) y dos de personal (tablet y móvil): contextos independientes de cliente/empleado, alta pública recibida por
sondeo, alta manual, edición con recibo incoherente en tablet y respuesta perdida
en móvil tras commit real, reintento exacto,
llegada, finalización y cancelación. Después verifica reservas, autor/titular,
recursos, eventos, idempotencia y revisión en PostgreSQL. No crea endpoints de
prueba ni utiliza la base de desarrollo. Los resultados están en el
[informe del paso 2.7](backend-step-2.7-report.md).

El recorrido real de personal fija el reloj Django en el 15 de junio de 2030,
a las 14:30 de `Atlantic/Canary`, y obtiene el día de la agenda desde el servidor.
La reserva pública de hoy comienza a las 15:30; la manual empieza a las 15:00
y se modifica a las 16:00. Su solapamiento previsto hace que la asignación
automática utilice mesas distintas, también compatibles con una llegada física
registrada desde las 14:30. El reloj virtual del navegador solo adelanta el
sondeo; no adelanta el servidor.

El escenario anterior reservaba para mañana y pretendía registrar la llegada
ahora, con estimación hasta el final confirmado de mañana. El backend devolvía
`409 OCCUPANCY_CONFLICT` porque ese intervalo atravesaba otra reserva de la mesa.
Se corrigen los datos del escenario y se comprueban explícitamente los recibos
`201` de llegada y finalización, las revisiones 3 y 4 y los estados visibles.
PostgreSQL verifica además el inicio físico, el final estimado original, los dos
eventos de ocupación y la liberación de recursos. Las reglas de llegada se
documentan en [ocupación física](physical-occupancy.md).

El [informe de cierre de fase 2](backend-step-2.8-report.md) reúne la auditoría,
las mediciones reproducibles y las limitaciones de despliegue.
