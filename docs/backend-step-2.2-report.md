# Informe de implementación del paso 2.2

Fecha: 25 de diciembre de 2026. Base del repositorio: `e961c4c`.
La referencia de diseño es la [arquitectura aprobada](backend-architecture.md).

El backend ya arranca sobre la estructura existente y utiliza Django REST
Framework y PostgreSQL real. El usuario personalizado y sus primeras migraciones
están implementados; `/api/health/` verifica una consulta SQL sin exponer datos
privados. El motor TypeScript y todo el frontend mantienen sus archivos y su
comportamiento. No se han creado entidades ni endpoints de reservas, mesas,
ocupaciones, paneles o registro de clientes.

## Decisiones técnicas

- Python **3.14.11**, Django **5.2.20 LTS**, DRF **3.18.3** y PostgreSQL **17.12**.
  La rama LTS y la compatibilidad con Python 3.14 permiten mantener el backend
  sin adelantar versiones mayores. Las fuentes y periodos de soporte están en
  la [guía del entorno](backend-setup.md#versiones-y-reproducibilidad).
- psycopg y psycopg-binary **3.3.11**, python-dotenv **1.2.4**, asgiref **3.14.0**,
  sqlparse **0.6.1** y tzdata **2026.6**, con versiones directas y transitivas
  fijadas. Los requisitos de desarrollo y producción incluyen la misma base;
  producción añade Waitress **3.0.2**, compatible con Windows y Linux.
- Se activaron `manage.py`, los ajustes por entorno, las rutas y las entradas
  ASGI/WSGI existentes. `Atlantic/Canary` y `USE_TZ=True` forman parte de la
  configuración común. PostgreSQL es obligatorio; no existe fallback SQLite.
- `.env` se carga desde una ruta fija antes de elegir settings y no sustituye
  variables del proceso. El ejemplo deja secretos vacíos; el archivo local
  existente no se modificó ni se incorporó a Git.
- `accounts.User(AbstractUser)` se configuró en `AUTH_USER_MODEL` y se generó
  `accounts.0001_initial` antes de la primera ejecución de `migrate`.
  Los grupos estándar permiten ampliar los roles cuando corresponda; no se
  implementaron roles operativos o flujos de registro por adelantado.
- `core.0001_enable_btree_gist` habilita la extensión de infraestructura. Se
  verificó disponibilidad en `pg_available_extensions` e instalación en
  `pg_extension`, con versión **1.7** en PostgreSQL 17.12.
- DRF exige sesión autenticada por defecto. Salud es la excepción pública
  explícita, con `SELECT 1`, respuesta genérica `200`/`503` y `Cache-Control:
  no-store`; no consulta identidades ni devuelve información de conexión.
- Producción rechaza depuración, secreto ausente/débil y hosts vacíos o `*`;
  configura cookies seguras, HTTPS y TLS para PostgreSQL. HSTS para subdominios
  y preload requieren activación explícita después de revisar el dominio real.
- CI conserva comprobaciones del frontend y añade un trabajo independiente con
  PostgreSQL 17.12, migraciones, pruebas y comprobación estricta de producción.
  Se incorporó la etapa **2.8 de pruebas integrales y auditoría final** al plan.

## Validación ejecutada

El equipo no dispone de Docker ni PostgreSQL preinstalado. Para comprobar el
backend se preparó un runtime temporal de Python **3.14.11** y PostgreSQL
**17.12** en `/tmp`, y un entorno virtual ignorado en `backend/.venv`. El clúster
se inicializó vacío con credenciales aleatorias exclusivas de validación y
escuchó únicamente en localhost. No se usaron bases o credenciales existentes.

| Comprobación | Resultado |
| --- | --- |
| Instalación de development y production, más `python -m pip check` | Correcta; sin requisitos incompatibles. |
| `python manage.py check` | Correcta, cero incidencias. |
| `python manage.py makemigrations accounts --noinput` | Genera la migración inicial del usuario antes de migrar. |
| `python manage.py migrate --noinput` | Todas las migraciones aplicadas sobre PostgreSQL real. |
| `python manage.py makemigrations --check --dry-run` | Correcta; no se detectan cambios pendientes. |
| `python manage.py check --database default` | Correcta. |
| `python manage.py migrate --check` | Correcta; sin migraciones pendientes. |
| `python manage.py test --verbosity 2` | **20 pruebas aprobadas**, cero fallos; el runner crea, migra y elimina una base PostgreSQL de pruebas separada. |
| Modelo y esquema | Usuario intercambiable activo, persistencia, contraseña protegida, privilegios predeterminados y migraciones coherentes verificados. |
| Extensión SQL | `btree_gist` disponible e instalada, versión 1.7. |
| Waitress mediante HTTP real | `/api/health/` devuelve `200` y cuerpo esperado con PostgreSQL accesible. |
| Waitress con conexión PostgreSQL deliberadamente inaccesible | `/api/health/` devuelve `503`, cuerpo genérico y `no-store`, sin datos sensibles. |
| Producción: `check --deploy --fail-level WARNING` | Correcta con hosts/secretos de prueba y ambas opciones HSTS activadas explícitamente, igual que el perfil de CI. Cero avisos y cero comprobaciones silenciadas. |
| Frontend: `npm run lint` | Correcta. |
| Frontend: `npm test` | Correcta, incluyendo comprobación de tipos; cuatro archivos de pruebas informados por el runner. |
| Frontend: `npm run build` | Correcta; incluye `tsc -b` y compilación Vite. |
| Integridad del paso 1 | `git diff --exit-code HEAD -- frontend` sin cambios. |
| Compose y GitHub Actions | Ambos archivos YAML analizados correctamente. |
| Formato y enlaces | `git diff --check` y revisión de enlaces locales correctos. |

Las pruebas Django incluyen escenarios de conexión y migraciones reales,
arranque ASGI/WSGI, salud y errores sanitizados, permisos de sesión y seis pruebas
sin base de datos para los ajustes y la precedencia de entorno. La cifra de
pruebas del motor TypeScript no se confunde con los resultados informados por
el runner: el inventario histórico sigue descrito en la documentación del paso 1.

## Limitaciones y asuntos pendientes

- **Docker Compose no se ejecutó**, porque este entorno no tiene Docker ni su
  daemon. Se preparó el archivo y se validó su YAML; la conexión y todas las
  comprobaciones Django se ejecutaron contra PostgreSQL 17.12 real, sin sustituirlo
  por SQLite. La puesta en marcha del contenedor queda para un equipo con Docker.
- **GitHub Actions no se ejecutó remotamente**: el workflow se activará al hacer
  push o abrir una pull request. La validación local no se presenta como un run
  aprobado en GitHub.
- Las instrucciones PowerShell se documentaron, pero no se ejecutaron en Windows
  desde este entorno Linux.
- El despliegue productivo, certificados, dominio, proxy, permisos SQL definitivos
  y backups no forman parte del paso 2.2. Los avisos HSTS `W005/W021` permanecen
  visibles con las opciones de subdominios/preload desactivadas por defecto;
  su revisión está explicada en la guía. No se desactivaron comprobaciones para
  ocultarlos.
- El runtime de validación en `/tmp` no es una instalación permanente de Python.
  Para preparar una instalación propia se deben seguir los pasos del README.
  Los servidores HTTP y el clúster PostgreSQL de validación se han detenido;
  el clúster y sus credenciales temporales se han eliminado.

## Archivos creados

- [.github/workflows/ci.yml](../.github/workflows/ci.yml)
- [backend/.env.example](../backend/.env.example)
- [backend/.python-version](../backend/.python-version)
- [backend/apps/accounts/admin.py](../backend/apps/accounts/admin.py)
- [backend/apps/accounts/apps.py](../backend/apps/accounts/apps.py)
- [backend/apps/accounts/migrations/0001_initial.py](../backend/apps/accounts/migrations/0001_initial.py)
- [backend/apps/accounts/migrations/__init__.py](../backend/apps/accounts/migrations/__init__.py)
- [backend/apps/accounts/models.py](../backend/apps/accounts/models.py)
- [backend/apps/accounts/tests.py](../backend/apps/accounts/tests.py)
- [backend/compose.yaml](../backend/compose.yaml)
- [backend/config/env.py](../backend/config/env.py)
- [backend/core/apps.py](../backend/core/apps.py)
- [backend/core/health.py](../backend/core/health.py)
- [backend/core/migrations/0001_enable_btree_gist.py](../backend/core/migrations/0001_enable_btree_gist.py)
- [backend/core/migrations/__init__.py](../backend/core/migrations/__init__.py)
- [backend/core/tests/__init__.py](../backend/core/tests/__init__.py)
- [backend/core/tests/test_bootstrap.py](../backend/core/tests/test_bootstrap.py)
- [backend/core/tests/test_health.py](../backend/core/tests/test_health.py)
- [backend/core/tests/test_settings.py](../backend/core/tests/test_settings.py)
- [docs/backend-setup.md](../docs/backend-setup.md)
- [docs/backend-step-2.2-report.md](../docs/backend-step-2.2-report.md)

## Archivos modificados

- [README.md](../README.md)
- [backend/apps/__init__.py](../backend/apps/__init__.py)
- [backend/apps/accounts/__init__.py](../backend/apps/accounts/__init__.py)
- [backend/config/__init__.py](../backend/config/__init__.py)
- [backend/config/asgi.py](../backend/config/asgi.py)
- [backend/config/settings/__init__.py](../backend/config/settings/__init__.py)
- [backend/config/settings/base.py](../backend/config/settings/base.py)
- [backend/config/settings/development.py](../backend/config/settings/development.py)
- [backend/config/settings/production.py](../backend/config/settings/production.py)
- [backend/config/urls.py](../backend/config/urls.py)
- [backend/config/wsgi.py](../backend/config/wsgi.py)
- [backend/core/__init__.py](../backend/core/__init__.py)
- [backend/core/permissions.py](../backend/core/permissions.py)
- [backend/manage.py](../backend/manage.py)
- [backend/requirements/base.txt](../backend/requirements/base.txt)
- [backend/requirements/development.txt](../backend/requirements/development.txt)
- [backend/requirements/production.txt](../backend/requirements/production.txt)
- [docs/backend-architecture.md](../docs/backend-architecture.md)

Inventario: **21 archivos nuevos y 18 modificados**. No se editaron archivos del frontend, su lock o sus pruebas.
