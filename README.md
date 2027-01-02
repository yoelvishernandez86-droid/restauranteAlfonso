# Restaurante Alfonso

Aplicación del Restaurante Alfonso, construida con React, TypeScript y Vite.
Ofrece inicio, carta y un asistente de reservas reales conectado a Django y
PostgreSQL. El backend decide configuración, disponibilidad, asignación y
confirmación; el navegador presenta sus respuestas. El paso 2.2 incorpora un
backend Django con Django REST Framework y PostgreSQL, un usuario personalizado
mínimo y un endpoint técnico de comprobación. El paso 2.3 incorpora el motor
Python puro de reservas, con equivalencia comprobada frente al motor TypeScript.
El paso 2.4 añade persistencia y servicios transaccionales internos en PostgreSQL,
con configuración versionada, historial e idempotencia. El paso 2.5 expone la API
pública de configuración, disponibilidad y alta, con sesión automática y CSRF
también para invitados. El paso 2.6 conecta React, conserva el intento idempotente
durante la navegación y muestra únicamente confirmaciones persistidas. El motor
TypeScript queda como referencia histórica y comparativa, fuera del flujo real.
El paso 2.7 incorpora `/personal`: sesión Django, roles Camarero/Encargado,
agenda con actualización automática, altas telefónicas/manuales y gestión del
ciclo de vida con el mismo motor, historial y control de concurrencia.
El paso 2.8 verifica el conjunto, corrige la recuperación del modal y minimiza
identidades de clientes en la API operativa; incorpora auditoría de concurrencia
y mediciones reproducibles con histórico sintético.

La fase 3 añade `/mi-cuenta`: registro y email verificado, sesión, recuperación,
perfil, reservas propias y contador de ausencias derivado del histórico. `/personal`
utiliza una identidad institucional por tablet autorizada por el encargado;
`/encargado` conserva una sesión privada separada con histórico general, consulta
de clientes, correcciones justificadas y revocación de dispositivos. Se mantienen
las reservas anónimas y el motor de fase 2. La [arquitectura de identidades](docs/identities-and-permissions.md),
la [autenticación y correo](docs/accounts-authentication.md) y el
[informe de fase 3](docs/phase-3-report.md) describen instalación, decisiones y pruebas.

La fase 4 añade configuración general y avanzada en `/encargado`: horario común,
duración, antelación, franjas, límites, aforo, inventario de mesas mediante
formularios y reglas de asignación. Las propuestas se preparan y validan antes
de una activación confirmada y justificada, con control de concurrencia e
histórico; las reservas existentes conservan sus condiciones. La
[guía de configuración del encargado](docs/manager-configuration.md) documenta
el panel, la API privada, la migración y las pruebas de integración.

La fase 7 incorpora comentarios privados mediante un QR seguro y revocable.
El formulario `/comentarios` se abre desde el enlace del QR, sin enlaces en la
navegación habitual, y solo pide nombre y comentario. `/encargado` permite generar,
descargar, renovar y revocar el QR, además de leer y archivar los comentarios.
La [guía de comentarios por QR](docs/qr-reviews.md) documenta permisos, protección
contra spam, configuración, API y pruebas. No se publican comentarios automáticamente.

i18next ofrece español, inglés, alemán y francés para la navegación y las
secciones que consumen sus diccionarios. La carta, las reservas y el pie mantienen
textos propios en español, por lo que la traducción todavía es parcial.

Para empezar a mantener el proyecto, lee este recorrido y después la
[guía del motor de reservas](docs/reservation-engine.md), la
[arquitectura aprobada del backend](docs/backend-architecture.md) y la
[guía técnica del entorno Django](docs/backend-setup.md). El
[motor Python](docs/reservation-engine-python.md) documenta los contratos del
dominio y las diferencias aprobadas; el [informe del paso 2.3](docs/backend-step-2.3-report.md)
recoge su validación. La [guía de persistencia](docs/reservation-persistence.md)
describe los servicios e inicialización del paso 2.4 y su
[informe](docs/backend-step-2.4-report.md) registra las pruebas. La
[guía de API pública](docs/reservation-api.md), su
[contrato OpenAPI](docs/reservation-api.openapi.json) y el
[informe del paso 2.5](docs/backend-step-2.5-report.md) documentan los endpoints,
sesión/CSRF, idempotencia y límites de despliegue. La
[guía de integración](docs/frontend-backend-integration.md) explica el desarrollo
conjunto, el proxy y las pruebas de navegador; el
[informe del paso 2.6](docs/backend-step-2.6-report.md) recoge decisiones y resultados. La
[guía del personal](docs/staff-operations.md) explica roles, cuentas, agenda,
operaciones y recuperación; su [informe del paso 2.7](docs/backend-step-2.7-report.md)
registra correcciones y verificaciones. El
[informe final de la fase 2](docs/backend-step-2.8-report.md) reúne el estado de
2.1–2.8, las evidencias, el rendimiento y los requisitos de despliegue pendientes. El
[informe del paso 2.2](docs/backend-step-2.2-report.md) detalla archivos,
decisiones, pruebas ejecutadas y limitaciones del arranque técnico. El
[informe de documentación](docs/documentation-review.md) recoge el inventario,
las verificaciones y los problemas funcionales observados sin corregir.

