# Entrega del paso 2.4 — Persistencia y transacciones

La implementación sigue la [arquitectura aprobada](backend-architecture.md).
La [guía de persistencia](reservation-persistence.md) describe contratos,
restricciones, procedimientos y límites. No se modifican archivos del frontend,
dependencias fijadas, rutas públicas ni las pruebas existentes del paso 2.3.

## Cambios realizados

Se activan las aplicaciones Django `tables` y `reservations`. `tables` contiene
`Restaurant`, `RestaurantConfigurationVersion`, `RestaurantTable` y
`ConfigurationTable`; `reservations` contiene `Reservation`, `ResourceBlock`,
`TableAllocation`, `ReservationEvent` e `IdempotencyRecord`.

Se añaden cuatro migraciones: esquema inicial de cada aplicación y protecciones
PostgreSQL de configuración/historial/proyección. La migración de asignaciones
depende explícitamente de la habilitación existente de `btree_gist`. Hay FKs
protegidas, unicidades, índices, intervalos y cantidades positivas y exclusión
GiST de asignaciones activas de una misma mesa con intervalos `[inicio, fin)`.

El comando `initialize_restaurant` crea idempotentemente la fila estable y la
configuración aprobada: primera reserva 13:00, apertura 12:00 y antelación online
60 minutos, junto al resto de reglas del motor. No importa mocks ni sustituye
configuraciones activas posteriores.

Los servicios convierten cada versión persistida a `RestaurantConfiguration`
inmutable, validan candidatas y auditan su compatibilidad al activar. Comprobar
una asignación guardada reutiliza la validación física del dominio sin buscar
otra combinación. Se comprueban identidad/zona/mesas, capacidades/cabeceras,
sillas compartidas, horarios/zona/franjas y llegadas de todas las versiones.
Cambiar duración o antelación no reescribe los compromisos anteriores.

Los comandos de reservas implementan alta, contacto, reprogramación, llegada,
finalización, cancelación, ausencia manual y reactivación con motivo. Conservan
titular y autor separados, admiten invitados y no vinculan por contacto. Las
modificaciones exigen revisión esperada, excluyen el consumo propio anterior,
revalidan y guardan un evento con condiciones y mesas anteriores/posteriores.
Una operación fallida conserva toda la reserva anterior.

## Decisiones técnicas

- Todos los escritores usan `atomic()` y `select_for_update()` sobre la misma
  fila estable. Configuración y recursos se leen después del bloqueo; el reloj
  definitivo se captura una vez después de esperar. No se aceptan asignaciones
  decididas por el frontend.
- Las sillas y mesas se proyectan por bloque, una vez por grupo; el cupo se lee
  desde reservas `confirmed/arrived/completed`. Se añade `ExistingArrival` y el
  argumento opcional `arrivals` al dominio. Omitirlo conserva exactamente el
  comportamiento del paso 2.3. Liberar una reserva completada no devuelve su cupo.
- Los triggers impiden editar versiones activadas, identidades físicas,
  originales de contacto, eventos o registros idempotentes. Triggers diferidos
  comprueban al commit reserva/bloque/mesas/revisión. Las sumas globales de sillas
  y llegadas siguen dependiendo del protocolo de servicios.
- El ORM de negocio exige contexto de escritura y no se habilita admin para
  esos modelos. Se declaran permisos explícitos `operate_reservation` y
  `manage_configuration`, sin crear grupos ni asignarlos automáticamente.
  `is_staff` por sí solo no permite operar ni omitir antelación.
- La idempotencia es obligatoria en comandos de reservas. Su ámbito combina
  restaurante con usuario o sesión UUID del servidor; guarda huella SHA-256 de
  contenido canónico y fotografía original. Repetir devuelve ese resultado,
  incluso tras modificaciones posteriores; cambiar contenido se rechaza.
- Se utiliza el criterio de estados previsto en la arquitectura: ausencia
  manual desde el inicio, sin margen, contador ni sanción; llegada y finalización
  son acciones explícitas, sin automatismos de ocupación física.
- El contacto conserva sus cadenas originales. La normalización separada solo
  retira espacios Unicode del teléfono; no se añade una política de país ni
  vinculación de identidad. Las FKs opcionales a usuarios son protegidas hasta
  aprobar retención y anonimización.

## Validación inicial del paso 2.4

