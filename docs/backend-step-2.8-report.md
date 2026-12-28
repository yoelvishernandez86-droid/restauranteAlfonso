# Cierre técnico de la fase 2 — paso 2.8

Fecha: 28 de diciembre de 2026. Rama única: `feat/paso-2-8-auditoria-integral`.
Base: `main`, commit `1654892391efcd854385c6e6b3ad53be9c845948`, con el paso 2.7.
La entrega se prepara para revisión mediante PR, sin integrar en `main` ni iniciar
la fase 3. La verificación del motor no certifica el despliegue de producción.

## Estado de las entregas

| Paso | Estado y funcionalidad entregada | Referencia |
| --- | --- | --- |
| 2.1 | Arquitectura aprobada: Django/DRF, PostgreSQL, dominio puro, identidad y protocolo de escritura comunes. | [Diseño](backend-architecture.md) |
| 2.2 | Backend operativo, usuario intercambiable, sesión estándar, ajustes de producción, PostgreSQL y CI. | [Informe](backend-step-2.2-report.md) |
| 2.3 | Motor Python físico/temporal; comparación con TypeScript y diferencias aprobadas de primera reserva y antelación. | [Informe](backend-step-2.3-report.md) |
| 2.4 | Configuración versionada, reservas, recursos, eventos, revisiones, idempotencia, restricciones SQL y servicios transaccionales. | [Informe](backend-step-2.4-report.md) |
| 2.5 | API pública estricta de configuración, disponibilidad y confirmación; CSRF también para invitados. | [Informe](backend-step-2.5-report.md) |
| 2.6 | Asistente React conectado a Django/PostgreSQL, recuperación de intentos y confirmaciones persistidas. | [Informe](backend-step-2.6-report.md) |
| 2.7 | Personal con roles Camarero/Encargado, agenda incremental, altas telefónicas/manuales, edición y ciclo de vida. Se corrigen aquí sus dos pendientes. | [Informe histórico](backend-step-2.7-report.md), [guía vigente](staff-operations.md) |
| 2.8 | Auditoría integrada, recuperación segura del modal, minimización de identidades, ampliación de concurrencia/E2E y mediciones reproducibles. | Este informe y las suites indicadas abajo. |

## Arquitectura comprobada

```mermaid
flowchart LR
    R[React público y personal] --> A[DRF: sesión, CSRF, permisos y contratos]
    A --> S[Servicios de aplicación]
    S --> M[Motor Python único]
    S <--> P[(PostgreSQL: configuración, reservas, recursos e historial)]
    P --> Q[Selectores de configuración y compromisos]
    Q --> M
    M --> S
```

Las consultas usan una fotografía `REPEATABLE READ READ ONLY`. Las escrituras
adquieren el bloqueo de la fila estable del restaurante antes de decidir y
vuelven a obtener identidad, permisos, configuración, recursos y reloj. Todos
los canales terminan en `create_reservation`; las modificaciones y transiciones
usan los mismos servicios y protocolo. React presenta franjas y asignaciones;
no decide disponibilidad, excepciones ni asignaciones definitivas.

`reservation.service.ts`, `tableAssignmentEngine.ts`, `reservationConfig.ts` y
los mocks siguen como referencia histórica/comparativa. No hay un camino desde
las rutas de reservas reales hacia esos datos. Los módulos futuros de carta,
reseñas, QR y camareros no intervienen en el motor; no se reconstruyen ni se
eliminan por preferencias de organización.

## Defectos corregidos

1. **Modal sin salida ante `IDEMPOTENCY_KEY_REUSED`.** El bloqueo de la intención
   impedía cerrar el diálogo y dejaba inertes los controles de sesión del fondo.
   Ahora Cerrar, Retirar datos privados y Escape pueden desmontarlo cuando el
   POST terminó. Se retiran agenda/formulario/sesión visual y se conservan cuerpo,
   clave, identidad y condiciones en memoria. Comprobar sesión y logout siguen
   disponibles; una clave en conflicto continúa bloqueada incluso con la misma
   cuenta. Durante el envío se mantiene el cierre bloqueado. La navegación al
   sitio público ofrece recuperación sin abrir otra reserva equivalente; el
   aviso de salida/recarga acompaña al intento también fuera de `/personal`.
