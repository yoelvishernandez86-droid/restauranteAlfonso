# Informe de implementación — paso 2.6

Fecha: 27 de diciembre de 2026. Se conecta el asistente React a Django REST
Framework y PostgreSQL según la [arquitectura aprobada](backend-architecture.md).
Las instrucciones operativas y las decisiones de recuperación se detallan en la
[guía de integración](frontend-backend-integration.md).

## Cambios entregados

- Cliente HTTP del mismo origen para configuración, franjas, mesas y alta.
  Centraliza cookies, CSRF, timeout, cancelación, validación de cuerpos y errores.
  DTO snake_case y adaptadores camelCase separados de los tipos históricos.
- Configuración pública compartida por App, Reservas y Footer, obtenida de
  PostgreSQL sin mezclar valores predeterminados ni reglas privadas del motor.
  Un fallo muestra error/reintento; inicio, carta y contacto siguen utilizables.
- Los cinco pasos conservan sus componentes, estilos, plano, navegación,
  animaciones y movimiento reducido. Las selecciones de hora y mesa proceden
  únicamente de respuestas remotas. La confirmación muestra el intervalo,
  duración, grupo, mesas, zona y código realmente confirmados por el servidor.
- El formulario y la intención pendiente viven en un flujo compartido en memoria
  que sobrevive a navegación SPA. La inicialización de sesión comparte una sola
  promesa, incluso con StrictMode. No hay registro, perfiles ni identidades
  generadas en el navegador; el único UUID del cliente identifica la intención.
- Consultas con generación de selección y AbortController. Se comprueba
  correspondencia completa de parámetros, configuración y revisión, y se
  descartan respuestas antiguas. La recuperación automática de un snapshot
  inconsistente es acotada; no se publican datos mezclados ni se generan bucles.
- Reconciliación de horas y preferencias que dejan de ser válidas, sin borrar
  contacto ni cambiar silenciosamente otra selección. Se conserva foco en
  transiciones y errores, y la confirmación queda visible en móvil.
- Idempotencia por intención con `crypto.randomUUID()`. Doble clic comparte el
  envío; timeout, desconexión, 5xx o respuesta ilegible conservan cuerpo y clave
  exactos. El intento incierto bloquea edición, nueva reserva y bootstrap de
  sesión hasta recuperarse o indicar que se contacte con el restaurante.
- Vite dirige `/api` a Django conservando Host y Origin, sin desactivar CSRF ni
  habilitar CORS. Target local configurable mediante `DJANGO_PROXY_TARGET`.
- Se retira de la ruta productiva el servicio simulado, los mocks y el motor de
  asignación TypeScript. Sus fuentes, fixtures, contratos y pruebas originales
  se conservan para la comparación con Python.
- CI incorpora navegador en escritorio/móvil y extremo a extremo con PostgreSQL
  temporal. Las nuevas capturas y trazas generadas quedan fuera de Git.

## Correcciones de contrato y continuidad de sesión

`Tables.assignment_reason` conserva los nueve códigos anteriores y ahora incluye
`null` explícitamente en su enum, además de `nullable: true`. Se añaden siete
pruebas de cuerpos reales de APIClient/PostgreSQL contra OpenAPI 3.0: asignación
correcta, rechazo específico, asignaciones nulas, configuración, franjas,
confirmación, validación, CSRF, conflictos y límites. Una prueba demuestra que
el esquema anterior rechazaba esa misma respuesta real con motivo nulo.

Se fija `openapi-schema-validator==0.6.3`, con dependencias transitivas también
fijadas en development, y se usa explícitamente `OAS30Validator`. No se añade
esa biblioteca a producción ni se descargan referencias remotas durante los
tests. Playwright **1.66.1** se fija como dependencia de desarrollo del frontend.

La revisión de idempotencia detectó dos transiciones de sesión que podían cambiar
el ámbito de un intento incierto sin que el cliente pudiera leer la cookie
HttpOnly. Se refuerza el adaptador HTTP del backend:

1. Crear una identidad invitada nueva rota CSRF. Si otra pestaña hace bootstrap
   después de perder la sesión original, el intento antiguo conserva su token y
   se rechaza antes de escribir en el ámbito nuevo. La misma sesión conserva el
   secreto en consultas posteriores.
2. Si una sesión todavía contiene identidad autenticada pero ya no puede resolver
   al usuario, el POST responde `403 SESSION_REQUIRED`; no cambia silenciosamente
   a un ámbito invitado. La prueba desactiva un usuario después de su commit y
   demuestra que el reintento no crea otra reserva.

Estos cambios usan las protecciones estándar de Django. No modifican campos del
contrato, reglas comerciales, asignación, protocolo de persistencia, permisos
globales, cookies de producción ni el servicio `create_reservation`.

## Pruebas y comprobaciones

Entorno local de validación: Python **3.14.11**, Django **5.2.20**, DRF **3.18.3**,
psycopg **3.3.11**, PostgreSQL **17.12**, tzdata **2026.6**, Node **22.22.2**,
Vite **8.4.1**, Playwright **1.66.1** y Chromium **161.0.8219.4**.
PostgreSQL escucha únicamente en `127.0.0.1:55436`, con credenciales aleatorias
efímeras y bases temporales. No se modifican `.env`, bases existentes ni datos
de producción. El entorno Python y las bibliotecas ausentes de Chromium se
preparan en `/tmp`, sin cambiar paquetes del sistema ni el `.venv` previo.