## Requisitos

- Para las dependencias fijadas en el lock actual: Node.js 22 desde 22.13.0,
  o Node.js 24 o superior. La revisión se ha validado con Node.js 22.22.2.
- npm.
- Python 3.14.11 para el backend; las versiones fijadas y su justificación están en
  la [guía del backend](docs/backend-setup.md#versiones-y-reproducibilidad).
- PostgreSQL y Docker Compose v2 para el entorno local descrito aquí. En Windows
  puede utilizarse Docker Desktop con integración de WSL 2. También es posible
  configurar un servidor PostgreSQL equivalente mediante las mismas variables.

## Desarrollo y validación del frontend

Desde la carpeta `frontend`:

```bash
npm ci
npm run dev
npm run lint
npm test
npx tsc -b
npm run build
```

Las pruebas usan el runner integrado de Node.js y eliminan los tipos mediante
`--experimental-strip-types`. `npm test` comprueba primero los tipos de las
pruebas. `npx tsc -b` comprueba los contextos TypeScript y `npm run build`
repite esa comprobación antes de empaquetar el cliente.

La aplicación de producción se genera en `frontend/dist`; `npm run preview`
permite servir esa compilación localmente. Para reservas, levantar también Django
y PostgreSQL. Vite dirige `/api` a `http://127.0.0.1:8000` conservando Host y Origin;
la [guía de integración](docs/frontend-backend-integration.md) explica otros puertos
y el despliegue bajo el mismo origen. Las demás secciones funcionan aunque el
servicio de reservas no esté disponible.

## Preparación del backend

Los comandos siguientes parten de la raíz del repositorio. Usa el bloque
correspondiente a tu sistema y ejecuta los comandos posteriores desde `backend`.
Se utiliza el ejecutable del entorno virtual directamente; no hace falta activar
el entorno ni cambiar la política de ejecución de PowerShell.

### Linux y macOS

```bash
cd backend
python3.14 -m venv .venv
.venv/bin/python -m pip install -r requirements/development.txt
cp .env.example .env
.venv/bin/python -c "import secrets; print(secrets.token_urlsafe(64)); print(secrets.token_urlsafe(32))"
```

### Windows y PowerShell

```powershell
Set-Location backend
py -3.14 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements/development.txt
Copy-Item .env.example .env
.\.venv\Scripts\python.exe -c "import secrets; print(secrets.token_urlsafe(64)); print(secrets.token_urlsafe(32))"
```

La copia de `.env.example` corresponde a una instalación nueva. Si ya tienes un
`.env` configurado, conserva sus secretos y añade únicamente las variables que
falten. En el repositorio inicial puede existir un `.env` vacío que debe
completarse con el ejemplo. Comprueba con el ejecutable elegido y `--version`
que estás utilizando Python 3.14.11.

Edita `backend/.env`: asigna la primera cadena generada a `DJANGO_SECRET_KEY` y la
segunda a `POSTGRES_PASSWORD`. El ejemplo deja ambos valores vacíos para que cada
instalación use secretos propios. Revisa también `DJANGO_SETTINGS_MODULE`,
`DJANGO_DEBUG`, `DJANGO_ALLOWED_HOSTS`, `POSTGRES_DB`, `POSTGRES_USER`,
`POSTGRES_HOST` y `POSTGRES_PORT`. El ejemplo utiliza desarrollo local,
`127.0.0.1` y el puerto `5432`; no contiene credenciales de producción.
Los archivos `.env` y `.venv` están excluidos de Git. Las variables del proceso
tienen prioridad sobre el archivo `.env`.

### PostgreSQL, migraciones y servidor

Con Docker en ejecución, desde `backend`:

```bash
docker compose config --quiet
docker compose up -d --wait db
```

Compose publica PostgreSQL solo en `127.0.0.1` y conserva sus datos en un volumen
local. El nombre de usuario y contraseña de inicialización se aplican al crear
ese volumen por primera vez: editar `.env` después no cambia automáticamente
las credenciales de una base de datos ya inicializada.

En Linux o macOS:

```bash
.venv/bin/python manage.py check
.venv/bin/python manage.py migrate
.venv/bin/python manage.py initialize_restaurant
.venv/bin/python manage.py makemigrations --check --dry-run
.venv/bin/python manage.py test
.venv/bin/python manage.py runserver
```

En PowerShell:

```powershell
.\.venv\Scripts\python.exe manage.py check
.\.venv\Scripts\python.exe manage.py migrate
.\.venv\Scripts\python.exe manage.py initialize_restaurant
.\.venv\Scripts\python.exe manage.py makemigrations --check --dry-run
.\.venv\Scripts\python.exe manage.py test
.\.venv\Scripts\python.exe manage.py runserver
```

Las migraciones crean `accounts.User`, inventario, versiones, reservas,
recursos e historial, habilitan `btree_gist` y aplican las restricciones de
integridad. `initialize_restaurant` crea la fila estable del restaurante y activa
la configuración aprobada una sola vez; repetirlo conserva la versión activa.
El usuario PostgreSQL local necesita permiso para crear
la base de pruebas; en un servidor gestionado, un administrador debe preparar
también la extensión y los permisos necesarios. No existe alternativa automática
a SQLite. `manage.py test` utiliza una base PostgreSQL de pruebas separada.

En otra terminal, comprueba el servidor:

```bash
curl --fail http://127.0.0.1:8000/api/health/
```

En PowerShell:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/health/
```

Con PostgreSQL accesible responde `{"status":"ok","database":"ok"}`. Si la
comprobación de base de datos falla devuelve `503` con un mensaje genérico, sin
credenciales ni detalles de conexión. Es un endpoint técnico público; la API
mantiene autenticación por defecto y declara explícitamente las excepciones
públicas de reservas y preparación/acceso de sesión.

Para detener PostgreSQL conservando los datos, usa `docker compose down` desde
`backend`. La configuración de producción y las comprobaciones adicionales se
explican en la [guía del backend](docs/backend-setup.md).

## Arranque y arquitectura del cliente

`frontend/index.html` contiene el punto de montaje `#root` y carga `src/main.tsx`.
Ese módulo importa fuentes, estilos globales e i18next y monta `App` dentro de
`StrictMode` y `BrowserRouter`. Los efectos con suscripciones y temporizadores
incluyen limpiezas para su desmontaje.

`App.tsx` separa `/personal`, con estructura propia, de las rutas `/`, `/carta`
y `/reservas`, con `Header` y `Footer` compartidos. Los hooks públicos comparten configuración y estado de reservas:
el pie y el formulario usan la misma respuesta de PostgreSQL, sin valores mock.
`routes/AppRouter.tsx` sigue siendo un marcador; no organiza las rutas actuales.

Home compone Hero, AdelantoCarta, Ambiente, Islas, Bebidas y Cierre. Varias
secciones usan `useScrollReveal`: un `IntersectionObserver` activa una única vez
`data-visible` y los CSS Modules deciden cómo mostrar la animación. Los estilos
globales reúnen reset, tokens, tipografía y utilidades; cada componente importa
su módulo CSS para su presentación local.

`Header` mantiene la apertura del menú móvil y gestiona Escape, recorrido del
foco, bloqueo del desplazamiento e interacción con el contenido principal.
`LanguageSelector` cambia la instancia compartida de i18next; el detector usa
primero `localStorage` (`alfonso-language`) y después el idioma del navegador.
`context/LanguageContext.tsx` no implementa un proveedor propio.

## Datos y responsabilidades

| Área | Fuente y estado actual |
| --- | --- |
| Carta | Catálogo local dentro de `Carta.tsx`, con contratos de presentación en `carta.types.ts`. Los precios son textos, incluidos S/M e importes por persona. |
| Reservas existentes | Compromisos físicos y llegadas persistidos en PostgreSQL, consultados por Django. Los mocks TypeScript se conservan solo para pruebas históricas/comparativas. |
| Reglas e inventario | Configuración pública activa de `/api/v1/restaurant/configuration/`. Las prioridades permanecen en el servidor. |
| Cálculo físico y temporal | Motor Python, selectores y servicios transaccionales. El frontend consume franjas y asignaciones remotas sin otro cálculo de disponibilidad. |
| Referencia TypeScript | `reservationConfig.ts`, `tableAssignmentEngine.ts` y `reservation.service.ts` permanecen para pruebas comparativas; no se importan en el flujo productivo. |
| Estado del formulario | `reservationFlow.ts` conserva configuración, borrador e intento; `reservationWizard.ts` transforma pasos/animaciones y `Reservas.tsx` presenta los datos. |
| Transporte | `api.ts` y servicios de API: credenciales, CSRF, validación de respuestas y errores. `reviews-api.ts` conecta los comentarios privados por QR. Los servicios de carta y camareros siguen pendientes. |
| Dominio Python | `backend/apps/reservations/domain` implementa configuración, asignación, fechas y disponibilidad con entradas explícitas e inmutables, sin ORM ni HTTP. |
| Servidor | Django y PostgreSQL con inventario versionado, reservas persistentes, exclusión GiST, eventos e idempotencia. React consume `/api/v1`; se conserva `/api/health/`. |

El formulario avanza por comensales, fecha, hora, mesa y contacto. Al aceptar una
selección, el servicio reconcilia el borrador: descarta hora o mesa cuando ya no
encajan con los datos anteriores. El plano indica si cada mesa puede formar
parte de una asignación para todo el grupo, no solo si está desocupada.

Antes de confirmar, el formulario valida visualmente el contacto y exige una
consulta remota válida para la selección. El POST incluye versión esperada y
clave de idempotencia; el servicio vuelve a validar bajo bloqueo y responde tras
el commit. Un resultado incierto conserva cuerpo/clave en memoria y permite
repetir exactamente esa operación, sin iniciar otra reserva ni renovar la sesión.

Las fechas y horas del restaurante se interpretan en la zona configurada,
inicialmente `Atlantic/Canary`, y no en la zona del navegador. Los tiempos
inexistentes o ambiguos durante cambios estacionales no se pueden reservar.
La [guía del motor](docs/reservation-engine.md) detalla capacidades físicas,
prioridades, intervalos, contratos y alcance de las simulaciones.

## Estructura

- `frontend/src/pages`: inicio, carta y reserva multipaso.
- `frontend/src/components`: componentes compartidos y pasos de reserva.
- `frontend/src/hooks`: aparición al desplazarse y marcadores de hooks de datos.
- `frontend/src/services`: motor, configuración y disponibilidad de reservas,
  junto con marcadores de futuros servicios de datos.
- `frontend/src/mocks` y `frontend/src/types`: ocupaciones simuladas y contratos
  de reservas; los otros dominios mantienen archivos de estructura.
- `frontend/src/locales` y `frontend/src/i18n`: textos y configuración de
  idiomas.
- `frontend/src/styles`: estilos globales, tipografía, variables y utilidades.
- `frontend/src/assets`: imágenes, ilustraciones y otros recursos visuales.
- `frontend/tests`: suite nativa de Node y escenarios JSON de asignación.
- `docs`: motor, arquitectura aprobada, preparación del backend e informe
  histórico de revisión documental.
- `backend/config`: ajustes comunes, desarrollo y producción, rutas y entradas
  ASGI/WSGI.
- `backend/core`: comprobación técnica, extensión PostgreSQL y pruebas de
  infraestructura, junto con contexto de actor, errores y protocolo común de
  escritura de negocio.
- `backend/apps/accounts`: usuario mínimo basado en `AbstractUser` y su
  migración inicial.
- `backend/apps/reservations/domain`: motor Python físico y temporal puro.
- `backend/apps/reservations/tests`: reglas, garantías temporales y equivalencia
  con el motor TypeScript conservado.
- `backend/apps/reservations/tests_persistence`: servicios, integridad SQL y
  concurrencia mediante transacciones y conexiones PostgreSQL independientes.
- `backend/apps/reservations/{models,services,selectors}.py`: reservas,
  compromisos físicos, llegadas, revisiones, eventos e idempotencia.
- `backend/apps/tables`: identidades de mesas, configuración versionada,
  validación, activación e inicialización.
- `backend/apps/reviews`: acceso QR firmado y revocable, comentarios privados,
  validación, límites y gestión por el encargado.
- `backend/apps/qrcodes`: generación local del QR descargable en SVG.
- `backend/requirements`: dependencias fijadas por entorno.
- `backend/apps/reservations/api`, `public_services.py` y `tests_api`: API pública,
  consultas PostgreSQL coherentes, confirmación y pruebas HTTP concurrentes.
- `backend/core/public_api.py`, `validators.py`: sesión/CSRF, errores, límites,
  parser estricto y validación de contacto compartida.
- `.github/workflows`: comprobaciones del frontend y del backend con PostgreSQL.

El subpaquete de carta conserva su estructura pendiente. Los
servicios de reservas y configuración comprueban permisos Django explícitos;
la API pública admite reservas online con o sin cuenta. El panel del personal
reutiliza `accounts.User`, grupos y permisos Django; no hay credenciales
predeterminadas. Consulta la [preparación de cuentas del personal](docs/staff-operations.md#preparación-y-acceso).
El panel privado, las cuentas y el autoservicio conservan sus flujos existentes;
los comentarios por QR no requieren registro ni se vinculan a una cuenta.

## Configuración y contratos

- `frontend/tsconfig.json` es el proyecto solución de TypeScript y enlaza las
  configuraciones específicas del navegador, Node/Vite y pruebas.
- `frontend/tsconfig.app.json` comprueba el cliente con DOM y tipos de Vite;
  `frontend/tsconfig.node.json` comprueba la configuración de Vite en Node.
  `frontend/tsconfig.tests.json` sustituye `types` por Node, pero hereda la
  biblioteca DOM del contexto del cliente.
  `frontend/tsconfig.e2e.json` comprueba Playwright y sus callbacks de navegador.
- `frontend/package.json` declara scripts y dependencias del cliente; el test
  runner de Node se ejecuta con el runtime nativo y no requiere framework
  adicional.
- Los manifiestos JSON de idiomas contienen traducciones, mientras que los
  escenarios JSON de reservas se describen y verifican desde
  `frontend/tests/reservation.service.test.ts`, porque JSON estricto no admite
  comentarios.
- `backend/requirements/base.txt` fija las dependencias comunes; desarrollo y
  producción incluyen esa base. Los ajustes leen variables de entorno y
  mantienen `Atlantic/Canary` con fechas conscientes de zona horaria.

Los manifiestos JSON estrictos, las dependencias, los recursos visuales y los
artefactos compilados no llevan comentarios inline: su propósito se documenta
aquí y en los módulos que los consumen. Los `tsconfig*.json` usan JSONC, por lo
que explican en el propio archivo la separación de entornos.

## Qué comprueban las pruebas

La suite contrasta reglas, configuraciones alternativas, cambios de hora,
reconciliación y estado del asistente. Incluye 17 escenarios JSON, 1.320
comparaciones entre disponibilidad del plano y servicio, y 92.928 simulaciones
de un conjunto acotado de máscaras, grupos y preferencias. No recorre todos los
subconjuntos físicos posibles ni renderiza el navegador.

La API Django revalida entradas y confirma disponibilidad y escritura de forma
atómica; React consume esa autoridad. El paso 2.3 comprueba
asignaciones, rechazos, disponibilidad y fechas contra TypeScript con la
configuración original; prueba por separado las políticas nuevas aprobadas.
Las pruebas de Django comprueban arranque, PostgreSQL real, migraciones, usuario
activo, salud del servidor, persistencia, configuración e integridad concurrente.
El paso 2.5 añade pruebas HTTP con CSRF real, entradas estrictas, identidad de
sesión, idempotencia, rollback y snapshots de lectura bajo concurrencia.
El paso 2.6 añade pruebas de transporte/estado, respuestas reales contra OpenAPI
y Playwright en escritorio/móvil. `npm run test:browser` prueba la interfaz con
API controlada; `python manage.py test e2e.browser_scenarios`, desde `backend`,
reserva a través de React/Vite/Django y verifica PostgreSQL en una base `test_`
temporal, incluida la recuperación de una respuesta perdida después del commit.
La guía de persistencia explica los escenarios y la separación de llegadas y
recursos físicos. GitHub Actions
ejecuta esas comprobaciones con su propio servicio PostgreSQL y conserva lint,
pruebas y compilación del frontend. También ejecuta el dominio Python aislado en
Linux y Windows, con datos IANA fijados y Node para la comparación diferencial.

Desde `backend`, las pruebas puras se ejecutan sin configuración de Django ni
base de datos:

```bash
python -m unittest discover -s apps/reservations/tests -t . -v
```

Usa Python del entorno virtual preparado anteriormente. La equivalencia necesita
también el Node indicado en requisitos; el puente ejecuta el código TypeScript
original sin instalar dependencias del frontend.

La planificación de la [arquitectura](docs/backend-architecture.md#14-etapas-siguientes-propuestas)
se cierra con el [paso 2.8: pruebas integrales y auditoría final](docs/backend-step-2.8-report.md).
El informe recoge resultados, mediciones y condiciones de despliegue pendientes.
Las mediciones se reproducen con `python manage.py test --tag performance --verbosity 2`
desde `backend`, siempre en una base PostgreSQL de pruebas temporal.
