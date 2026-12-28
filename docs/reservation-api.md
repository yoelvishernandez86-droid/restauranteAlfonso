# API pública de reservas — paso 2.5

La API Django REST Framework usa únicamente la configuración y los compromisos
persistidos en PostgreSQL. El motor Python decide disponibilidad y asignación;
`create_reservation` es el único comando de confirmación. El paso 2.6 añade la
[integración React](frontend-backend-integration.md), conservando el flujo visual
y consumiendo esta autoridad sin cálculo local de disponibilidad.

El contrato completo está en [OpenAPI 3.0.3](reservation-api.openapi.json).
Desde el paso 2.7 ese documento incluye también los endpoints privados de
[operativa del personal](staff-operations.md); no añade listados públicos.
La versión 1.3.0 del paso 2.8 sustituye el ID de cuenta del cliente por
`customer_reference`, opaca y limitada a cada reserva. El autor de altas online
no se expone al personal, aunque se conserva en PostgreSQL. No cambia la
confirmación pública ni requiere migraciones.
Las reglas de negocio siguen la [arquitectura aprobada](backend-architecture.md),
el [motor Python](reservation-engine-python.md) y el
[protocolo de persistencia](reservation-persistence.md).

## Rutas y datos públicos

| Ruta | Entrada | Resultado |
| --- | --- | --- |
| `GET /api/v1/restaurant/configuration/` | Sin parámetros. | Configuración activa, inventario público, versión, revisión, instante y token CSRF. Inicializa automáticamente la sesión de invitado. |
| `GET /api/v1/availability/slots/` | `date`, `guest_count`. | Franjas con `time` y `status: available/unavailable`. |
| `GET /api/v1/availability/tables/` | `date`, `time`, `guest_count`, `preference`, opcional `table_id`. | Plano, asignaciones automática/solicitada y `assignment_reason`. |
| `POST /api/v1/reservations/` | JSON de selección/contacto/versión y cabecera `Idempotency-Key`. | `201` con confirmación persistida original. |
| `GET /api/health/` | Sin parámetros. | Salud técnica existente: `200` o `503`. Mantiene su contrato anterior. |

Los cuatro endpoints de negocio declaran `AllowAny` explícitamente. La política
global de DRF continúa siendo `IsAuthenticated` con autenticación de sesión.
No hay un listado, consulta individual, modificación ni cancelación pública de
reservas. `GET /api/v1/reservations/` devuelve `405`; las rutas individuales no
existen. Un UUID o código de confirmación no concede acceso a una reserva.

Las respuestas de negocio llevan `Cache-Control: no-store`. En las consultas,
`configuration_id`, `availability_revision` y `calculated_at` describen una misma
fotografía. El token CSRF de configuración se genera fuera de esa fotografía.
No se publican contacto, identidades, autores, historial, reglas de prioridad de
asignación ni motivos internos de activación de configuración.

La configuración incluye zona IANA, apertura/cierre, primera reserva, último
inicio configurado, duración, intervalo de franjas, antelación mínima online,
límites de grupo, sillas compartidas, cupo de llegadas e inventario ordenado.
`latest_start_time` es el límite configurado: la última franja efectiva puede ser
anterior por duración, cierre o transiciones horarias; usar el endpoint de franjas.

## Sesión automática, CSRF e identidad

1. El visitante consulta configuración. Django crea una sesión de servidor sin
   exigir cuenta y conserva un UUID aleatorio interno en
   `request.session["reservation_guest_id"]`. El navegador conserva `sessionid`
   y `csrftoken`; el cuerpo devuelve un `csrf_token` enmascarado.
2. Todas las peticiones del mismo intento usan esas cookies. Antes de iniciar
   peticiones paralelas, esperar al primer bootstrap de configuración para
   compartir la misma sesión.
3. El POST incluye `X-CSRFToken: <csrf_token>` además de las cookies y una clave
   `Idempotency-Key`. Se comprueba CSRF, origen y, en HTTPS cuando procede,
   referente, tanto para invitados como para usuarios autenticados.
4. Si hay una sesión Django autenticada, únicamente esa identidad se pasa al
   servicio; este vuelve a comprobar al usuario activo. Sus datos de contacto
   pueden corregirse en el JSON sin cambiar titularidad ni perfil.

