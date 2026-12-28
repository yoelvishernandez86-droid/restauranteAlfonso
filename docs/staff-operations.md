# Operativa del personal — pasos 2.7 y 2.8

El panel está en `/personal`. Usa React, las fuentes Inter/Playfair y los tokens
negro/blanco/naranja existentes. Botones, campos y enlaces de teléfono tienen
objetivos de al menos 48 px; los diálogos nativos conservan recorrido de teclado,
foco, Escape y fondo inerte. La agenda presenta hora civil, contacto, comensales,
números visibles de mesas, zona, estado, observaciones y origen. Las altas del
personal incluyen el empleado que las introdujo.

## Preparación y acceso

Aplicar migraciones con la configuración del backend habitual:

```bash
cd backend
.venv/bin/python manage.py migrate
```

Las migraciones crean los grupos `Camarero` y `Encargado`, sin usuarios ni
contraseñas predeterminados y sin cambiar `is_staff`. Crear una cuenta desde una
terminal del servidor, con contraseña solicitada de forma interactiva:

```bash
.venv/bin/python manage.py shell
```

```python
from django.contrib.auth import get_user_model
from getpass import getpass
get_user_model().objects.create_user(username="camarero", password=getpass("Contraseña: "))
```

Asignar un rol a esa cuenta existente y activa:

```bash
.venv/bin/python manage.py set_staff_role camarero --role Camarero
# Para otra cuenta existente:
.venv/bin/python manage.py set_staff_role encargado --role Encargado
```

El comando sustituye únicamente la pertenencia a esos dos grupos. Conserva otros
grupos, permisos directos y flags administrativos; un despliegue que haya
concedido permisos adicionales debe revisarlos al reducir responsabilidades.
`changepassword` de Django permite renovar la contraseña. No se habilita registro
público, creación web de empleados, JWT ni otro almacén de credenciales.

| Capacidad | Público / cliente | Camarero | Encargado |
| --- | --- | --- | --- |
| Reserva online con/sin cuenta | Sí, con política online | Sí, con política online | Sí, con política online |
| Agenda de hoy y días futuros | No | Sí | Sí |
| Histórico de días anteriores | No | No | Sí |
| Alta telefónica/manual, llegada, finalización, ausencia, cancelación y modificación | No | Sí, en su ámbito de agenda | Sí |
| Permiso del servicio de configuración existente | No | No | Sí |

Los permisos son `reservations.operate_reservation`,
`reservations.view_reservation_history` y `tables.manage_configuration`.
Los servicios vuelven a resolver al usuario activo y sus permisos. `is_staff`
por sí solo no autoriza la operativa. El panel del encargado y la edición web de
configuración pertenecen a otra entrega; aquí se utiliza su permiso ya existente
y se añade la consulta del histórico por fecha.

## Sesión y protección de datos

`GET /api/v1/staff/session/` prepara CSRF y devuelve exclusivamente la identidad
de personal autorizada, o `authenticated=false` y `user=null`. No inicializa una
identidad invitada de reservas. Login y logout utilizan `authenticate`, `login`
y `logout` de Django. Login exige CSRF también sin autenticar, rota sesión/token
y comprueba el permiso operativo antes de abrir acceso. La respuesta nueva
incluye el token vigente. Todos los errores de credenciales son genéricos.
Logout conserva CSRF, pero no requiere permiso operativo: puede cerrar la sesión
propia después de revocar el rol, incluso si Django ya la considera anónima.

Se mantienen cookies HttpOnly/SameSite, HTTPS/Secure en producción y comprobación
de Origin/CSRF del proyecto. `STAFF_LOGIN_RATE`, por defecto `5/min`, limita por
IP real del par. La limitación DRF es aproximada: varios workers necesitan la
caché compartida y los límites de proxy descritos en
[la guía de API](reservation-api.md). No se confía automáticamente en XFF.

No se consulta la agenda antes del acceso. Las respuestas operativas llevan
`Cache-Control: no-store`; el acceso público a cada listado y comando se deniega
en el backend. No se exponen perfiles, contacto original, teléfono normalizado
ni snapshots/eventos internos. No se devuelve `customer_user_id`. `customer_reference` es una referencia opaca
HMAC-SHA-256 de reserva/titular con separación de propósito y la clave privada
de Django; cambia entre reservas del mismo cliente y vale null para invitados.
Permite comprobar recibos sin identificar la cuenta. `created_by_id` y
`created_by` valen null en reservas online, incluidas las autenticadas.
Para altas telefónicas/manuales se conserva el empleado autor. Ninguna de estas
referencias se admite en escrituras. La relación real permanece en PostgreSQL,
eventos y fotografías internas; también se adaptan fotografías antiguas sin
reescribirlas. Una rotación de SECRET_KEY requiere resolver previamente intentos
pendientes: puede cambiar referencias y sesiones; un recibo divergente no se acepta. El booleano
`customer_registered` indica si hay titular registrado; su FK se conserva en
PostgreSQL. El autor mostrado corresponde a altas del personal. No se asocian
cuentas por coincidencia de nombre/teléfono ni se vincula al empleado como cliente.

La agenda, formularios e intenciones se guardan solo en memoria. Al cerrar sesión
o recibir una denegación de acceso, incluida la de un reintento incierto, se borra la agenda y se desmontan los
formularios privados. Un fallo de transporte durante login permite comprobar de
nuevo la sesión Django; al salir se retiran los datos locales incluso si se
pierde la respuesta. No se escriben contactos, claves ni contraseñas en URL,
localStorage o sessionStorage.

La pérdida de acceso durante incertidumbre conserva exclusivamente la intención
privada en memoria (cuerpo, clave, identidad original y condiciones), sin agenda
ni formularios visibles. Se puede «Comprobar sesión» y cerrar sesión. La lectura
de sesión no crea un invitado ni escribe reservas. Solo volver a autenticar o
verificar al mismo ID de empleado con permiso permite ofrecer el reintento;
se renueva CSRF y se conservan cuerpo/clave/ámbito `user:ID`. Otra cuenta no recibe
agenda ni puede ejecutar ese intento. La recuperación siempre requiere pulsar
«Repetir la misma operación». Si la identidad original no puede recuperar acceso
o hay conflicto de clave, debe intervenir el encargado antes de registrar una
operación equivalente. Una denegación no demuestra que el commit anterior fallara.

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
llegada ni por vencimiento automático. La finalización anticipada mantiene la
política ya implementada: desactiva el bloque si todavía no comenzó; después
trunca su final operativo sin cambiar el intervalo original confirmado. No se
implementa seguimiento físico de mesas.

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

El [informe de cierre de fase 2](backend-step-2.8-report.md) reúne la auditoría,
las mediciones reproducibles y las limitaciones de despliegue.
