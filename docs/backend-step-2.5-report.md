# Informe de implementación — paso 2.5

Fecha: 27 de diciembre de 2026. Se implementa la API REST pública sobre el
motor del paso 2.3 y los servicios transaccionales del paso 2.4, siguiendo la
[arquitectura aprobada](backend-architecture.md). El contrato y los ejemplos
están en la [guía de API](reservation-api.md) y en
[OpenAPI 3.0.3](reservation-api.openapi.json).

## Endpoints entregados

| Endpoint | Comportamiento |
| --- | --- |
| `GET /api/v1/restaurant/configuration/` | Configuración activa real e inventario público; versión, revisión e instante. Inicializa sesión invitada y CSRF sin crear cuenta. |
| `GET /api/v1/availability/slots/` | Franjas por fecha y grupo con reglas del motor y compromisos reales. No ofrece intervalos fuera del rango UTC del ORM. |
| `GET /api/v1/availability/tables/` | Plano, asignación automática/solicitada y motivo, con preferencia automática o específica. |
| `POST /api/v1/reservations/` | Confirmación online por el único servicio `create_reservation`, después del commit; `Idempotency-Key` obligatorio. |
| `GET /api/health/` | Endpoint técnico conservado con su contrato previo. |

No se publican consultas individuales ni listados de reservas. La configuración
no expone autores, historial ni reglas internas de prioridad. La confirmación
devuelve exclusivamente UUID, código, estado original `confirmed`, grupo,
intervalo con offset, duración, mesas ordenadas, zona, configuración y revisión.

## Decisiones técnicas

- **Separación de responsabilidades.** Serializers validan formas/tipos y
  contacto; vistas adaptan HTTP; `public_services` coordina casos de uso;
  selectores leen PostgreSQL; el motor conserva las reglas físicas/temporales.
  El alta delega asignación, escritura, idempotencia y concurrencia al servicio
  existente. No hay una segunda implementación de esas reglas.
- **Snapshot de lectura.** Una transacción propia `REPEATABLE READ, READ ONLY`
  se establece antes de la primera lectura de negocio. Configuración, revisión,
  inventario, recursos y llegadas pertenecen a la misma fotografía. Se comparte
  una referencia temporal única, sin bloqueo común de escritura ni retenciones.
- **Recursos y llegadas independientes.** Se reutiliza el selector de bloques
  por solapamiento absoluto y las llegadas contadas por reserva, incluso si un
  bloque se ha liberado. No se filtran los recursos por igualdad de fecha civil.
- **Frontera UTC compartida.** La conversión exacta a `datetime` del paso 2.4
  pasa a `intervals.py` y se reutiliza sin modificarla. El nombre interno anterior
  se conserva como alias, por compatibilidad con los servicios/pruebas previos.
  Las franjas no representables son `unavailable`; consulta de mesas y alta
  devuelven `400 RESERVATION_INTERVAL_OUT_OF_RANGE`.
- **Commit real y resultado original.** Las vistas se excluyen de
  `ATOMIC_REQUESTS` y los casos de uso rechazan transacciones exteriores. Una
  confirmación se representa desde la fotografía devuelta por el servicio, sin
  consultas posteriores al ORM. Un reintento conserva el resultado original
  incluso tras reprogramar, cancelar o cambiar la configuración.
- **Identidad del servidor.** Solo se usa la sesión Django. Invitados disponen
  de un UUID aleatorio conservado en ella; autenticados usan el ámbito de usuario
  del servicio. No se aceptan titular, autor, origen, estado, permisos, reloj,
  capacidades ni asignaciones definitivas del navegador. Los empleados también
  siguen la política online por este endpoint.
- **CSRF completo.** La autenticación pública exige CSRF también para invitados,
  incluidos controles de origen y referente HTTPS. Configuración proporciona
  bootstrap y token; las protecciones de producción y la política global
  `IsAuthenticated` se conservan. Cada endpoint público declara `AllowAny`.
- **Contacto.** Se definen espacios ECMAScript y longitudes UTF-16, sin NFC/NFKC,
  conservando originales y límites técnicos previos de almacenamiento. NUL y
  surrogates aislados se rechazan. El teléfono normalizado comparte una única
  función entre validación pública y escrituras. No se altera información
  histórica ni se implementan perfiles.
- **Entradas y errores.** JSON UTF-8 acotado, rechazo de miembros duplicados en
  cualquier nivel, parámetros repetidos, campos desconocidos y coerciones. El
  sobre de errores incluye código y detalle por campo; conserva los motivos de
  negocio y distingue `400`, `403`, `409`, `429`, `500` y `503`. Los fallos
  inesperados/integridad no se convierten en conflictos normales. No se
  devuelven mensajes SQL, datos personales ni stack traces.
- **Límites configurables.** DRF limita lecturas por IP del par y altas por IP y
  usuario/sesión; no confía en XFF. La guía documenta caché compartida, limitación
  aproximada bajo concurrencia y requisitos de proxy para producción.

No hay nuevas dependencias de ejecución, migraciones, cambios en el frontend,
modificaciones de las reglas del motor ni cambios de sus pruebas existentes.
Se actualizan README y guías de arquitectura/entorno/persistencia para enlazar
la entrega y retirar afirmaciones obsoletas sobre ausencia de API.

## Validación ejecutada

