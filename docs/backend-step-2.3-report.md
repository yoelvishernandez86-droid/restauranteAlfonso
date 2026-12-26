# Informe de implementación del paso 2.3

Fecha: 26 de diciembre de 2026. Referencia de diseño:
[arquitectura aprobada](backend-architecture.md). Referencia funcional: motor
TypeScript actual y sus cuatro archivos de pruebas, conservados sin cambios.

El motor Python reside en `backend/apps/reservations/domain` y calcula
asignaciones y disponibilidad a partir de configuración, compromisos absolutos,
referencia temporal y política efectiva. No importa Django, ORM, HTTP o
PostgreSQL y no escribe reservas. La
[guía del motor Python](reservation-engine-python.md) documenta sus contratos,
reglas y ejecución.

## Análisis y trazabilidad funcional

Se revisaron `reservationConfig.ts`, `tableAssignmentEngine.ts`,
`reservation.service.ts`, `reservationDate.ts`, `reservationValidation.ts`,
`reservation.type.ts`, los mocks, el asistente y la documentación del paso 1.
La revisión incluyó todos los archivos de pruebas existentes y los 17 escenarios
JSON originales.

| Área del motor original | Implementación Python y garantías |
| --- | --- |
| Configuración central | `configuration.py`: política, inventario, coordenadas, todos los arrays y mapas de prioridad, validación e instantáneas inmutables. |
| Tipos | `types.py`: mesa, preferencia, asignación, rechazo, ocupación absoluta, política efectiva y resultados de consulta. |
| Asignación individual y agrupaciones | `assignment.py`: búsqueda por zona, capacidad normal real, cabeceras, mínimo teórico, ampliación y excepción interior. |
| Prioridades | Se conservan secuencias por origen, parejas, grupos de tres y ocho, alternativas 4/6/8, inversión interior y todos los desempates, incluido el orden final de IDs. |
| Fechas | `dates.py`: formatos civiles estrictos, calendario gregoriano 0001–9999, zona IANA reproducible, rechazo DST ambiguo/inexistente y offsets históricos. |
| Disponibilidad | `availability.py`: fecha y hora, cuadrícula anclada en apertura, último inicio efectivo, antelación, cupo de llegadas, solapamiento de mesas y pico de sillas compartidas. |
| Motivos | Misma precedencia de la solicitud completa y mismas ramas de rechazo físico. |
| Reloj e inmutabilidad | Dependencias explícitas, una referencia por consulta, entradas congeladas y colecciones capturadas sin modificar datos del llamador. |

En terraza se conserva la distinción entre el orden completo aplicado en el
mínimo teórico y la rama de ampliación que solo aplica `candidateRank` y
comparación numérica. En interior, la búsqueda convencional añade mesas si las
plazas normales reales no bastan antes de recurrir a cabeceras excepcionales.
No se ha sustituido el algoritmo por una nueva heurística de cercanía o aforo.

## Equivalencia y decisiones aprobadas

La configuración `LEGACY_RESTAURANT_CONFIGURATION` mantiene las 20 mesas,
42 sillas compartidas, apertura/primer inicio 12:00, cierre 22:00, duración
90 minutos, franjas de 30, dos llegadas, máximo 22, antelación cero y todos los
valores de asignación de TypeScript. La comparación diferencial lee y ejecuta
los módulos originales mediante un puente de pruebas nuevo; no modifica el
frontend ni genera expectativas a partir del portado.