2. **Identificadores innecesarios de clientes.** Agenda y recibos ya no devuelven
   `customer_user_id`. `customer_reference` es una HMAC-SHA-256 con separación de
   propósito sobre reserva/titular y la clave privada de Django; es distinta
   entre reservas del mismo cliente y null para invitados. Las reservas online
   devuelven `created_by_id=null` y `created_by=null`, incluso autenticadas.
   Se conservan FK y autor reales en PostgreSQL y snapshots internos, el indicador
   de cliente registrado y la identificación del empleado de altas del personal.
   La adaptación funciona con fotografías antiguas sin reescribirlas. OpenAPI
   sube a **1.3.0**, mantiene campos obligatorios y `additionalProperties: false`.
   El cliente rechaza IDs de cuenta, referencias mal formadas o inconsistentes,
   cambios de titular/autor y alteraciones del resto de condiciones del recibo.
3. **Recorrido de todo el histórico al validar configuración.** Con 24 reservas
   del día, añadir 1.000 visitas históricas elevó la mediana de la consulta de
   compatibilidad de 9,464 a 20,572 ms en la medición inicial. Se acota la selección
   de llegadas a un margen absoluto conservador de tres días antes de la referencia
   y todo el futuro; después se conserva la comprobación civil exacta en la zona
   candidata. Se comprueba equivalencia con el recorrido completo en cuatro zonas
   y extremos del calendario. No cambia ninguna regla de negocio ni índice.
4. **Aislamiento de la prueba E2E ampliada.** La base temporal se recreaba entre
   casos, pero los contadores de caché del caso público alcanzaban al de personal
   y provocaban un 429. El orquestador limpia su caché al preparar cada caso,
   igual que las fixtures HTTP. Conserva tasas reales, pruebas de throttling y
   endpoints de producción sin excepciones.
5. **Metaschema OpenAPI.** La validación completa de componentes detectó
   `required=[]` en `EmptyBody`, inválido en OpenAPI 3.0 aunque las respuestas se
   validaban. Se omite esa propiedad redundante y se añade una regresión para
   todos los componentes y referencias locales. El objeto vacío sigue cerrado
   con `additionalProperties: false`; no se amplían los cuerpos aceptados.

La regresión antigua que exigía mantener abierto el diálogo con Escape se
actualiza a la conducta solicitada: retirada de datos, comprobación de la misma
sesión, bloqueo de otra reserva y recuperación exacta. Se mantienen sus
comprobaciones de cuerpo/clave, ausencia de duplicados y edición bloqueada.
No se eliminan casos ni se desactivan comprobaciones.

## Flujos revisados y evidencia

| Flujo | Comprobación automatizada |
| --- | --- |
| Reserva online anónima | API pública y Playwright real; contacto copiado, sesión invitada, CSRF y una reserva/bloque/evento/registro idempotente por alta. |
| Reserva online autenticada | Cuenta existente con sesión Django estándar preparada solo en el orquestador; React confirma y PostgreSQL conserva titular/autor. No recibe permiso de personal. |
| Teléfono y presencial | API operativa y E2E; autor de la sesión, sin asociar al empleado como cliente ni inferir cuenta por teléfono. |
| Automática, específica y agrupaciones | Contratos de asignación, 17 escenarios compartidos, matrices comparativas y pruebas HTTP de recursos reales. Una agrupación cuenta una reserva, una llegada y un consumo de sillas. |
| Modificación | Revalidación excluyendo consumo propio; selección/contacto atómicos; carrera con alta pública y con otro empleado; rollback íntegro. |
| Llegada y finalización | Transiciones distintas; llegada conserva recursos, fin libera/trunca compromiso operativo y conserva intervalo confirmado, cupo e historial. |
| Cancelación y ausencia | Liberación coherente de recursos, revisión/evento/idempotencia; ausencia solo desde el inicio. Invitados y registrados conservan histórico sin modificar cuentas ni generar penalizaciones. |
| Histórico | Reservas terminales conservadas; camarero limitado a hoy/futuro y encargado autorizado para fechas anteriores. Recuperar un recibo propio no concede acceso general al histórico. |