| Comprobación | Resultado |
| --- | --- |
| `npm test` | **6 archivos aprobados**: cuatro previos intactos y dos nuevos con **22 casos** de transporte/estado. Cero fallos u omisiones. |
| `npm run test:browser` | **28 recorridos aprobados**, 14 escenarios en escritorio y móvil, incluida selección nueva durante Retry-After; 31,0 s. |
| `manage.py test` | **266 pruebas aprobadas**, cero fallos, errores u omisiones; 57,342 s. Conserva las 257 anteriores y añade siete de contrato y dos de continuidad de sesión. |
| `manage.py test e2e.browser_scenarios` | **1 prueba orquestadora aprobada**, con **6 recorridos Playwright reales** y verificación final de PostgreSQL. |
| `npm run lint` | Correcto. |
| `npm run build` | Tipos de aplicación, servicios, pruebas y Playwright, más build de Vite correctos. |
| `manage.py check --database default` | Sin incidencias. |
| `manage.py makemigrations --check --dry-run` | Sin cambios pendientes. |
| `manage.py migrate --check` | Sin migraciones pendientes; no hay migraciones nuevas. |
| `check --deploy --fail-level WARNING`, con ambas opciones HSTS del perfil CI activadas | Sin incidencias; la decisión del dominio real sigue siendo del despliegue. |
| `python -m pip check` | Sin dependencias incompatibles. |
| OpenAPI | Estructura válida y cuerpos reales validados con el dialecto 3.0. |
| `git diff --check` y enlaces locales de documentación | Correctos. |

Las pruebas nuevas de frontend cubren bootstrap compartido, contratos y tipos
inválidos, CSRF, errores HTTP, cancelación y respuestas fuera de orden, cambios
rápidos de grupo/fecha, revisiones/configuraciones incompatibles, reconciliación,
conservación de contacto, doble clic, timeout real, 5xx, respuesta ilegible,
reintentos exactos, conflicto de idempotencia y espera Retry-After. Las fechas
civiles incluyen años 0001/9999 y días con DST. El navegador se prueba también
con un reloj deliberadamente situado en 2050: reserva la fecha de 2030 indicada
por el servidor, sin calcular disponibilidad con el reloj del dispositivo.

La suite de navegador verifica horario remoto compartido, límites configurables,
los cinco pasos, plano sin desbordamiento horizontal, foco, códigos confirmados,
errores de campos `notes/observations`, cambio de configuración, navegación
interna durante incertidumbre, sesión perdida y ausencia de fallback simulado.
Se inspeccionan capturas de escritorio y móvil.

La prueba completa usa LiveServerTestCase para crear la base `test_` de PostgreSQL,
levantar Django y Vite en puertos locales y ejecutar Chromium. Por cada tamaño:

- Completa una reserva desde la interfaz, comprueba CSRF/origen a través del
  proxy y consulta otra franja solapada para verificar las mesas comprometidas.
- Envía un POST real, espera el **201 después del commit**, corta su respuesta,
  navega a carta y vuelve; repetir cuerpo/clave recupera el mismo código sin
  crear otra reserva.
- Corta otra respuesta después del commit, pierde la sesión y hace bootstrap
  desde otra pestaña; el reintento queda bloqueado por CSRF, sin otra escritura.

El estado final real contiene **6 reservas, 6 bloques, 6 eventos y 6 registros
idempotentes**, con IDs únicos y un incremento de revisión de seis. Cuatro
recorridos muestran una confirmación visual recuperada/normal; en los otros dos
la interfaz conserva correctamente la incertidumbre al perder la sesión, aunque
el test conoce el commit que provocó. Se contrastan intervalos, códigos, mesas
en orden, origen online, ausencia de titular/autor invitado y teléfono normalizado.
No se evalúa únicamente el HTTP o la apariencia del DOM.

## Limitaciones pendientes

- El intento se conserva solo en memoria durante navegación SPA. Cerrar,
  recargar o reemplazar módulos pierde cuerpo y clave. No se almacenan datos
  personales en localStorage/sessionStorage/URL; ante una pérdida durante
  incertidumbre se debe contactar con el restaurante antes de otra reserva.
- Se prueba Chromium con escritorio y emulación móvil; no dispositivos físicos,
  Firefox, WebKit ni la matriz Windows local. CI se prepara, pero no se afirma
  una ejecución remota de GitHub Actions.
- No se realiza despliegue público, prueba de carga ni infraestructura de proxy,
  TLS o caché distribuida. Continúan los requisitos de producción del paso 2.5:
  confianza explícita del proxy, caché compartida para varios workers y límites
  adicionales de tráfico, ya que el throttle DRF es aproximado.
- El `.venv` previo conserva un enlace a un intérprete temporal desaparecido de
  una etapa anterior. No se altera; para desarrollo habitual debe recrearse con
  la guía de entorno y las dependencias development actualizadas. El código no
  depende de las rutas temporales utilizadas para validar esta entrega.
- No se implementan cuentas/perfiles como producto, paneles, API de personal,
  autoservicio, puntos ni ocupación física. Los datos de carta y la traducción
  parcial conservan su alcance anterior.

Al cerrar la validación se detienen los procesos y el clúster temporal, y se
eliminan datos PostgreSQL y credenciales efímeras. Se conservan herramientas y
logs de revisión en `/tmp`; los resultados de Playwright están en la carpeta
ignorada `frontend/test-results/`.