Se prepararon Python **3.14.11** y PostgreSQL **17.12** en `/tmp`, con los
requisitos development y production fijados y extensión `btree_gist` **1.7**.
Se utilizó un clúster nuevo, credenciales aleatorias efímeras y escucha únicamente
en localhost, puerto 55434. No se modificaron `.env`, `.venv`, bases existentes ni
servicios del sistema. Node.js fue **22.22.2**.

| Comprobación | Resultado |
| --- | --- |
| `python -m pip check` | Correcto, sin dependencias incompatibles. |
| `python manage.py check --database default` | Correcto, cero incidencias. |
| Migración de base nueva con PostgreSQL real | Todas las migraciones aplicadas correctamente. |
| Reversión de `reservations` y `tables` y reaplicación en base temporal vacía | Correcto, incluidas las funciones y triggers SQL. |
| `python manage.py makemigrations --check --dry-run` | Correcto, sin cambios pendientes de esquema. |
| `python manage.py migrate --check` | Correcto. |
| Inicialización repetida | Un restaurante, una versión activa, 20 identidades y cero reservas mock; también probada tras activar versiones posteriores. |
| Dominio aislado, sin configurar Django ni PostgreSQL | **107 pruebas aprobadas**, cero fallos, errores u omisiones. |
| Suite completa Django con PostgreSQL | **181 pruebas aprobadas**, cero fallos, errores u omisiones. |
| Suite concurrente tras renovar explícitamente las estadísticas de su observador de bloqueos | **12 pruebas aprobadas**, cero fallos, errores u omisiones. |
| Producción: `check --deploy --fail-level WARNING` | Correcto, con hosts de ejemplo y ambas opciones HSTS activadas explícitamente como en CI. |
| Frontend: `npm test` | Cuatro archivos aprobados, cero fallos u omisiones; incluye comprobación de tipos. |
| Frontend: `npm run lint` y `npm run build` | Correctos. |
| Integridad del frontend | `git diff --exit-code HEAD -- frontend` correcto, sin cambios. |
| Formato y enlaces locales de documentación modificada | Correctos. |

Las 181 pruebas se desglosan en **20 existentes de infraestructura/cuentas**,
**103 existentes del dominio**, **4 nuevas del contrato físico/llegadas** y
**54 nuevas de persistencia**. Las 54 contienen 19 de servicios, 14 de
configuración, 9 de integridad SQL y 12 de concurrencia. No se omite ni debilita
ninguna prueba previa. La suite completa terminó en **35,203 segundos** y la
suite pura en **25,704 segundos**; son mediciones locales, no objetivos de carga.
La comprobación final de las 12 pruebas concurrentes terminó en **2,180 segundos**.

Las pruebas concurrentes abren conexiones PostgreSQL independientes, verifican
PIDs distintos, sincronizan el comienzo y comprueban filas confirmadas, recursos,
eventos, revisiones e idempotencia. Cubren última mesa, sillas compartidas en
mesas distintas, cupo, altas compatibles, intervalos consecutivos, duplicados,
misma clave con contenido diferente, revisiones concurrentes, activación con
alta, reactivación con alta y cancelación con alta. Otra prueba observa una
espera real en `pg_stat_activity`, cruza la antelación mínima y demuestra que el
reloj se lee exactamente una vez después de adquirir el bloqueo.

Las pruebas de rollback inyectan fallos al escribir asignaciones, eventos e
idempotencia. Las de integridad verifican también escrituras SQL incompatibles,
exclusión efectiva, proyecciones incompletas e historial inmutable. La suite pura
conserva las comparaciones diferenciales y los escenarios originales TypeScript.

## Límites pendientes

No se implementan API pública, integración React, paneles, registro de clientes,
puntos, ocupación física, contador personal de ausencias, credenciales de gestión
de invitados, notificaciones ni políticas de autoservicio. La autorización del
contexto deberá conectarse a sesión/CSRF y permisos en las futuras capas HTTP.
La asociación explícita de un cliente en una operación interna de personal no
reemplaza el procedimiento verificado que necesitará esa interfaz.

La política comercial de contacto, correcciones de llegada/finalización,
retención, anonimización y purga de idempotencia sigue pendiente. Los snapshots
son internos y contienen contacto; no se han publicado como respuestas de API.
La protección de sillas/cupos exige que los escritores respeten el protocolo;
no se garantiza frente a un administrador SQL que lo eluda o desactive triggers.

La validación de activaciones recorre compromisos relevantes bajo el bloqueo
global y no equivale a una prueba de carga. No se han ejecutado despliegue,
Docker Compose, GitHub Actions remoto ni la matriz Windows en este equipo.
El workflow existente descubre las nuevas pruebas PostgreSQL con `manage.py test`
y mantiene la suite pura independiente; no requiere cambios de CI.