Las pruebas nuevas viven en `apps.staff.tests.test_integral`, las ampliaciones de
`apps.staff.tests.test_api`, `tests_persistence.test_configuration`,
`tests_persistence.test_performance`, `staffFlow.test.ts` y las suites Playwright.

## Concurrencia, persistencia y recuperación

Se ejecutan carreras con conexiones PostgreSQL independientes, barreras y
tiempos máximos de bloqueo/consulta. Se comprueban PID distintos y el estado
confirmado: proyección reserva/bloque/asignaciones, eventos por revisión,
idempotencia, revisión global y ausencia de conflictos del motor.

Los escenarios incluyen dos clientes para una mesa/franja, cliente frente a
personal, cuatro empleados en mesas diferentes con cupo limitado, sillas
compartidas agotadas, altas compatibles y consecutivas, edición frente a alta,
ediciones de empleados distintos sobre una revisión, cancelación frente a
edición/alta, reactivación frente a alta, repetición simultánea y activación de
configuración frente a solicitudes. `pg_stat_activity` demuestra esperas reales
de bloqueo al cruzar la antelación y al revocar permisos durante una petición.

La exclusión GiST impide solapamientos activos de la misma mesa incluso mediante
SQL directo. Los triggers diferidos verifican proyección, eventos y versiones al
commit; el histórico, identidades originales y fotografías son inmutables.
Sillas y cupos agregados se garantizan mediante bloqueo común y revalidación,
no mediante la exclusión de mesas. Un administrador SQL que eluda el protocolo
o deshabilite triggers queda fuera de esa garantía; el rol de ejecución debe
estar limitado en el despliegue.

| Incidencia | Conducta comprobada |
| --- | --- |
| Sin red antes de enviar | Chromium se pone offline tras completar el formulario; varias pulsaciones mantienen una intención y el reintento al reconectar guarda una sola reserva. |
| Respuesta perdida tras commit | Se pierde deliberadamente una respuesta después del POST real; mismo cuerpo/clave recupera el resultado original y PostgreSQL no duplica filas. |
| Respuesta incoherente | Un recibo con mesa/número/condiciones alterados no publica éxito; conserva intención y permite reintento exacto. |
| Pulsaciones repetidas | Promesa compartida en TypeScript y comprobación con tres pulsaciones en el navegador; una clave por intención. |
| Mesa ocupada durante formulario | Consulta/selector se actualizan; backend revalida al guardar y rechaza sin cambios parciales. |
| Sesión expirada o permisos revocados | 403, retirada de datos, sin cambio silencioso a invitado; solo la identidad original autorizada recupera el intento. Revocación durante espera SQL también se comprueba. |
| Fallo de asignaciones/evento/idempotencia/commit | Inyección de errores y comparación del estado SQL completo: rollback, sin recibo de éxito ni consumo de clave. |
| Edición imposible o revisión antigua | Sin mezcla de contactos/horarios ni pérdida de la edición ganadora. |
| Conflicto de clave | Se puede ocultar el formulario y comprobar/cerrar sesión; se conserva el bloqueo y se requiere comprobación del encargado. |

Una respuesta perdida nunca prueba que la operación no se guardó. Tampoco una
denegación posterior elimina el intento incierto. Los reintentos de negocio
son explícitos; no se reenvían nuevas operaciones automáticamente.

## Reglas y tiempo

Se usa la configuración activa inicializada y se prueban versiones alternativas;
estos valores describen esa configuración, no constantes nuevas del frontend:

| Condición inicial | Valor y comprobación |
| --- | --- |
| Apertura / primera reserva / cierre | 12:00 / 13:00 / 22:00; primera y última franja, cuadrícula anclada en apertura y cierre absoluto. |
| Último inicio ordinario / duración / franja | 20:30 / 90 minutos / 30 minutos; la última franja efectiva se calcula para la fecha y puede cambiar por duración o DST. |
| Antelación online | 60 minutos absolutos; el personal solo puede omitir esa antelación. No puede usar días/minutos pasados ni saltarse capacidad, cuadrícula o cierre. |
| Inventario / sillas / grupo máximo | 20 mesas / 42 sillas compartidas entre zonas / 22 comensales; capacidades por mesa y agrupación se leen de configuración. |
| Llegadas por franja | 2 inicialmente, también para reservas completadas. Canceladas y ausencias no consumen ese cupo. |
| Prioridades | Terraza, interior convencional y excepción interior autorizada; prioridades, secuencias, cabeceras y desempates configurables. |
| Zona y calendario | `Atlantic/Canary`, tzdata 2026.6; cambio de día, navegador con reloj/zona distintos, años 0001–9999 y rango UTC representable. |
| Cambios estacionales | Huecos y horas ambiguas se rechazan; no se elige un fold ni se normaliza una hora inexistente. Cierre ambiguo/inexistente deja el día sin franjas. Duración e intervalos semiabiertos se comparan como tiempo absoluto. |

Las reservas antiguas conservan versión, duración, zona, offsets e intervalo
originales tras activar una configuración nueva. Se comprueba recuperación de
fotografías persistidas de formatos anteriores, incluidas las que carecían de
números visibles u offsets. No se ha restaurado una copia externa de producción.

## Seguridad y permisos

Se revisan la frontera HTTP y los servicios, no solo botones: acceso directo de
anónimo/cliente/`is_staff` sin permiso, camarero y encargado; CSRF/Origin incluso
en login y altas invitadas; expiración y rotación de sesión; revocación; objetos
ajenos/inexistentes y acceso al histórico; tipos estrictos, duplicados, Unicode,
tamaño de cuerpos y campos desconocidos; autor/titular derivados de sesión.
El teléfono y el código visible no son credenciales de gestión.

Las respuestas privadas son `no-store`; contactos y fotografías internas no
aparecen en disponibilidad pública, logs de errores ni almacenamiento persistente
del navegador. La referencia opaca conserva la validación del titular dentro de
una reserva sin permitir correlacionar cuentas entre reservas. Una rotación de
`SECRET_KEY` puede cambiar referencias y sesiones; requiere resolver antes los
intentos pendientes o comprobación posterior del encargado.

La revisión de archivos versionados y patrones de claves privadas/tokens/secretos
no detectó credenciales reales; los valores detectados son fixtures explícitas de
pruebas/CI. No hay `.env` privado versionado ni historial de nombres `.env`, PEM
o claves SSH privadas encontrado por la comprobación de rutas. Esto no sustituye
una auditoría externa de secretos o de seguridad del despliegue.

## Rendimiento reproducible

La suite `performance` crea sus datos por servicios reales en una base `test_`
nueva: una visita inicial, 24 del día y 1.000 históricas completadas, con tres
eventos por visita histórica. Son datos sintéticos, sin cuentas/contactos de
producción. Se calienta cada operación y se toman siete muestras con
`perf_counter` y `CaptureQueriesContext`; se informa mediana/máximo y consultas,
incluidas transacciones y autorización del servicio. No se imponen umbrales de
tiempo dependientes de la máquina.

Los resultados y planes se conservan en [el artefacto JSON](phase-2-performance.json).
Las mediciones no son una prueba de carga ni un SLA de red, TLS, proxies o varios
workers. La medición inicial compartió máquina con Playwright; la verificación
final de PostgreSQL se ejecuta sin navegadores concurrentes.

| Operación con 24 reservas del día + 1.000 históricas | Mediana ms | Máximo ms | Consultas |
| --- | ---: | ---: | ---: |
| Franjas disponibles | 9,720 | 10,492 | 9 |
| Mesas y asignación | 5,531 | 6,869 | 9 |
| Agenda completa | 7,632 | 8,595 | 10 |
| Agenda sin cambios | 3,252 | 3,963 | 7 |
| Entradas para compatibilidad de configuración | 7,274 | 7,543 | 7 |