| Conjunto de equivalencia | Comparación realizada |
| --- | --- |
| 17 escenarios JSON originales | Asignación completa, orden de IDs, cabeceras, excepcionalidad y motivo esperado. Se lee el mismo archivo del frontend. |
| 92.928 casos de la matriz original | Comparación dinámica exacta con TypeScript para máscaras, grupos, preferencias y ambas políticas de excepción interior. |
| 19 regresiones de inventario heterogéneo | Ampliación de agrupaciones, sillas normales reales, cabeceras y desempates; incluye comprobación adicional de inversión del inventario. |
| 5.760 casos de configuración alternativa | Prioridades, capacidades, secuencias y orden de entrada. |
| 2.190 operaciones de disponibilidad | 776 casos temporales; 1.320 asignaciones y 66 planos de la matriz original; 28 casos combinados de configuración/DST. Se comparan asignaciones, motivos, mesas y franjas según la operación. |
| 703 comparaciones de fechas | 631 conversiones a instante y 72 observaciones de día/minuto, nueve zonas y años 1–9999, con referencias que observan años locales 0/10000. |
| Tres discrepancias IANA controladas | Havana 2026/2027: diferencias previstas entre las dos versiones de datos, verificadas expresamente. |
| Configuración original | Objeto completo idéntico tras adaptar nombres Python y retirar el campo nuevo de primer inicio, que en paridad coincide con apertura. |

En total se comparan dinámicamente **98.707 asignaciones físicas**, además de
las 17 fixtures, las consultas temporales y las conversiones de fechas
detalladas. La suite contiene también un oráculo físico independiente sobre
los mismos **92.928** casos de viabilidad; no utiliza el generador de candidatos
de producción para decidir si existe solución. Esa comprobación de invariantes
complementa la paridad y no se suma como otro conjunto de escenarios distintos.
La matriz conserva la muestra acotada del paso 1; no enumera todos los
subconjuntos físicos posibles de veinte mesas.

La configuración predeterminada Python incorpora después primera reserva a las
13:00 y antelación online de 60 minutos, conservando apertura 12:00 y ancla de la
cuadrícula. La política interna `AUTHORIZED_STAFF_POLICY` omite únicamente la
antelación mínima. No permite días u horas pasados, el minuto actual, horarios
fuera de cuadrícula, cupos completos, falta de sillas o agrupaciones inválidas.
La política debe elegirla el futuro servicio de aplicación tras resolver los
permisos; no procede de campos enviados por el cliente.

Cada `ExistingReservation` conserva su intervalo absoluto individual,
comensales e IDs. Cambiar la duración, primera hora o reglas vigentes no
reescribe compromisos confirmados. Se consideran también intervalos de otras
fechas que afecten a la consulta. Esta diferencia deliberada corrige la
limitación del formato mock TypeScript, que reconstruye todos los finales con
la duración consultada.

El dominio utiliza `tzdata==2026.6`, ya fijado en los requisitos, cargado
directamente mediante recursos del paquete. No depende de la base IANA de
Linux ni de su ausencia en Windows. Los intervalos se calculan con
microsegundos enteros y las pruebas de equivalencia temporal conservan los
milisegundos Unix de referencia, incluidos años bajos y extremos del contrato.