El `.venv` previo conserva un enlace a un runtime temporal eliminado de una
entrega anterior. La ejecución se hizo con el runtime aislado descrito arriba;
para desarrollar con `.venv` debe recrearse siguiendo la guía del backend. La
implementación no cambia ese entorno local ni sus secretos.

Al cerrar la validación se detuvo el clúster temporal y se eliminaron sus datos
y credenciales. Se conservaron los runtimes y logs de revisión en `/tmp`.

## Corrección posterior: extremos UTC representables

La revisión detectó que `_assign` y `_apply_assignment` reconstruían el final
con `start + timedelta(minutes=duration_minutes)`. Un intervalo válido para el
dominio podía desbordar `datetime` o dejar un instante UTC no recuperable mediante
el ORM. El caso `9999-12-31 13:00`, zona `Pacific/Honolulu` y duración 90 minutos
tiene inicio UTC representable y final en el año 10000.

La corrección se limita a la frontera de persistencia. `_assign` utiliza el
intervalo absoluto de `get_reservation_interval` y convierte sus dos extremos
mediante `_representable_utc_interval`, sumando microsegundos enteros al epoch
UTC. La conversión debe completarse antes de consultar recursos candidatos.
Un desbordamiento se transforma explícitamente en
`ServiceError("RESERVATION_INTERVAL_OUT_OF_RANGE")`.

El par UTC validado se comparte con el selector de recursos y con
`_apply_assignment`; se elimina el cálculo independiente del final. El camino
común de reprogramación y reactivación recibe el mismo intervalo. No se modifican
el motor puro, el frontend, el esquema ni las dependencias; no se introduce un
horizonte arbitrario ni se ajustan fechas o intervalos silenciosamente.

Se añaden 16 regresiones en `tests_persistence/test_temporal_intervals.py`:
tres de conversión exacta y trece transaccionales. Cubren ambos extremos UTC
inclusivos, un microsegundo fuera de cada límite, microsegundos negativos, inicio
o final no representables, años civiles 0001 y 9999 que sí se guardan y recuperan,
offsets históricos con segundos, reservas ordinarias y transiciones de primavera
y otoño. Se mantienen los rechazos de horas inexistentes y ambiguas.

Los rechazos se comprueban antes de invocar el selector de disponibilidad. Las
pruebas comparan todas las filas y columnas de reservas, recursos, asignaciones,
eventos, idempotencia, restaurante y versiones, incluyendo revisiones y JSON.
Reprogramar o reactivar con extremos no representables conserva la reserva
anterior; una solicitud rechazada tampoco consume su clave de idempotencia.

La validación de esta corrección utilizó Python **3.14.11**, PostgreSQL **17.12**
y los requisitos fijados, con un clúster nuevo en localhost:55435 y credenciales
efímeras. `.env`, `.venv` y las bases existentes permanecieron intactos.

| Comprobación de la corrección temporal | Resultado |
| --- | --- |
| Regresiones temporales nuevas, con PostgreSQL real | **16 pruebas aprobadas**, cero fallos, errores u omisiones; 2,042 segundos. |
| Suite completa Django, incluida la concurrencia PostgreSQL | **197 pruebas aprobadas**, cero fallos, errores u omisiones; 39,100 segundos. |
| Dominio aislado, sin configurar Django ni PostgreSQL | **107 pruebas aprobadas**, cero fallos, errores u omisiones; 26,310 segundos. |
| Dependencias, migraciones aplicadas, `makemigrations --check --dry-run` y `check --database default` | Correctos; sin cambios de esquema. |
| Producción: `check --deploy --fail-level WARNING` | Correcto con el mismo perfil HSTS explícito de CI. |
| Frontend: pruebas, lint, tipos y build | Correctos; cuatro archivos de pruebas aprobados, sin omisiones. |
| Integridad del alcance | Motor puro y frontend sin cambios; sin modificaciones de modelos, migraciones, ajustes, rutas o requisitos. |
| Formato y enlaces locales de documentación modificada | Correctos. |

Las 197 pruebas comprenden las 181 anteriores y las 16 nuevas; no se modifican
ni omiten pruebas existentes. Los tiempos son evidencia local, no una prueba
de carga. Tras verificar la corrección se detuvo el clúster temporal y se
eliminaron sus datos y credenciales; se conservaron runtimes y logs en `/tmp`.