Generar las 1.000 visitas históricas mediante los servicios tardó 47,194 s.
El número de consultas no crece por fila ni por histórico. En compatibilidad se
convierten 26 fechas civiles: la referencia, las 24 llegadas actuales y una
llegada dentro del margen reciente, en lugar de recorrer todas las históricas.
La comparación de tiempos antes/después es orientativa por carga compartida;
el acotamiento de filas y las aserciones de integridad son las garantías medidas.

Disponibilidad/agenda mantienen consultas constantes al aumentar filas, con
precarga de recursos/mesas/autores y sin N+1 observado. La agenda sin cambios
omite filas y reduce consultas. Se conservan `reservation_rest_local_day`,
`reservation_rest_start_state`, la exclusión GiST y el índice de intervalos de
recursos. El planner eligió índices compuestos en la medición inicial y el índice
de FK del restaurante en la última base recién creada. No se fuerza ANALYZE ni
ningún índice; las estadísticas automáticas y los planes completos constan en
el artefacto. Los tiempos se interpretan con esa condición. La única optimización
se limita al recorrido histórico demostrado; no se añaden cachés, índices ni infraestructura.

Para repetir exclusivamente estas mediciones, desde `backend` configurado:

```bash
.venv/bin/python manage.py test --tag performance --verbosity 2
```

Los efectos React comparten solicitudes en vuelo, cancelan/descartan respuestas
obsoletas y comprueban revisiones. Agenda y selector del personal sondean cada
30 s solo visibles/conectados; la disponibilidad pública tiene su actualización
documentada. No se sondea la agenda al abandonar `/personal` ni se crean lecturas
operativas mientras hay un intento pendiente.

## Ejecución y despliegue

Requisitos validados: Node 22.22.2, Python 3.14.11, Django 5.2.20, DRF 3.18.3,
PostgreSQL 17.12, psycopg 3.3.11, tzdata 2026.6 y Playwright 1.66.1. Las versiones
se toman de los manifiestos/lock del repositorio, sin actualizar dependencias en
este paso. En esta máquina PostgreSQL y las bibliotecas de Chromium se preparan
bajo `/tmp`; se usan variables privadas propias del test, sin alterar `.env` ni
las bases existentes.

Para una instalación nueva, seguir [README](../README.md),
[backend](backend-setup.md), [integración](frontend-backend-integration.md) y
[cuentas del personal](staff-operations.md). Crear el entorno virtual con Python
3.14.11, instalar `requirements/development.txt`, copiar `.env.example` solo si no
hay configuración existente y generar secretos propios. Levantar PostgreSQL con
Compose o un servidor equivalente configurado por las mismas variables.

```bash
# Desde backend, una vez configurado PostgreSQL y el entorno privado:
.venv/bin/python manage.py migrate --noinput
.venv/bin/python manage.py initialize_restaurant
.venv/bin/python manage.py check --database default
.venv/bin/python manage.py makemigrations --check --dry-run
.venv/bin/python manage.py test
.venv/bin/python manage.py runserver
```

En otra terminal, desde `frontend`: `npm ci` y `npm run dev`. Para validación:
`npm test`, `npm run lint`, `npx tsc -b`, `npm run build`,
`npx playwright install --with-deps chromium` y `npm run test:browser`.
Con Chromium preparado, ejecutar desde `backend`
`.venv/bin/python manage.py test e2e.browser_scenarios --verbosity 2` para la
integración real. El orquestador crea su base temporal y Vite/Django locales;
no debe sustituirse su URL por una de producción. No hay nuevas migraciones.

## Límites y trabajo posterior

- La intención privada vive en memoria. Cerrar definitivamente o confirmar una
  recarga puede perderla pese al aviso del navegador; no hay recuperación web por
  código ni almacenamiento personal persistente. El encargado debe comprobar
  cualquier intento sin resultado seguro antes de repetir una operación equivalente.
