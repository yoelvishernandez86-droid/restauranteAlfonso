# Configuración del encargado · fase 4

`/encargado` incorpora configuración general y avanzada. Requiere la identidad
`manager` y el permiso existente `tables.manage_configuration`, concedido al
grupo Encargado. `is_staff`, una identidad institucional o un cliente con el
permiso aislado no bastan. Se conserva la sesión privada de 15 minutos y sus
cookies `alfonso_manager_sessionid` / `alfonso_manager_csrftoken`.

## Uso del panel

1. Entrar en `/encargado` y pulsar **Consultar configuración**.
2. Revisar la versión activa. En **Configuración general**, editar apertura,
   primera reserva, último inicio, cierre, duración, antelación mínima, intervalo
   entre franjas, máximo de reservas por franja, tamaño máximo de grupo y aforo
   compartido de sillas. El horario es el mismo de lunes a domingo.
3. En **Configuración avanzada**, editar zona horaria, excepción de cabeceras,
   inventario, zonas, sillas por mesa, capacidades y todas las listas, secuencias,
   parejas y preferencias del motor. Las zonas siguen siendo terraza e interior.
   Los ID se escriben separados por comas; las combinaciones, una por línea;
   las preferencias, `origen: ID, ID, ID`. Una lista vacía se deja en blanco.
4. Gestionar mesas mediante formularios: añadir, retirar, editar o recuperar una
   identidad del inventario histórico. Los números e ID de mesas existentes son
   inmutables. Las coordenadas del plano público son campos numéricos; no hay
   editor gráfico. La previsualización estática reutiliza el plano público y sus
   recortes de móvil y escritorio. Las mesas nuevas o recuperadas parten de una
   posición libre; si no cabe otra figura, se pide revisar la distribución.
   Cambiar inventario o zonas exige ajustar sus referencias en
   las reglas: el navegador no inventa combinaciones ni prioridades.
5. **Preparar cambios** guarda una nueva versión completa, todavía inactiva.
   Revisar sus diferencias y pulsar **Validar compatibilidad**. Los conflictos
   identifican la regla y, cuando corresponde, reserva, fecha o franja afectada.
   No se cambian reservas para solucionar esos conflictos.
6. **Activar cambios** abre un diálogo. Es obligatorio escribir un motivo y
   marcar la confirmación. El backend vuelve a validar bajo bloqueo antes del
   commit. Editar cualquier campo invalida la propuesta y su validación.
7. El histórico incluye versiones activas, sustituidas y pendientes, autores,
   fechas, motivos y diferencias. Un borrador de la versión activa se puede
   recuperar; exige una validación nueva. Un borrador obsoleto debe prepararse
   desde la nueva versión activa. Recargar descarta las ediciones locales;
   las versiones preparadas siguen en el histórico.

Si se pierde la respuesta de activación, el panel conserva la versión y el
motivo en memoria. **Comprobar activación** consulta la versión sin escribir;
**Repetir la misma activación** reenvía la solicitud original. La navegación a
otros flujos queda bloqueada mientras la operación esté pendiente. La
recuperación requiere la misma identidad; cerrar o recargar el navegador pierde
ese estado local, pero no el registro persistido, que sigue consultable en el
histórico.

La consulta devuelve también `active_configuration_id`, coherente con la
fotografía de la versión. Si `activated_at` es nulo y la base difiere de esa
versión activa, el servidor confirma que nunca se activó y ya no puede
activarse: el intento se resuelve, el panel queda libre para recargar y el
borrador permanece en el histórico. Si sí se activó, se recuperan su autor,
fecha y motivo originales, incluso cuando otra versión ya la ha sustituido.
Un 409 tras una respuesta perdida provoca esta misma consulta; por sí solo
no descarta el intento. Los fallos de lectura conservan la recuperación pendiente.

## API privada

Prefijo `/api/v1/manager/configurations/`. Todas las rutas exigen identidad y
permiso, usan `Cache-Control: no-store` y la política existente de throttling.
Los POST requieren JSON estricto y `X-CSRFToken` administrativo. No aceptan
campos desconocidos, días de la semana, autores ni fechas suministrados por el
cliente. El contrato completo está en
[OpenAPI 1.5.1](reservation-api.openapi.json).

| Método y ruta relativa | Contrato |
| --- | --- |
| `GET /` | Configuración activa completa, identidades históricas de mesas y geometría `table_plan`. |
| `POST /` | `configuration` completa y `expected_active_version_id`; devuelve versión preparada (201). |
| `GET /history/?page=1` | 25 versiones por página, más recientes primero; `has_more`, `page`. |
| `GET /{version_id}/` | Fotografía, estado, auditoría y diferencias respecto a su base. |
| `POST /{version_id}/validate/` | `expected_active_version_id`; devuelve `compatible`, `conflicts`, IDs y fecha de comprobación (201). |
| `POST /{version_id}/activate/` | `expected_active_version_id`, `confirmed: true`, `reason` no vacío de hasta 500 caracteres (201). |

`configuration` contiene `reservation`, `tables` y `assignment`: los mismos
campos del dominio Python, sin un segundo motor. Los conflictos conservan los
códigos `TABLE_REMOVED`, `ASSIGNMENT_INCOMPATIBLE`, `SCHEDULE_INCOMPATIBLE`,
`INSUFFICIENT_CHAIRS` y `SLOT_FULL`. Validar devuelve 201 incluso si hay
conflictos: la operación de comprobación se completó, `compatible` es falso y
la activación permanece bloqueada. Activar una versión incompatible devuelve
409 `CONFIGURATION_INCOMPATIBLE`, con diagnósticos en `error.fields.conflicts`.

