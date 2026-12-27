# Restaurante Alfonso

Aplicación del Restaurante Alfonso, construida con React, TypeScript y Vite.
Actualmente ofrece inicio, carta y un asistente de reservas con cálculo local de
disponibilidad. El contacto y la confirmación web son una demostración: React
no guarda reservas ni envía datos al servidor. El paso 2.2 incorpora un
backend Django con Django REST Framework y PostgreSQL, un usuario personalizado
mínimo y un endpoint técnico de comprobación. El paso 2.3 incorpora el motor
Python puro de reservas, con equivalencia comprobada frente al motor TypeScript.
El paso 2.4 añade persistencia y servicios transaccionales internos en PostgreSQL,
con configuración versionada, historial e idempotencia. El paso 2.5 expone la API
pública de configuración, disponibilidad y alta, con sesión automática y CSRF
también para invitados. React conserva su motor
local hasta la etapa de integración; sus confirmaciones siguen siendo simuladas.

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
sesión/CSRF, idempotencia y límites de despliegue. El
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
pruebas. `npx tsc -b` comprueba los tres contextos TypeScript y `npm run build`
repite esa comprobación antes de empaquetar el cliente.

La aplicación de producción se genera en `frontend/dist`; `npm run preview`
permite servir esa compilación localmente. El arranque del frontend permanece
independiente del backend durante este paso.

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
credenciales ni detalles de conexión. Es un endpoint técnico público; el resto
de la API exige autenticación por defecto y todavía no hay endpoints de reservas.

Para detener PostgreSQL conservando los datos, usa `docker compose down` desde
`backend`. La configuración de producción y las comprobaciones adicionales se
explican en la [guía del backend](docs/backend-setup.md).

## Arranque y arquitectura del cliente

`frontend/index.html` contiene el punto de montaje `#root` y carga `src/main.tsx`.
Ese módulo importa fuentes, estilos globales e i18next y monta `App` dentro de
`StrictMode` y `BrowserRouter`. Los efectos con suscripciones y temporizadores
incluyen limpiezas para su desmontaje.

`App.tsx` declara las rutas `/`, `/carta` y `/reservas`, con `Header` y `Footer`
compartidos. También entrega la misma configuración a `Reservas` y `Footer`:
el horario mostrado y el utilizado por el formulario parten del mismo objeto.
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
| Reservas existentes | `mocks/reservations.ts` construye ocupaciones relativas a hoy y mañana; las consultas también admiten ocupaciones explícitas para pruebas. |
| Reglas e inventario | `reservationConfig.ts` reúne horarios, límites, sillas, mesas y prioridades. La fábrica combina valores; la fachada del servicio valida la configuración. |
| Cálculo físico | `tableAssignmentEngine.ts` busca agrupaciones de una zona a partir de mesas libres; no conoce fechas, React ni peticiones HTTP. |
| Disponibilidad temporal | `reservation.service.ts` convierte horas a instantes, detecta solapamientos, limita llegadas y sillas, y llama al motor físico. |
| Estado del formulario | `Reservas.tsx` coordina consultas y eventos; `reservationWizard.ts` concentra el borrador, los pasos, errores y fases visuales. |
| Servicios futuros | `api.ts` y los servicios de carta, reseñas y camareros son marcadores. Sus tipos, mocks y hooks asociados tampoco implementan acceso a datos. |
| Dominio Python | `backend/apps/reservations/domain` implementa configuración, asignación, fechas y disponibilidad con entradas explícitas e inmutables, sin ORM ni HTTP. |
| Servidor | Django y PostgreSQL con inventario versionado, reservas persistentes, exclusión GiST, eventos e idempotencia. API pública `/api/v1` de configuración, disponibilidad y confirmación; conserva `/api/health/`. El frontend todavía no la consume. |

El formulario avanza por comensales, fecha, hora, mesa y contacto. Al aceptar una
selección, el servicio reconcilia el borrador: descarta hora o mesa cuando ya no
encajan con los datos anteriores. El plano indica si cada mesa puede formar
parte de una asignación para todo el grupo, no solo si está desocupada.

Antes de confirmar, la página valida nombre, teléfono y observaciones y vuelve
a comprobar disponibilidad. `submitMockReservation` revalida la selección con
un instante nuevo y devuelve un código `ALF-SIM-…`; no valida el contacto por su
cuenta ni incorpora una ocupación nueva a los mocks. El bloqueo de doble envío
es local a esa interfaz, sin garantías de concurrencia entre clientes.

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
- `backend/requirements`: dependencias fijadas por entorno.
- `backend/apps/reservations/api`, `public_services.py` y `tests_api`: API pública,
  consultas PostgreSQL coherentes, confirmación y pruebas HTTP concurrentes.
- `backend/core/public_api.py`, `validators.py`: sesión/CSRF, errores, límites,
  parser estricto y validación de contacto compartida.
- `.github/workflows`: comprobaciones del frontend y del backend con PostgreSQL.

Los subpaquetes de carta, QR, reseñas y personal mantienen su estructura. Los
servicios de reservas y configuración comprueban permisos Django explícitos;
la API pública admite reservas online con o sin cuenta. Los paneles, el registro
y la conexión con React quedan para sus etapas posteriores.

## Configuración y contratos

- `frontend/tsconfig.json` es el proyecto solución de TypeScript y enlaza las
  configuraciones específicas del navegador, Node/Vite y pruebas.
- `frontend/tsconfig.app.json` comprueba el cliente con DOM y tipos de Vite;
  `frontend/tsconfig.node.json` comprueba la configuración de Vite en Node.
  `frontend/tsconfig.tests.json` sustituye `types` por Node, pero hereda la
  biblioteca DOM del contexto del cliente.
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
atómica; la futura integración React consumirá esa autoridad. Los contratos actuales y los
escenarios de prueba sirven para preparar ese trabajo. El paso 2.3 comprueba
asignaciones, rechazos, disponibilidad y fechas contra TypeScript con la
configuración original; prueba por separado las políticas nuevas aprobadas.
Las pruebas de Django comprueban arranque, PostgreSQL real, migraciones, usuario
activo, salud del servidor, persistencia, configuración e integridad concurrente.
El paso 2.5 añade pruebas HTTP con CSRF real, entradas estrictas, identidad de
sesión, idempotencia, rollback y snapshots de lectura bajo concurrencia.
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
incluye el paso **2.8: pruebas integrales y auditoría final**, que comprobará el
flujo completo, permisos, persistencia, concurrencia y preparación de despliegue
después de las entregas correspondientes.