Se compilaron Python **3.14.11** y PostgreSQL **17.12** en `/tmp`, y se reutilizaron
los paquetes ya instalados con los pins del proyecto: Django **5.2.20**, DRF
**3.18.3**, psycopg **3.3.11** y tzdata **2026.6**. Node.js fue **22.22.2**.
El clúster fue nuevo, con autenticación SCRAM, contraseña aleatoria efímera,
puerto **55435** y escucha exclusivamente en `127.0.0.1`. No se modificaron `.env`,
secretos, bases existentes ni servicios del sistema.

| Comprobación | Resultado |
| --- | --- |
| `python -m pip check` | Sin dependencias incompatibles. |
| `manage.py check --database default` | Sin incidencias. |
| Migración completa sobre base nueva | Correcta, incluidas extensión y restricciones/triggers existentes. |
| `manage.py migrate --check` | Sin migraciones pendientes. |
| `manage.py makemigrations --check --dry-run` | Sin cambios de modelos pendientes. |
| API específica, ejecución inicial completa tras corregir fixtures | **58 pruebas aprobadas**, cero fallos, errores u omisiones; 13,957 s. |
| Suite Django final, incluidas las dos regresiones añadidas en revisión | **257 pruebas aprobadas**, cero fallos, errores u omisiones; 57,028 s. |
| Composición de la suite final | **197 pruebas existentes + 60 nuevas de API**. |
| `check --deploy --fail-level WARNING`, con ambas opciones HSTS del perfil CI activadas | Sin incidencias. No constituye una decisión sobre el dominio real. |
| `npm test` | **4 archivos de pruebas aprobados**, cero fallos u omisiones. |
| `npm run lint` | Correcto. |
| `npm run build` | Tipos y compilación correctos. |
| OpenAPI | Documento validado con `openapi-spec-validator==0.7.2`, instalado solo en `/tmp`. |
| `git diff --check` | Correcto. |

Las pruebas nuevas usan `APIClient(enforce_csrf_checks=True)`, sesiones Django
reales y `TransactionTestCase`. Cubren configuración activa/cambios efectivos,
consultas, separación de sillas y cupo, multimesa, contactos originales y
normalizados, límites UTF-16 contrastados con Node/JavaScript, tipos estrictos,
Unicode inválido, fechas extremas, identidad invitada/autenticada y rechazo de
campos privilegiados, CSRF, límites de abuso y ausencia de consultas públicas de
reservas ajenas.

Las ocho pruebas concurrentes nuevas abren conexiones PostgreSQL independientes
con esperas acotadas. Comprueban altas incompatibles por mesa, sillas o llegadas;
altas compatibles; misma clave concurrente; y snapshots de mesas/franjas mientras
otro cliente confirma o cambia configuración e inventario. Verifican el estado
confirmado: reservas, bloques, asignaciones, sillas, eventos, idempotencia y
revisiones. Las barreras demuestran que los lectores no bloquean al escritor y
que sus resultados no mezclan las lecturas anteriores y posteriores al commit.

Las inyecciones de fallo al escribir asignaciones, eventos, idempotencia y al
confirmar la transacción comprueban rollback completo y reutilización posterior
de la clave. La regresión con `ATOMIC_REQUESTS=True` verifica que el adaptador no
aplaza el commit hasta después de generar una confirmación pública.

Los mensajes de error de aplicación que aparecen durante la suite corresponden
a fallos inyectados e inicialización ausente; las respuestas se comprueban sin
detalles internos. Ninguna prueba anterior se modifica ni se omite.

## Limitaciones y riesgos pendientes

1. **Despliegue de límites.** `LocMemCache` es por proceso. Varios workers requieren
   caché compartida; la guía ofrece DatabaseCache sin bibliotecas nuevas. El
   algoritmo DRF sigue siendo aproximado y necesita límites adicionales en el
   proxy/gateway para abuso/DoS y peticiones rechazadas antes del throttle.
2. **Confianza de proxy.** Se usa `REMOTE_ADDR`; no se confía automáticamente en
   cabeceras reenviadas. El despliegue debe definir su contrato de confianza,
   impedir acceso directo si procede y rechazar cabeceras de idempotencia
   duplicadas antes de perder esa información en WSGI/ASGI.
3. **Sesión invitada.** La recuperación idempotente requiere conservar la sesión
   original. Su pérdida o expiración no tiene todavía un flujo de recuperación.
   No se implementan retención/anonimización de datos ni purga de idempotencia.
4. **Entorno local previo.** El `.venv` existente tiene un enlace a un intérprete
   temporal eliminado de una etapa anterior. Se usó un runtime temporal sin
   alterar ese entorno. Para desarrollo habitual debe recrearse siguiendo la
   guía del backend; el código no depende de las rutas temporales de validación.
5. **Alcance de validación.** No se ejecutan despliegue, prueba de carga,
   Docker Compose, GitHub Actions remoto ni matriz Windows. Los límites de varios
   procesos se documentan, sin afirmar una prueba de despliegue distribuido.
6. **Etapas posteriores.** React sigue mostrando la demostración existente;
   integración, registro/acceso de clientes, paneles, API de personal,
   autoservicio, puntos y ocupación física continúan fuera de este paso.

Las instrucciones de inicio, integración futura, sesiones/CSRF, idempotencia,
contacto, códigos HTTP y requisitos operativos están en la guía enlazada. El
clúster temporal se detiene y se eliminan sus datos y credenciales al cerrar la
validación; se conservan runtimes y logs de comprobación en `/tmp`.