El UUID de invitado no se devuelve ni se admite como campo, parámetro o cabecera
de identidad. El POST invitado sin bootstrap válido devuelve `403 SESSION_REQUIRED`;
un POST sin CSRF devuelve `403 CSRF_FAILED`, aunque no exista usuario autenticado.
El adaptador no depende de la comprobación CSRF parcial de `SessionAuthentication`:
la exige antes de autenticar incluso al invitado. No se publican motivos internos
de fallo de CSRF.
Desde el paso 2.6, crear una nueva identidad de sesión invitada también rota el
secreto CSRF. Si otra pestaña sustituye una sesión perdida, el token capturado
por un intento antiguo falla antes de escribir en otro ámbito de idempotencia.
Consultar de nuevo la configuración de la misma sesión conserva su secreto;
el token enmascarado de la respuesta puede variar. No cambia la forma del JSON.
Una sesión con identidad autenticada que ya no resuelve a su usuario tampoco
se convierte silenciosamente en invitado: devuelve `403 SESSION_REQUIRED`.
El mecanismo conserva las comprobaciones documentadas por
[Django sobre CSRF](https://docs.djangoproject.com/en/5.2/ref/csrf/).

El origen es siempre `online`, también para empleados con permisos. Ninguna
identidad, `created_by`, `origin`, `bypass_advance`, `status`, `reference`, reglas,
capacidades ni asignación definitiva enviada por el navegador es aceptada.
La preferencia específica es una petición al motor para incluir una mesa; el
servidor decide la asignación completa y puede rechazarla.

Producción conserva HTTPS obligatorio, HSTS y cookies `Secure`. La sesión es
`HttpOnly`; sesión y CSRF usan `SameSite=Lax`. La integración prevista es bajo el
mismo origen. No se habilitan CORS ni cabeceras proxy de confianza automáticamente.
Al iniciar sesión Django rota CSRF: obtener un token vigente antes del siguiente
POST. El acceso del personal del paso 2.7 devuelve su token nuevo; no habilita
registro ni acceso web de clientes como producto.

## Entradas estrictas y contacto

La API de negocio solo acepta JSON UTF-8 en el POST, hasta **16 384 bytes**.
Rechaza JSON mal formado, claves repetidas en cualquier nivel, `NaN`/`Infinity`,
propiedades desconocidas, tipos incompatibles y query strings de POST.
No convierte números o booleanos en texto, ni cadenas/decimales/booleanos en
enteros JSON. Los parámetros de consulta no pueden repetirse, ni con el mismo
valor; un entero de consulta usa decimal canónico positivo, sin signos, espacios,
ceros iniciales, decimales ni exponentes.

`date` es una fecha civil real `YYYY-MM-DD` de los años 0001–9999 y `time` es
`HH:mm`, interpretadas en la zona activa del restaurante. El servidor aplica
cuadrícula, duración, cierre y antelación. El límite temporal no impone un
horizonte comercial nuevo. Se rechazan con
`400 RESERVATION_INTERVAL_OUT_OF_RANGE` los intervalos cuyos extremos UTC no
sean recuperables por `datetime`/psycopg; las franjas afectadas se marcan
`unavailable` con ese motivo, sin recortar ni ajustar el intervalo.

La preferencia del POST es uno de estos dos objetos exactos:

```json
{"kind": "automatic"}
```

```json
{"kind": "specific", "table_id": 2}
```

En la consulta de mesas se expresan como `preference=automatic` sin `table_id`, o
`preference=specific&table_id=2`. Se mantiene el orden de las mesas asignadas.
Una mesa con `available: true` puede integrar una asignación para todo el grupo;
no significa únicamente que esa mesa esté libre.

La validación de contacto reproduce la referencia del formulario con diferencias
técnicas explícitas:

| Campo | Validación y almacenamiento |
| --- | --- |
| `name` | 2–80 **unidades UTF-16** después de recortar el conjunto de espacios ECMAScript. Original sin modificar, hasta el límite previo de almacenamiento de 160 caracteres Unicode. También se conserva el rechazo técnico previo de nombres formados exclusivamente por espacios/control según Python. |
| `phone` | Original sin modificar, hasta el límite previo de 80 caracteres Unicode. La versión normalizada retira espacios ECMAScript y `().-`, y debe cumplir `^\+[1-9][0-9]{6,14}$`. No se impone el `maxLength=24` visual del HTML. |
| `notes` | Opcional, `""` si se omite. Hasta 500 unidades UTF-16, sin recortar ni normalizar. |

Una letra fuera del plano básico, como un emoji, cuenta dos unidades UTF-16.
Una secuencia descompuesta se mantiene descompuesta: no se aplica NFC ni NFKC.
Se rechazan NUL y surrogates aislados, no representables por PostgreSQL UTF-8.
Se aceptan letras y marcas Unicode; los dígitos del teléfono son solo ASCII.

El conjunto ECMAScript se declara explícitamente en `core.validators`:
U+0009–U+000D, U+0020, U+00A0, U+1680, U+2000–U+200A, U+2028, U+2029,
U+202F, U+205F, U+3000 y U+FEFF. Python `isspace`, `split` y `strip` tienen otro
conjunto: por ejemplo, NEL U+0085 no se elimina del teléfono y BOM U+FEFF sí.
Un nombre con NEL y letras conserva NEL; uno compuesto solo por NEL se rechaza
por la validación técnica previa. El límite del original puede rechazar un nombre
con más de 160 caracteres de relleno aunque su recorte sea corto.

El serializer valida mediante `public_contact_errors` y las escrituras del servicio
usan la misma función `normalize_phone` que esa validación. El teléfono original
se conserva por separado; normalizarlo no acredita identidad, país ni titularidad.
El cambio de normalización se aplica a nuevas escrituras explícitas; no migra ni
reescribe contactos históricos. Los límites de longitud de OpenAPI cuentan
caracteres Unicode; las restricciones adicionales UTF-16 se documentan mediante
descripciones y extensiones `x-...`.

## Consistencia, confirmación e idempotencia

Cada consulta compuesta abre una transacción PostgreSQL propia y ejecuta
`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY` **antes de leer**
restaurante, versión, revisión, inventario, recursos o llegadas. Se captura una
sola referencia temporal del servidor y se comparte con todas las llamadas al
motor. No hay `SELECT FOR UPDATE`, bloqueos de escritura ni retenciones.
El aislamiento se establece según
[SET TRANSACTION de PostgreSQL 17](https://www.postgresql.org/docs/17/sql-set-transaction.html).

Para franjas se obtiene la cuadrícula del dominio, se comprueba la conversión de
ambos extremos UTC y se consulta una ventana absoluta que cubre los candidatos
representables. Para mesas se usa el intervalo absoluto de la selección. Los
selectores incluyen compromisos de otras fechas civiles cuando se solapan.
Los bloques físicos y las llegadas `confirmed/arrived/completed` se leen por
separado; completar y liberar un bloque no devuelve su cupo de llegadas.

El POST utiliza exclusivamente el servicio `create_reservation` del paso 2.4:
bloqueo común, lectura vigente, reloj tras la espera, revalidación y commit de
reserva, recursos, asignaciones, evento, revisiones y resultado idempotente.
Las vistas se excluyen de `ATOMIC_REQUESTS`; además, los casos de uso públicos
rechazan transacciones exteriores. No pueden devolver éxito antes del commit.
Una activación entre consulta y confirmación produce `409 CONFIGURATION_CHANGED`.

`expected_configuration_id` es obligatorio en la API, aunque sea opcional en el
contrato interno del servicio. No se admite una revisión de disponibilidad como
permiso para saltar la revalidación.

La confirmación incluye obligatoriamente `local_date`, `local_time`, `time_zone`,
`start_utc_offset_seconds` y `end_utc_offset_seconds`, además del intervalo UTC,
duración y asignación. Fecha/hora coinciden con la solicitud; zona, duración e
inventario proceden de las condiciones originales. Los offsets son enteros
entre −86399 y 86399 segundos y se congelan por extremo: pueden diferir durante
DST. La duración es absoluta, no una resta de horas civiles. Recibos persistidos
anteriores sin offsets se adaptan desde su zona original con tzdata fijado,
sin consultar condiciones actuales. `table_ids` son IDs del motor: el número
visible se resuelve en el inventario original y puede ser diferente. El contrato
sigue rechazando propiedades desconocidas y las pruebas validan respuestas
reales contra OpenAPI.

`Idempotency-Key` es una única cabecera ASCII de 1–128 caracteres: el primero
alfanumérico y el resto alfanuméricos, punto, guion, guion bajo o dos puntos.
Se recomienda un UUID aleatorio por intención de reserva. No enviar teléfonos,
nombres ni otros datos personales como clave.

- Misma clave, contenido y ámbito de sesión invitada o usuario: `201` con el
  **resultado original**, sin duplicar la reserva.
- Misma clave y ámbito con contenido distinto: `409 IDEMPOTENCY_KEY_REUSED`.
- Sesiones invitadas distintas no comparten claves. Dos sesiones autenticadas
  del mismo usuario sí comparten su ámbito.
- La selección, contacto original, notas y versión esperada forman parte del
  contenido. Omitir `notes` equivale a enviarlo como `""`.
- Una operación rechazada o revertida no consume la clave. Tras un conflicto
  confirmado, revisar la selección y usar una nueva clave para la nueva intención.
- Un timeout o fallo de red puede ocurrir después del commit: repetir el mismo
  cuerpo y clave permite recuperar el resultado sin duplicar.
- El resultado se representa mediante una lista de campos autorizados de la
  fotografía original. No se reconsulta la reserva, su asignación ni la
  configuración después del comando para construir la confirmación.

No hay caducidad automática de idempotencia ni sesiones de reserva temporales.
La sesión Django expira según su política estándar; perderla impide recuperar el
ámbito invitado de un reintento. Debe conservarse durante el intento. Retención y
recuperación de acceso a reservas serán decisiones de etapas futuras.

## Errores estables

Todas las excepciones de las vistas públicas tienen esta forma, sin valores de
contacto, SQL, stack traces ni detalles del servidor:

```json
{
  "error": {
    "code": "INVALID_INPUT",
    "message": "Revisa los campos de la solicitud.",
    "fields": {
      "name": [{"code": "invalid", "message": "Escribe un nombre de entre 2 y 80 unidades UTF-16 tras recortar espacios (original hasta 160 caracteres)."}]
    }
  }
}
```

`fields` es un mapa vacío si no hay errores de campo; admite objetos anidados
para la preferencia. Cada error de campo contiene `code` y `message`.
Los consumidores deben decidir por los códigos, sin comparar mensajes.

| HTTP | Códigos y significado |
| --- | --- |
| `200` | Consulta correcta, incluida una selección válida sin recursos o cupo. |
| `201` | Confirmación tras commit o repetición idempotente de la confirmación original. |
| `400` | `INVALID_INPUT`, `INVALID_DATE`, `INVALID_TIME`, `INVALID_GUEST_COUNT`, `INVALID_PREFERENCE`, `INVALID_CONTACT`, `INVALID_SELECTION`, `INVALID_IDEMPOTENCY_KEY`, `RESERVATION_INTERVAL_OUT_OF_RANGE`. Los campos mal tipados o ausentes pueden producir `INVALID_INPUT` con detalle por campo. |
| `403` | `CSRF_FAILED`, `SESSION_REQUIRED`, `PERMISSION_DENIED`. |
| `409` | `CONFIGURATION_CHANGED`, `IDEMPOTENCY_KEY_REUSED` y los motivos de disponibilidad del motor. |
| `429` | `RATE_LIMITED`, con `Retry-After` en segundos. |
| `500` | `INTERNAL_ERROR`: fallo inesperado, incluida una violación de integridad; no se camufla como conflicto de disponibilidad. |
| `503` | `RESTAURANT_NOT_INITIALIZED`, `INFRASTRUCTURE_UNAVAILABLE`: sin configuración alternativa ni reservas simuladas. |

Se conservan `SLOT_FULL`, `INSUFFICIENT_CHAIRS`,
`REQUESTED_TABLE_UNAVAILABLE`, `NO_AVAILABLE_TABLES`,
`INDOOR_EXCEPTION_NOT_ALLOWED` y `NO_VALID_COMBINATION`. En consultas de mesas
aparecen como `assignment_reason` de un `200`; en el alta son conflictos `409`.
Una fecha pasada bien formada devuelve disponibilidad vacía/no disponible, con
`INVALID_TIME` si corresponde; una fecha inexistente o una hora fuera de
cuadrícula/cierre produce `400`. El POST conserva la precedencia del servicio.

Los métodos no admitidos devuelven `405 METHOD_NOT_ALLOWED`, una negociación
imposible `406 NOT_ACCEPTABLE`, y un formato de cuerpo no soportado
`415 UNSUPPORTED_MEDIA_TYPE`. Las rutas inexistentes conservan el `404` de Django;
no constituyen un endpoint público de consulta. La salud técnica conserva su
JSON anterior. Los fallos del proxy/servidor y de middleware fuera de las vistas
pueden tener su propia respuesta: el cliente debe comprobar HTTP y Content-Type
antes de interpretar JSON.

## Ejemplos e integración futura con React

Bootstrap, con el futuro frontend y la API bajo el mismo origen:

```ts
const response = await fetch('/api/v1/restaurant/configuration/', {
  credentials: 'same-origin',
});
const configuration = await response.json();
// Comprobar response.ok y conservar configuration.csrf_token.
```

Fragmento de un `200` de configuración; la respuesta real incluye los demás
campos del contrato y el inventario completo:

```json
{
  "configuration_id": 1,
  "availability_revision": 2,
  "calculated_at": "2030-06-15T09:00:00+00:00",
  "time_zone": "Atlantic/Canary",
  "opening_time": "12:00",
  "closing_time": "22:00",
  "first_reservation_time": "13:00",
  "latest_start_time": "20:30",
  "duration_minutes": 90,
  "slot_minutes": 30,
  "minimum_advance_minutes": 60,
  "min_guests": 1,
  "max_guests": 22,
  "csrf_token": "token-enmascarado-generado-por-Django"
}
```

Consulta de franjas:

```http
GET /api/v1/availability/slots/?date=2030-06-15&guest_count=2
```

Ejemplo de `200`, con la lista de franjas abreviada:

```json
{
  "configuration_id": 1,
  "availability_revision": 2,
  "calculated_at": "2030-06-15T09:00:00+00:00",
  "date": "2030-06-15",
  "guest_count": 2,
  "slots": [{"time": "13:00", "status": "available"}]
}
```

Consulta de una mesa específica:

```http
GET /api/v1/availability/tables/?date=2030-06-15&time=13:00&guest_count=2&preference=specific&table_id=1
```

Fragmento de un `200` sin asignación específica disponible; la respuesta real
incluye metadatos y todas las mesas:

```json
{
  "assignment_reason": "REQUESTED_TABLE_UNAVAILABLE",
  "requested_assignment": null,
  "automatic_assignment": {
    "zone": "terraza",
    "table_ids": [2],
    "guest_count": 2,
    "required_tables": 1,
    "head_seats_used": 0,
    "is_exceptional": false,
    "assignment_mode": "automatic"
  }
}
```

Confirmación:

```http
POST /api/v1/reservations/
Content-Type: application/json
Idempotency-Key: 165d3f27-80bd-4a43-92dc-4351dc1bbc1c
X-CSRFToken: <configuration.csrf_token>
Cookie: sessionid=<sesion>; csrftoken=<cookie-csrf>

{
  "date": "2030-06-15",
  "time": "13:00",
  "guest_count": 2,
  "preference": {"kind": "automatic"},
  "name": " Ana García ",
  "phone": "+34 (600) 123-456",
  "notes": "",
  "expected_configuration_id": 1
}
```

Respuesta `201`, únicamente después del commit:

```json
{
  "id": "276832d8-25aa-4796-81ed-1418695c5350",
  "confirmation_code": "ALF-EE5D33D60929425B9CC89293456A50BC",
  "status": "confirmed",
  "guest_count": 2,
  "starts_at": "2030-06-15T12:00:00+00:00",
  "ends_at": "2030-06-15T13:30:00+00:00",
  "duration_minutes": 90,
  "table_ids": [1],
  "zone": "terraza",
  "configuration_id": 1,
  "revision": 1
}
```

La futura integración React conservará contacto ante conflictos, descartará
respuestas antiguas al cambiar fecha/grupo/hora y reconciliará las selecciones
con el servidor. Usará `crypto.randomUUID()` una sola vez por intención y
conservará clave, cuerpo y cookies en reintentos de resultado incierto. Ante un
conflicto cierto consultará otra vez configuración/disponibilidad antes de una
nueva intención. El resultado visual confirmado solo se mostrará tras el `201`;
no habrá fallback al motor TypeScript o a un código local si falla PostgreSQL.

## Protección contra abuso y despliegue

Los límites DRF son configurables mediante entorno:

| Variable | Valor predeterminado | Ámbito |
| --- | --- | --- |
| `PUBLIC_API_READ_RATE` | `120/min` | IP del par TCP, compartido por los tres GET. |
| `PUBLIC_API_CREATE_IP_RATE` | `20/min` | IP del par TCP para el POST, incluso si cambia de sesión. |
| `PUBLIC_API_CREATE_ACTOR_RATE` | `10/min` | Usuario autenticado o UUID de sesión invitada. |
| `PUBLIC_API_CACHE_BACKEND` | `django.core.cache.backends.locmem.LocMemCache` | Backend Django de caché. |
| `PUBLIC_API_CACHE_LOCATION` | `alfonso-public-api` | Ubicación/nombre del backend elegido. |

No se confía en `X-Forwarded-For`, `Forwarded` ni otra cabecera del navegador:
se usa `REMOTE_ADDR`. Detrás de un proxy sin contrato de confianza, el límite
por IP agrupa a quienes compartan ese par. Para usar la IP original, el despliegue
debe impedir el acceso directo al backend y configurar explícitamente el servidor
de confianza que establece `REMOTE_ADDR`; no basta con aceptar XFF en Django.
El proxy debe rechazar cabeceras `Idempotency-Key` repetidas: WSGI/ASGI puede
combinar o descartar duplicados antes de que Django pueda detectarlos. La API
rechaza las claves combinadas con comas.

`LocMemCache` limita cada proceso por separado. **Varios workers requieren caché
compartida**. Una opción sin nuevas bibliotecas es DatabaseCache:

```bash
# Configurar estas variables antes de arrancar Django en todos los workers:
export PUBLIC_API_CACHE_BACKEND=django.core.cache.backends.db.DatabaseCache
export PUBLIC_API_CACHE_LOCATION=reservation_api_limits
python manage.py createcachetable reservation_api_limits
```

El rol de despliegue crea esa tabla; el de ejecución necesita los permisos
necesarios para leer, actualizar, insertar y expirar sus filas. Su actividad
ocurre fuera del snapshot de disponibilidad. También puede elegirse una caché
compartida soportada por Django, instalando y fijando sus dependencias como
decisión explícita de despliegue. No se añade Redis automáticamente.

El algoritmo de DRF usa lectura/modificación/escritura no atómica: incluso con
caché compartida es **aproximado**, puede permitir alguna solicitud extra bajo
carreras y no es una defensa completa contra DoS ni bots distribuidos. Las
comprobaciones CSRF/autenticación preceden a los límites de vista; los rechazos
en esa fase no consumen estos contadores. El despliegue debe añadir límites
atómicos de tráfico/cuerpo/conexiones en el proxy o gateway, incluyendo peticiones
mal formadas, sin debilitar CSRF ni confiar en proxies arbitrarios.
Estas limitaciones se corresponden con la
[documentación de throttling de DRF](https://www.django-rest-framework.org/api-guide/throttling/).

La aplicación no efectúa reintentos automáticos de escrituras ni oculta errores
de caché/infraestructura. Las garantías de aforo e idempotencia proceden del
protocolo PostgreSQL, independientemente de estos límites aproximados. No se
afirma haber realizado pruebas de carga ni un despliegue con varios workers.

## Organización y verificación

| Ubicación | Responsabilidad |
| --- | --- |
| `apps/reservations/api/serializers.py` | Forma/tipos, desconocidos/duplicados de query y contacto, lista pública de confirmación. |
| `apps/reservations/api/views.py` | Adaptación HTTP y sesión; delegación a casos de uso. |
| `apps/reservations/public_services.py` | Consultas compuestas y llamada al único comando de alta. |
| `apps/tables/selectors.py`, `apps/reservations/selectors.py` | Lecturas persistentes y conversión a dominio. |
| `core/persistence.py` | Snapshot de lectura y protocolo común de escritura. |
| `core/public_api.py` | CSRF invitado/autenticado, sesión, parser estricto, errores y límites. |
| `core/validators.py` | Semántica Unicode/UTF-16 y normalización de teléfono compartida. |
| `apps/reservations/intervals.py` | Conversión UTC exacta usada por consultas y escrituras. |
| `apps/reservations/tests_api/` | APIClient con CSRF real, TransactionTestCase, carreras y PostgreSQL real. |

Con el entorno de la [guía del backend](backend-setup.md), PostgreSQL y Node
preparados, desde `backend`:

```bash
python manage.py check --database default
python manage.py migrate --noinput
python manage.py makemigrations --check --dry-run
python manage.py test apps.reservations.tests_api --verbosity 2
python manage.py test --verbosity 2
```

No hay nuevas migraciones ni dependencias de ejecución. Las pruebas nuevas
abren conexiones reales independientes, limitan esperas SQL y comprueban reservas,
asignaciones, sillas, eventos, idempotencia y revisiones confirmadas. Las barreras
de consulta demuestran que un escritor puede confirmar mientras el lector está
pausado, y que ese lector conserva la configuración y los recursos anteriores.
Los resultados actuales y las limitaciones se recogen en el
[informe del paso 2.5](backend-step-2.5-report.md).