La investigación encontró una discrepancia real entre fuentes: Node.js 22.22.2
usa ICU 78.2/tz **2025c**, y el paquete backend contiene IANA **2026f**. Esta
publicación incorpora que Cuba no retrasa el reloj el 1 de noviembre de 2026,
por lo que `America/Havana` ya no presenta el pliegue previsto por la fuente
antigua de Node. Se mantiene el pin aprobado del paso 2.2 y se documenta esta
diferencia de datos, con pruebas del pliegue de 2025 y de los instantes únicos
de 2026, sin debilitar la regla que rechaza tiempos ambiguos o inexistentes.
La [fuente IANA 2026f](https://www.iana.org/time-zones/releases/2026f) justifica el
cambio temporal; no se ha introducido una política de reservas nueva. La
configuración actual `Atlantic/Canary` no presenta esa discrepancia y mantiene
paridad exacta. La comparación diferencial no afirma igualdad global entre
versiones distintas de toda la base IANA.

También se hacen efectivas las restricciones del esquema tipado aprobado:
instantáneas inmutables, parejas de exactamente dos IDs no repetidos, números
visibles positivos y únicos, banderas booleanas y orígenes de preferencias existentes.
Son comprobaciones estructurales; no incorporan nuevas prioridades de negocio.
Las diferencias están identificadas en una tabla específica de la guía Python.

## Correcciones de la auditoría del paso 2.3

La revisión posterior detectó que restar una duración absoluta a la hora civil
de cierre no determina correctamente el último inicio en los días de cambio de
horario. Se corrige el cálculo por fecha: cada candidato se convierte a su único
instante, su final se calcula sumando la duración absoluta completa y se compara
con el instante de cierre de ese mismo día. El límite de cuadrícula y el último
inicio configurado se conservan; no se cambia la duración ni se escoge una
ocurrencia ambigua para hacer encajar el intervalo.

Cuando el cierre local de una fecha es ambiguo o inexistente, la política
adoptada es que ese día no se puede reservar: las solicitudes devuelven
`INVALID_TIME` y la consulta de franjas queda vacía. Esta condición afecta
también al personal autorizado; la excepción de antelación no modifica el
horario, los cambios estacionales ni la duración. Las reservas existentes
conservan sus intervalos absolutos individuales y no se recalculan.

`get_effective_latest_start(configuration, date)` e
`is_valid_reservation_time_value(value, configuration, date)` requieren ahora
la fecha para ofrecer una respuesta definitiva.
`get_configured_latest_start(configuration)` calcula solo el límite configurado
de cuadrícula, y `get_reservation_interval(date, time, configuration)` produce
el intervalo absoluto válido o `None`. La validación estructural utiliza
`get_ordinary_latest_start(configuration)`, independiente de fecha y zona, para
asegurar que el horario recurrente admite al menos una franja completa en un
día ordinario. Se restauran `durationOutsideOpeningHours` para una duración que
excede la ventana civil de apertura a cierre y `firstReservationTime` cuando
el umbral inicial no deja ninguna franja completa de la cuadrícula. El cálculo
fechado conserva sus intervalos absolutos y puede ofrecer inicios adicionales
en otoño para una configuración recurrente válida.

Las dos pruebas que aceptaban configuraciones viables exclusivamente durante
el cambio de otoño ahora comprueban su rechazo estructural, tanto en la fábrica
como en las cinco consultas públicas, en días ordinarios y de cambio de hora,
con ambas políticas. Se conservan los nueve casos diferenciales temporales:
seis consultas con configuraciones válidas (cuatro diferencias respecto a
TypeScript) y tres casos que ahora exigen un error de configuración. No se
eliminan pruebas ni escenarios del oráculo original. Las llamadas antiguas a
los helpers fechados reciben ahora una fecha ordinaria explícita y conservan
sus aserciones de duración, cuadrícula y primer inicio. Las nuevas comprobaciones
separan el límite ordinario del fechado y cubren una configuración válida que
carece de franjas durante el salto de primavera.

Estas correcciones producen diferencias temporales explícitas respecto al motor
TypeScript en configuraciones de prueba que atraviesan cambios estacionales.
Se comprueban como regresiones propias y se mantienen las comparaciones de
equivalencia donde los resultados deben coincidir. La configuración habitual
de Alfonso y las prioridades de asignación conservan sus resultados.

La auditoría también exige unicidad de la numeración visible de las mesas,
además de los IDs físicos: duplicar `number` con IDs distintos añade el
diagnóstico `uniqueTableNumbers` y se rechaza al construir o utilizar esa
configuración. No se renumera el inventario ni se altera la asignación.

## Validación inicial del paso 2.3

Los resultados de esta sección corresponden a la implementación inicial
`47a03c3`. La validación de la corrección posterior se registra por separado.

Se preparó un runtime aislado de Python **3.14.11** en `/tmp`, con requisitos de
desarrollo y producción fijados. El entorno virtual previo enlazaba un runtime
temporal eliminado, por lo que no se utilizó como una instalación funcional.
PostgreSQL **17.12** se compiló desde la distribución oficial en `/tmp`, con
`btree_gist`, y se inicializó un clúster nuevo accesible solo en localhost, puerto
55433, con credenciales aleatorias exclusivas de validación. No se modificaron
`.env`, servicios del sistema ni bases de datos del usuario.

| Comprobación | Resultado |
| --- | --- |
| Python 3.14.11; dependencias development + production | Instalación correcta. |
| `python -m pip check` | Correcto, sin requisitos incompatibles. |
| `python manage.py check --database default` | Correcto, cero incidencias. |
| `python manage.py migrate --noinput` | Todas las migraciones existentes aplicadas sobre PostgreSQL real. |
| `python manage.py migrate --check` | Correcto, sin migraciones pendientes. |
| `python manage.py makemigrations --check --dry-run` | Correcto, sin cambios de esquema. |
| `python manage.py test core apps.accounts --verbosity 2` | **20 pruebas existentes aprobadas** en PostgreSQL real; base de pruebas creada, migrada y eliminada por el runner. |
| Dominio aislado: `python -m unittest discover -s apps/reservations/tests -t . -v` | **83 pruebas aprobadas**, sin configurar Django ni utilizar base de datos. |
| Suite completa: `python manage.py test --verbosity 2` | **103 pruebas aprobadas**: 83 del dominio y 20 existentes, con PostgreSQL 17.12 real y cero fallos. |
| Extensión SQL | `btree_gist` instalada, versión **1.7**. |
| Producción: `check --deploy --fail-level WARNING` | Correcto con hosts de prueba y ambas opciones HSTS activadas explícitamente, igual que CI. |
| Frontend: `npm run lint` | Correcto. |
| Frontend: `npm test` | Correcto: cuatro archivos aprobados, cero fallos y cero omisiones; incluye comprobación de tipos. |
| Frontend: `npm run build` | Correcto; incluye `tsc -b` y compilación Vite. |
| Integridad del frontend | `git diff --exit-code HEAD -- frontend` correcto, sin cambios. |
| YAML de GitHub Actions y Compose | Ambos analizados correctamente. |
| Formato y enlaces | `git diff --check` y enlaces locales de toda la documentación modificada correctos. |

Las **83 pruebas de dominio** se distribuyen en cinco pruebas de contratos
físicos, 28 de disponibilidad y políticas aprobadas, cinco de contratos de
consulta, doce de configuración, 22 de calendario/zonas y once de escenarios y
paridad. Sus iteraciones y subcasos producen las comparaciones detalladas
anteriormente; las cifras de escenarios no se confunden con el número de
métodos informado por el runner. El frontend informa cuatro archivos de
pruebas, cada uno con sus grupos y aserciones internos.

La ejecución final aislada del dominio terminó en **26,953 segundos** y la suite
completa en **28,636 segundos**, sin fallos ni omisiones. Los tiempos se registran
como evidencia local, no como un objetivo de rendimiento. Tras las comprobaciones
se detuvo el clúster temporal y se eliminaron sus datos y credenciales; se
conservaron el runtime de revisión y los logs de resultados. El archivo `.env`
y el entorno `.venv` del usuario no se modificaron.

## Validación de la corrección de regresiones

La reproducción del estado `83be9d9` ejecutó 99 pruebas de dominio y terminó
con dos fallos de validación estructural y 18 errores por llamadas sin fecha.
La suite corregida conserva todos los escenarios anteriores y añade cuatro
métodos de prueba; las dos pruebas de configuraciones exclusivas de otoño
comprueban ahora su rechazo, conforme al contrato recurrente aprobado.

Se compiló Python **3.14.11** y PostgreSQL **17.12** en `/tmp`, con dependencias
fijadas y `btree_gist`. La suite Django utilizó un clúster nuevo, credenciales
aleatorias y un puerto local libre. Tras la ejecución se detuvo el servidor y
se eliminaron sus datos y credenciales. `.env` y `.venv` permanecen intactos.

| Comprobación de esta corrección | Resultado local |
| --- | --- |
| Dominio aislado, sin Django ni base de datos | **103 pruebas aprobadas**, cero fallos, errores u omisiones. |
| Suite completa Django con PostgreSQL real | **123 pruebas aprobadas**: 103 de dominio y las 20 existentes, cero fallos, errores u omisiones. |
| Dependencias, checks de Django, migraciones y ausencia de cambios de esquema | Correcto. |
| Producción: `check --deploy --fail-level WARNING` | Correcto con el mismo perfil HSTS de CI. |
| Frontend: lint, cuatro archivos de pruebas, tipos y build | Correcto; sin cambios en el frontend. |
| Integridad del alcance y `git diff --check` | Correcto; sin cambios de workflows, modelos, migraciones, ajustes o rutas. |

El dominio aislado terminó en **29,286 segundos** y la suite Django en
**24,908 segundos**. La verificación remota de los cuatro trabajos se consulta
en [CI de la rama de corrección](https://github.com/yoelvishernandez86-droid/restauranteAlfonso/actions?query=branch%3Afix%2Fstep-2.3-recurring-validation).

## Integración continua

El trabajo de frontend conserva instalación desde lock, lint, comprobación de
tipos, pruebas y build. El trabajo Django conserva PostgreSQL 17.12 real,
checks, migraciones y suite completa; se añade Node para las pruebas
diferenciales. El trabajo `reservation-domain` ejecuta la suite pura en
`ubuntu-24.04` y `windows-latest`, con Python 3.14.11, Node 22.22.2 y requisitos
fijados, sin configurar Django ni arrancar PostgreSQL.

La fuente de zonas del dominio se fija por el paquete leído directamente.
Además, `PYTHONTZPATH=''` evita que otras utilidades `zoneinfo` de las pruebas
seleccionen una base del sistema distinta. La ausencia de Node produce un fallo
explícito de paridad, sin omitir silenciosamente esa comprobación.

## Alcance y asuntos pendientes

El `.venv` local previo conserva un enlace a un runtime temporal eliminado del
paso 2.2. Para utilizarlo como entorno de desarrollo permanente hay que recrearlo
con una instalación propia de Python 3.14.11 siguiendo el
[README](../README.md#preparación-del-backend) y la
[guía del backend](backend-setup.md). La validación de esta entrega utilizó el
runtime aislado descrito arriba; esta condición del entorno local no afecta a
la implementación ni a los requisitos fijados del motor.

No se han creado modelos, migraciones, persistencia, endpoints de reservas,
transacciones de negocio ni conexión React/Django. La reconciliación del
borrador, contacto y código simulado siguen perteneciendo al frontend existente.
Las consultas del nuevo dominio no bloquean recursos ni prometen confirmación.
Los servicios posteriores deberán seleccionar compromisos activos, resolver
permisos, capturar el reloj definitivo, aplicar la transacción común y persistir
el resultado respetando las condiciones confirmadas.

Docker Compose no se ejecutó porque el equipo carece de Docker; se verificó
su YAML y se validó Django contra PostgreSQL 17.12 real. La validación inicial
no incluyó ejecución remota de GitHub Actions ni de la matriz Windows.
La concurrencia real de
reservas y la integridad transaccional se comprobarán con la persistencia del
paso 2.4 y la auditoría posterior, conforme a la arquitectura.

## Archivos de la entrega

- Seis módulos nuevos en `backend/apps/reservations/domain`: `__init__.py`,
  `configuration.py`, `types.py`, `assignment.py`, `dates.py` y `availability.py`.
- Ocho archivos nuevos en `backend/apps/reservations/tests`: paquete,
  `test_assignment_contracts.py`, `test_availability.py`,
  `test_availability_contracts.py`, `test_configuration.py`, `test_dates.py`,
  `test_parity.py` y el puente `ts_reference.ts`.
- Dos documentos nuevos: esta entrega y
  [reservation-engine-python.md](reservation-engine-python.md).
- Cuatro archivos actualizados: `README.md`, `docs/backend-setup.md`,
  `docs/backend-architecture.md` y `.github/workflows/ci.yml`.

Inventario: **16 archivos nuevos y cuatro modificados**. No se modificaron
archivos del frontend, requisitos, modelos, migraciones, ajustes o rutas del
backend.
