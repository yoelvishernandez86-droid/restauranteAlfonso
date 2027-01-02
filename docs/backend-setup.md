# Backend Django: entorno y decisiones técnicas

El backend utiliza la estructura existente `backend/config`, `backend/core` y
`backend/apps`. Incorpora Django, Django REST Framework (DRF), PostgreSQL,
usuario intercambiable mínimo y comprobación técnica. El paso 2.3 añade un
[motor Python puro](reservation-engine-python.md); el paso 2.4 incorpora
[persistencia y servicios transaccionales](reservation-persistence.md).
El paso 2.5 publica la [API de reservas](reservation-api.md), con
[OpenAPI](reservation-api.openapi.json), sesión automática y protección CSRF.
El paso 2.6 [conecta React con esa API](frontend-backend-integration.md), con proxy
del mismo origen y pruebas de extremo a extremo en PostgreSQL temporal. La
[arquitectura aprobada](backend-architecture.md) define las etapas posteriores;
el [README](../README.md#preparación-del-backend) contiene el recorrido de arranque
para Linux, macOS y Windows con PowerShell.

La fase 3 requiere aplicar las migraciones de cuentas/correcciones y configurar
el [correo y la cuenta privada del encargado](accounts-authentication.md).
El [modelo de identidades](identities-and-permissions.md) sustituye las antiguas
cuentas individuales de camareros por tablets autorizadas. El registro de
clientes y la autogestión ya están implementados; los apartados de fase 2
siguientes conservan su contexto técnico e histórico.

## Versiones y reproducibilidad

Selección revisada el 25 de diciembre de 2026:

| Componente | Versión fijada | Motivo |
| --- | --- | --- |
| Python | 3.14.11 | Rama estable con soporte y distribución para Windows. Django 5.2 incorpora compatibilidad con Python 3.14 desde 5.2.8. |
| Django | 5.2.20 LTS | Rama con soporte de seguridad hasta abril de 2028 y APIs suficientes para la arquitectura aprobada. |
| Django REST Framework | 3.18.3 | Versión estable compatible con Django 5.2 y Python 3.14. |
| PostgreSQL | 17.12 | Rama con soporte hasta noviembre de 2029, con rangos temporales, exclusión y extensión `btree_gist`. |
| psycopg y psycopg-binary | 3.3.11 | Controlador PostgreSQL 3; la distribución binaria simplifica instalación reproducible en Linux y Windows sin compilar libpq localmente. |
| python-dotenv | 1.2.4 | Lectura del archivo local `.env`, conservando prioridad de variables del proceso. |
| asgiref / sqlparse / tzdata | 3.14.0 / 0.6.1 / 2026.6 | Dependencias comunes fijadas, incluidos datos IANA disponibles también en Windows. |
| Waitress, solo producción | 3.0.2 | Servidor WSGI que funciona en Linux y Windows, separado del servidor de desarrollo de Django. |
| Segno | 1.6.6 | Generación local de QR en SVG; Python puro, sin Pillow ni servicios externos. |

Las políticas de soporte y compatibilidad se contrastan con
[Python](https://devguide.python.org/versions/),
[la publicación de Python 3.14.11](https://www.python.org/downloads/release/python-31411/),
[Django](https://www.djangoproject.com/download/),
[Django 5.2.8](https://docs.djangoproject.com/en/5.2/releases/5.2.8/),
[las notas de DRF](https://www.django-rest-framework.org/community/release-notes/) y
[PostgreSQL](https://www.postgresql.org/support/versioning/). Los pins del
controlador y herramientas se mantienen en los archivos de requisitos; las
distribuciones se pueden consultar en [PyPI psycopg](https://pypi.org/project/psycopg/3.3.11/),
[python-dotenv](https://pypi.org/project/python-dotenv/1.2.4/) y
[Waitress](https://pypi.org/project/waitress/3.0.2/).

`requirements/base.txt` fija las dependencias comunes y sus dependencias
transitivas. `development.txt` incluye esa base; las pruebas utilizan el runner
de Django, sin necesitar pytest. `production.txt` incluye la base y Waitress.
La imagen PostgreSQL de Compose y de CI utiliza el mismo número de versión.

La fase 7 añade `reviews.0001_initial`, el permiso `reviews.manage_reviews` para
`Encargado` y la generación QR en el paquete `qrcodes`. Aplicar las migraciones y
configurar `REVIEWS_FRONTEND_ORIGIN` antes de imprimir el QR. Las variables de
límites y el despliegue están en la [guía de comentarios QR](qr-reviews.md).
`backend/.python-version` registra el intérprete de referencia para herramientas
compatibles; el comando `python3.14` o el lanzador `py -3.14` deben resolver esa
versión al crear el entorno virtual.
La revisión de pins debe tratarse como un cambio explícito y volver a ejecutar
las comprobaciones de backend; fijar versiones no elimina la necesidad de
aplicar actualizaciones de seguridad.

## Variables de entorno y ajustes

El archivo de ejemplo es [backend/.env.example](../backend/.env.example).
Las variables vacías de secretos deben completarse antes de arrancar:

| Variable | Uso |
| --- | --- |
| `DJANGO_SETTINGS_MODULE` | Módulo de ajustes. `manage.py` elige desarrollo si no se proporciona otro; ASGI y WSGI eligen producción. |
| `DJANGO_SECRET_KEY` | Secreto de Django propio de cada instalación. Obligatorio; sin clave real de producción en Git ni valor alternativo compartido. |
| `DJANGO_DEBUG` | Depuración local. Producción exige desactivarla. |
| `DJANGO_ALLOWED_HOSTS` | Nombres permitidos, separados por comas. Producción requiere una lista explícita y rechaza el comodín global. |
| `DJANGO_HSTS_INCLUDE_SUBDOMAINS` | Solo producción; `False` por defecto. Activar tras comprobar HTTPS en todos los subdominios afectados. |
| `DJANGO_HSTS_PRELOAD` | Solo producción; `False` por defecto. Activar únicamente después de revisar los requisitos y consecuencias de la política de preload del dominio real. |
| `POSTGRES_DB` | Base de datos de la aplicación. |
| `POSTGRES_USER` | Usuario de conexión. |
| `POSTGRES_PASSWORD` | Contraseña local o secreto suministrado por el despliegue. |
| `POSTGRES_HOST` | Host PostgreSQL; el ejemplo usa `127.0.0.1` porque Django se ejecuta fuera de Docker. |
| `POSTGRES_PORT` | Puerto accesible desde Django y publicado en el entorno local; por defecto `5432`. |
| `POSTGRES_SSLMODE` | En producción, modo TLS de psycopg; `require` por defecto. El ejemplo sugiere `verify-full` cuando la infraestructura dispone de certificados y CA configurados. |

El archivo `.env` se lee desde `backend`, independientemente del directorio desde
el que se invoque Python. Sus valores no sustituyen variables ya definidas en el
proceso. Una terminal con variables antiguas puede, por tanto, prevalecer sobre
un `.env` recién editado. No se debe mostrar `.env` en logs o informes de error.

`base.py` concentra aplicaciones, middleware, motor PostgreSQL, configuración
DRF, `AUTH_USER_MODEL`, idioma y tiempo. `development.py` prepara ejecución
local; `production.py` exige secretos y hosts explícitos y configura redirección
HTTPS, HSTS, cookies seguras y protección de contenido. `TIME_ZONE` es
`Atlantic/Canary` y `USE_TZ` permanece habilitado. Esa zona pertenece al
restaurante, no a la zona horaria del equipo del desarrollador.

La lectura de `.env` se realiza antes de seleccionar los ajustes en `manage.py`,
ASGI y WSGI. Por eso un `DJANGO_SETTINGS_MODULE` explícito, incluso en el archivo,
prevalece sobre sus valores predeterminados. Al desplegar hay que seleccionar
producción expresamente si se conserva un `.env` procedente de desarrollo.

## PostgreSQL local y migraciones

Desde `backend`, con `.env` completado y Docker en marcha:

```bash
docker compose config --quiet
docker compose up -d --wait db
```

El servicio `db` tiene comprobación de salud y almacenamiento persistente local.
Solo publica el puerto en `127.0.0.1`; el servidor de desarrollo Django se conecta
mediante las variables anteriores. Si el puerto está ocupado, cambia
`POSTGRES_PORT` en `.env` y vuelve a arrancar el servicio.

No se ejecuta `startproject` ni se crea otro directorio de servidor. Desde el
entorno virtual y la carpeta `backend`, se aplican las migraciones versionadas:

```bash
python manage.py check
python manage.py migrate
python manage.py initialize_restaurant
python manage.py makemigrations --check --dry-run
python manage.py test
```

Estos comandos usan `python` del entorno virtual activado; el README muestra los
ejecutables completos para no depender de su activación en cada plataforma.
`migrate` aplica la migración inicial de `accounts.User`, las migraciones de
Django, inventario, versiones, reservas, recursos e historial. La extensión
`btree_gist` precede a la exclusión temporal de mesas. Los triggers preservan
versiones activadas e historial y comprueban la proyección al commit.
`initialize_restaurant` prepara la configuración aprobada de forma idempotente;
no importa los mocks ni sustituye una configuración activa posterior. PostgreSQL será la
única base soportada en esta etapa; no hay fallback a SQLite.

Las pruebas crean otra base PostgreSQL, ejecutan sus migraciones y la eliminan
al terminar. El usuario local/CI debe poder crear esa base. En producción, el
administrador puede separar el rol que aplica migraciones del rol de ejecución
y preparar `btree_gist` antes de migrar; no es necesario conceder privilegios
administrativos a la aplicación publicada.

Si cambias el usuario o contraseña de `.env` después de crear el volumen,
PostgreSQL conserva los valores iniciales hasta que se modifiquen en la base
de datos. `docker compose down` detiene el servicio conservando los datos. No
borres el volumen para resolver una conexión a una base con datos que deban
conservarse.

## Usuario y API técnica

`accounts.User` hereda de `AbstractUser` y se configura en `AUTH_USER_MODEL`
antes de las primeras migraciones. Desde el paso 2.7 existen los grupos
Camarero/Encargado y los permisos de operativa, histórico y configuración;
`is_staff` por sí solo no autoriza operaciones de negocio. El panel React
`/personal` usa la sesión estándar Django y comprueba permisos en el backend.
La [guía del personal](staff-operations.md) explica cómo preparar cuentas sin
contraseñas predeterminadas. La API online permite reservar con o sin una cuenta
existente. Registro de clientes, perfiles, autoservicio y recompensas permanecen
fuera de esta fase.

DRF utiliza autenticación de sesión y acceso autenticado por defecto. El paso 2.5
declara explícitamente los cuatro endpoints anónimos de configuración,
disponibilidad y alta bajo `/api/v1`; la [guía de API](reservation-api.md) explica
bootstrap de sesión, CSRF, límites configurables y caché compartida para varios
procesos. El endpoint técnico `GET /api/health/` realiza una
consulta PostgreSQL real:

| Resultado | Código | Cuerpo |
| --- | --- | --- |
| Aplicación y base accesibles | `200` | `{"status":"ok","database":"ok"}` |
| Comprobación de base fallida | `503` | `{"status":"unavailable","database":"unavailable"}` |

La respuesta técnica no incluye claves, nombres de usuario, cadena de conexión,
hosts privados, versión SQL ni detalle de la excepción. Su resultado no se debe
almacenar en caché. En producción, la misma política HTTPS se aplica también a
`/api/health/`: un chequeo por HTTP recibe redirección y el monitor debe usar
HTTPS. React consume los endpoints de negocio del paso 2.5; no utiliza el endpoint
de salud para decidir disponibilidad.

## Comprobaciones y CI

La suite comprueba arranque de Django y puntos de entrada, backend PostgreSQL
real, migraciones aplicadas, `btree_gist`, modelo de usuario intercambiable,
comportamiento del endpoint de salud y ausencia de filtración de detalles al
fallar la consulta. También verifica la política DRF predeterminada. Se ejecuta
con `python manage.py test`; no hace falta levantar `runserver` para las pruebas.

[GitHub Actions](../.github/workflows/ci.yml) prepara PostgreSQL como servicio
independiente, instala los requisitos fijados y ejecuta `check`, `migrate`,
`makemigrations --check --dry-run` y `test`. Las credenciales de ese servicio son
efímeras y exclusivas del trabajo CI. El job de frontend mantiene instalación
desde lock, lint, pruebas del motor y compilación con sus comprobaciones de tipos.

La comprobación adicional de producción en CI activa explícitamente ambas
opciones HSTS y usa `check --deploy --fail-level WARNING` para validar esa
configuración endurecida. Esto no toma una decisión sobre el dominio que se
desplegará ni oculta advertencias de la configuración predeterminada.

La existencia del workflow no equivale a una ejecución aprobada en GitHub. La
validación local y cualquier limitación del entorno deben constar en el informe
de entrega del paso 2.2, por separado de las verificaciones históricas del paso 1.

Desde el paso 2.3, el runner Django descubre también las pruebas puras del dominio.
Estas pueden ejecutarse por separado sin variables de Django ni PostgreSQL:

```bash
python -m unittest discover -s apps/reservations/tests -t . -v
```

Necesitan Python y los requisitos fijados, además de Node.js 22.22.2 para la
comparación con TypeScript. El puente usa el runtime nativo de Node; no importa
React ni requiere instalar `node_modules`. El job adicional `reservation-domain`
ejecuta estas pruebas en Linux y Windows. El dominio lee los recursos IANA del
paquete `tzdata==2026.6` directamente, evitando depender de `/usr/share/zoneinfo`
o de la base del sistema operativo. CI fija además `PYTHONTZPATH` vacío para
las utilidades de `zoneinfo` utilizadas fuera de ese cargador.

## Producción

Instala `requirements/production.txt` en un entorno virtual y proporciona las
variables del proceso o un archivo de entorno privado. Utiliza
`DJANGO_SETTINGS_MODULE=config.settings.production`, `DJANGO_DEBUG=False`,
una clave suficientemente larga y aleatoria y los hosts públicos concretos.
Los ajustes de producción no confían por defecto en cabeceras de proxy.

Antes de publicar, comprueba los ajustes y aplica migraciones con el rol
correspondiente. Desde un entorno virtual activado en Linux o macOS:

```bash
export DJANGO_SETTINGS_MODULE=config.settings.production
export DJANGO_DEBUG=False
export DJANGO_ALLOWED_HOSTS=alfonso.example
python manage.py check --deploy
python manage.py migrate --noinput
python -m pip check
```

Sustituye `alfonso.example` por el dominio real. Los demás secretos y datos de
PostgreSQL deben estar configurados previamente. La conexión de producción
exige TLS por defecto; un cambio de `POSTGRES_SSLMODE` debe responder a la
infraestructura elegida, sin desactivar esa protección de manera implícita.

HSTS está habilitado durante un año, pero la aplicación no extiende por defecto
esa política a subdominios ni añade el indicador preload. Con ambas desactivadas,
`check --deploy` muestra deliberadamente `security.W005` y `security.W021`.
No se silencian: requieren revisar el dominio real. Solo tras verificar HTTPS
en los subdominios y aprobar la política de preload se establecerán
`DJANGO_HSTS_INCLUDE_SUBDOMAINS=True` y `DJANGO_HSTS_PRELOAD=True`. Con esa
decisión aplicada se puede exigir `check --deploy --fail-level WARNING` como
comprobación estricta del despliegue.

La ejecución WSGI puede iniciarse, desde `backend`, con:

```bash
waitress-serve --listen=127.0.0.1:8000 config.wsgi:application
```

En PowerShell, si no has activado el entorno virtual:

```powershell
$env:DJANGO_SETTINGS_MODULE = "config.settings.production"
$env:DJANGO_DEBUG = "False"
$env:DJANGO_ALLOWED_HOSTS = "alfonso.example"
.\.venv\Scripts\python.exe manage.py check --deploy
.\.venv\Scripts\waitress-serve.exe --listen=127.0.0.1:8000 config.wsgi:application
```

El proceso WSGI no configura por sí solo certificados, proxy, DNS, archivos
estáticos o backups. Antes del despliegue real hay que definir la terminación
HTTPS y, si existe un proxy, su contrato de confianza con Django: no se deben
aceptar cabeceras reenviadas de orígenes arbitrarios. La redirección HTTPS
permanece activa en producción. `runserver` se utiliza únicamente en desarrollo.
La entrada ASGI queda operativa para futuros despliegues con un servidor ASGI
elegido y fijado en su etapa correspondiente; Waitress utiliza WSGI.

## Continuación del proyecto

El paso 2.3 implementa el motor puro y sus contratos en Python, sin cambiar el
motor TypeScript. El paso 2.4 implementa inventario, versiones, reservas,
recursos, historial y transacciones. Su [guía](reservation-persistence.md)
describe los contratos internos y la inicialización, y su
[informe](backend-step-2.4-report.md) recoge los resultados de PostgreSQL real.
El paso 2.5 añade la [API pública](reservation-api.md), sin nuevas dependencias ni
migraciones; `manage.py test` descubre también sus pruebas HTTP con PostgreSQL.
El paso 2.6 incorpora la [integración React/Django](frontend-backend-integration.md),
validación de respuestas contra OpenAPI y navegador real. Desarrollo necesita los
requisitos development actualizados, que fijan el validador OAS 3.0; producción
conserva sus dependencias. Las ocupaciones se realizarán en su etapa aprobada.
El [paso 2.8](backend-step-2.8-report.md) cierra la revisión integral del motor,
los flujos públicos y del personal, la concurrencia y el rendimiento. No añade
los módulos de fases posteriores ni equivale a certificar un despliegue real.