- El bloqueo global serializa escritores. Las carreras y el histórico indicado
  están comprobados; no se han realizado pruebas de carga sostenida/distribuida,
  recuperación de backups ni una auditoría de intrusión externa.
- Producción requiere dominio real, HTTPS/proxy de confianza, estáticos,
  secretos, roles SQL mínimos, backups/monitorización y política de retención y
  anonimización. Las advertencias HSTS por defecto requieren decidir subdominios
  y preload para ese dominio. El limitador DRF es aproximado y varios workers
  requieren el backend de caché compartido/límites de proxy ya documentados.
- No se ejecuta Docker Compose localmente porque no está disponible; PostgreSQL
  equivalente sí se ejecuta y CI utiliza su servicio PostgreSQL. Chromium se
  comprueba en Linux; Firefox/WebKit y la interfaz en Windows no se han ejecutado
  localmente. El dominio tiene además la matriz Linux/Windows de CI.
- Permanecen para etapas posteriores: registro/recuperación/autoservicio de
  clientes, panel de configuración del encargado, ocupación física, notificaciones,
  estadísticas, retención/anonimización y puntos/recompensas/penalizaciones.
  No se crean contadores ni penalizaciones para invitados o cuentas registradas.

## Resultados de verificación

Todas las comprobaciones siguientes se ejecutaron localmente con las versiones
indicadas. Las bases `test_` se crearon desde cero con sus migraciones y se
eliminaron al terminar. No se usaron datos de desarrollo o producción.

| Comprobación | Resultado real |
| --- | --- |
| `npm test` | 8 archivos TypeScript correctos; tipos de pruebas incluidos. |
| Regresiones directas de `staffFlow.test.ts` | 30 casos correctos. |
| Dominio Python aislado | 107 pruebas correctas. |
| Django + PostgreSQL completo | **311 pruebas correctas** en 113,535 s; incluye integridad SQL, concurrencia, seguridad, contratos y benchmark. |
| OpenAPI | Respuestas reales públicas/privadas correctas, 25 componentes válidos y 188 referencias locales resueltas; sin aflojar esquemas. |
| Playwright con API controlada | **85 recorridos correctos** en escritorio, móvil y tablet. |
| React + Django + PostgreSQL | 2 orquestadores correctos, **12 recorridos reales**: 10 públicos y 2 de personal. PostgreSQL verifica filas, recursos, autor/titular, eventos e idempotencia. |
| ESLint / `npx tsc -b` / build | Correctos; sin errores ni avisos de lint. |
| `check --database default` | Correcto, sin incidencias. |
| Migraciones de instalación nueva | Aplicadas correctamente; `migrate --check` y `makemigrations --check --dry-run` correctos. |
| `initialize_restaurant` / dependencias | Inicialización correcta/idempotente comprobada; `pip check` correcto. |
| Perfil de producción predeterminado | `check --deploy` conserva las 2 advertencias HSTS documentadas, sin silenciarlas. |
| Perfil de ejemplo endurecido | `check --deploy --fail-level WARNING` correcto; `collectstatic` correcto, 154 archivos. No certifica el dominio/proxy real. |
| Documentación y diferencias Git | Enlaces Markdown locales válidos y `git diff --check` correcto. |

Los mensajes internos de error en algunas pruebas son fallos inyectados para
verificar rollback y respuestas seguras; no son fallos de la suite. Las suites
Playwright controlada y real se ejecutan secuencialmente: Vite protege el proyecto
contra dos servidores de desarrollo simultáneos. No se elude esa protección.

La [CI de la base](https://github.com/yoelvishernandez86-droid/restauranteAlfonso/actions/runs/52320290285)
se comprobó antes de comenzar: cuatro trabajos correctos. La publicación y la
comprobación de CI de esta entrega se registran por SHA en la PR; no se habilita
integración automática. Los resultados remotos se contrastan con los locales,
sin dar una ejecución de la base por prueba de los cambios nuevos.