La distribución añade `TABLE_POSITION_INVALID`, `TABLE_OUTSIDE_ZONE`,
`TABLE_NOT_VISIBLE` y `TABLE_OVERLAP`, con `table_id`, `other_table_id` o
`viewport` según corresponda. Se comprueba la huella completa de mesa y sillas,
los límites de su zona y ambos recortes del SVG. El cliente muestra los errores
mientras se editan los números; el servicio repite las comprobaciones al validar
y activar, bajo el bloqueo del restaurante. La geometría está separada del
motor de asignación. Estas comprobaciones no modifican versiones históricas ni
reservas y no cambian combinaciones, capacidades o prioridades.

Otros errores: 400 `INVALID_INPUT`, 403 `PERMISSION_DENIED` / `CSRF_FAILED`,
404 `NOT_FOUND`, 409 `CONFIGURATION_CHANGED` / `TABLE_IDENTITY_CHANGED` /
`CONFIGURATION_ALREADY_ACTIVATED`, y errores de infraestructura comunes.

## Versionado, concurrencia e histórico

Se reutilizan `create_configuration_version`, `validate_configuration_version`
y `activate_configuration_version` de `apps/tables/services.py`. La validación
estructural y la compatibilidad siguen en el dominio existente. No se modifican
el motor, sus reglas, la disponibilidad ni los servicios de reservas.

Preparar y activar comparten `restaurant_transaction` y su bloqueo
`SELECT FOR UPDATE` con los comandos de reservas. La migración
`tables.0003_configuration_base` registra la versión activa de origen mediante
una FK protegida. Preparar comprueba la versión esperada dentro del bloqueo;
activar comprueba tanto la versión activa esperada como la base persistida.
Cambiar el ID esperado de un borrador antiguo no permite saltarse el control.
Dos activaciones de distintas versiones con la misma base producen una ganadora
y un 409. Dos reintentos de la misma versión activa devuelven la activación
original sin incrementar de nuevo la revisión ni alterar autor, fecha o motivo.
Una versión sustituida nunca se reactiva.

La compatibilidad se repite al activar, incluyendo reservas creadas después de
la vista previa. Un conflicto revierte toda la activación. La actualización de
versión, autor, fecha, motivo, puntero activo y revisión es atómica. No se
modifican, cancelan, desplazan ni reasignan reservas: conservan sus intervalos,
configuración, mesas y eventos. Las reservas nuevas observan la nueva versión.

Las versiones preparadas no tienen API de edición o borrado. Los cambios se
obtienen comparando fotografías completas con su base; la protección SQL
existente mantiene inmutables las versiones e inventarios activados y todas las
identidades físicas. También se comprueban números reservados por mesas
retiradas para devolver un conflicto controlado y evitar su reciclaje. Las
versiones anteriores a la migración conservan `base_configuration = null` y no
presentan diferencias reconstruidas. Sus fotografías y auditoría se mantienen;
los borradores antiguos sin base necesitan una nueva preparación.

## Validación

Comandos de la selección relevante, desde las carpetas correspondientes:

```bash
# backend
.venv/bin/python manage.py check
.venv/bin/python manage.py makemigrations --check --dry-run
.venv/bin/python manage.py test apps.tables.tests apps.tables.test_layout apps.reservations.tests_persistence.test_configuration apps.reservations.tests_persistence.test_concurrency apps.reservations.tests_api.test_openapi
.venv/bin/python manage.py test e2e.browser_scenarios.RealManagerConfigurationBrowserTests

# frontend
npm run lint
npm test
npm run build
npm run test:browser -- manager-configuration.browser.spec.ts
```

La selección cubre permisos e identidad, CSRF, formas y reglas inválidas,
preparación, conflictos, revalidación al activar, base obsoleta, atomicidad,
concurrencia real, reintentos, histórico, identidad de mesas y contratos OpenAPI.
Las pruebas de navegador cubren escritorio, móvil y tablet. El recorrido vivo
crea reservas reales, detecta un horario incompatible, activa duración y sillas,
pierde intencionadamente la respuesta y recupera el commit por consulta; Django
verifica después auditoría y conservación exacta de las reservas en PostgreSQL.

Las suites nuevas quedan incluidas en GitHub Actions mediante los comandos ya
existentes `manage.py test`, `npm test`, `npm run test:browser` y
`manage.py test e2e.browser_scenarios`. La validación completa permanece en CI
con Python 3.14.11, PostgreSQL 17.12 y los paquetes fijados. El entorno local de
esta implementación utiliza Python 3.13.11, PostgreSQL 16.16 temporal y las
dependencias existentes; se prepara fuera del repositorio porque el ejecutable
3.14 del entorno virtual local no está disponible. No se cambian requisitos ni
se añaden dependencias del producto.

La corrección de recuperación y posiciones añade regresiones de borradores
nunca activados, activaciones sustituidas, lecturas fallidas, huellas tangentes,
solapamiento de sillas, zonas y recortes de móvil y escritorio. Los mismos casos
de geometría se verifican en Python y TypeScript. La selección de esta corrección
incluye 57 pruebas de backend y 36 casos del panel en los tres tamaños, además
de `npm test` (13 archivos). Se verifican también la recuperación real en tablet
y móvil y la selección pública de mesas del componente compartido. No requiere
una migración nueva ni dependencias.
