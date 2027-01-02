# Integración de reservas reales — paso 2.6

El asistente React de cinco pasos confirma reservas mediante la
[API pública](reservation-api.md) de Django y PostgreSQL. App, Reservas y Footer
comparten una única configuración pública remota. El motor TypeScript y los
mocks se conservan exclusivamente como referencia histórica y para las pruebas
comparativas del motor Python; no participan en el flujo productivo.
El paso 2.7 añade `/personal` con estructura y estado privados, documentados en
[operativa del personal](staff-operations.md). El sitio público conserva su flujo
y su intención idempotente; entrar en el panel no inicia el bootstrap público.

## Desarrollo conjunto

Preparar Python, Node y PostgreSQL según la [guía del backend](backend-setup.md).
En un entorno nuevo, crear/activar el entorno virtual y completar `backend/.env`
sin copiar secretos de producción. Desde `backend`:

```bash
python -m pip install -r requirements/development.txt
docker compose up -d --wait db
python manage.py migrate --noinput
python manage.py initialize_restaurant
python manage.py runserver 127.0.0.1:8000
```

En otra terminal, desde `frontend`:

```bash
npm ci
npm run dev
```

Abrir la URL que imprime Vite, normalmente `http://localhost:5173`, y acceder a
`/reservas`. El cliente usa rutas relativas `/api/v1/...`, `credentials:
same-origin` y JSON; no llama directamente a otro origen.

Si Django escucha en otro puerto, definir la variable del proceso antes de
arrancar Vite. En Linux/macOS, desde `frontend`:

```bash
DJANGO_PROXY_TARGET=http://127.0.0.1:8001 npm run dev
```

En PowerShell:

```powershell
$env:DJANGO_PROXY_TARGET = "http://127.0.0.1:8001"
npm run dev
```

No se necesita una URL absoluta pública ni una variable `VITE_...` en el cliente.
`DJANGO_PROXY_TARGET` se lee del entorno del proceso Vite; cambiarla requiere
reiniciar ese proceso. El puerto del navegador y el de Django pueden ser
distintos, porque Vite presenta `/api` bajo el mismo origen que React.

El proxy conserva **Host y Origin** (`changeOrigin: false`). Django compara el
origen real del navegador con el Host que recibió, incluido el puerto del
frontend. No se reescribe Origin, se desactiva CSRF ni se habilita CORS. Los hosts
locales admitidos siguen siendo `localhost` y `127.0.0.1`; usar otro nombre exige
configurarlo expresamente en `DJANGO_ALLOWED_HOSTS`, sin comodines generales.
La referencia de estas opciones está en la
[documentación de Vite](https://vite.dev/config/server-options#server-proxy).

Si PostgreSQL o Django no están disponibles, el pie indica «Horario no disponible»
y el formulario permite reintentar la configuración. Inicio, carta, teléfono,
dirección y navegación continúan utilizables. No se inventan horarios,
disponibilidad ni confirmaciones.

## Organización

| Archivo | Responsabilidad |
| --- | --- |
| `types/reservation-api.type.ts` | DTO HTTP en snake_case y modelos públicos camelCase. No contienen prioridades ni configuración privada del motor. |
| `services/api.ts` | Fetch relativo, cookies, CSRF, timeout, cancelación, validación de errores y Retry-After. |
| `services/reservation-api.ts` | Validación de cuerpos de respuesta y adaptación explícita de los cuatro endpoints. |
| `services/reservationFlow.ts` | Estado compartido en memoria, bootstrap único, consultas coherentes, reconciliación e intención idempotente. |
| `hooks/useReservations.ts` | Suscripción React compartida y estado de espera. |
| `hooks/useAvailability.ts` | Consultas por selección, actualización periódica y recuperación al volver a una pestaña visible. |
| `utils/publicReservationDate.ts` | Aritmética civil y presentación: sin configuración predeterminada, reloj de disponibilidad ni motor local. |
| `utils/reservationErrors.ts` | Mensajes públicos, validación visual y correspondencia `notes` → `observations`. |
| `pages/reservations/reservationWizard.ts` | Transiciones visuales y transformación del borrador; no decide disponibilidad. |

La suscripción usa snapshots estables con
[`useSyncExternalStore`](https://react.dev/reference/react/useSyncExternalStore).
El flujo es compartido por los componentes y sobrevive a navegación SPA. La
promesa de inicialización impide varios bootstrap simultáneos, también en el
montaje de comprobación de StrictMode. No hay un store de reservas ajenas ni
una nueva biblioteca de estado.

## Sesión y contacto

El GET de configuración inicializa la sesión invitada Django y devuelve el token
CSRF enmascarado. El navegador conserva las cookies; el cliente conserva el token
para `X-CSRFToken`. No se generan identidades de usuario/invitado en JavaScript.
Un usuario autenticado se identifica únicamente mediante su sesión Django.

Los campos de nombre y teléfono siguen siendo controlados por el borrador:
permiten introducir o corregir contacto sin cambiar identidad. Este es el punto
de integración para un futuro autocompletado autorizado; no se consulta ni crea
un perfil en esta entrega. Nombre, teléfono y notas originales se envían sin
recortar ni normalizar; la validación definitiva y la normalización separada
pertenecen al servidor. Las observaciones de la interfaz se envían como `notes`.

La validación visual comprueba nombre recortado de 2–80 unidades UTF-16,
teléfono internacional tras separadores y notas de hasta 500 unidades UTF-16.
Los límites técnicos, espacios ECMAScript y rechazo de Unicode no representable
se aplican definitivamente en el servidor como describe la guía de API. Los
errores de campos remotos vuelven al formulario; no se borra el contacto ante
conflictos de disponibilidad, configuración, sesión o infraestructura.

## Consultas coherentes y reloj

El calendario interpreta `calculated_at` del servidor en `time_zone` de la
configuración. El reloj civil del dispositivo no decide «hoy», disponibilidad
ni antelación mínima. Las utilidades públicas solo presentan fechas; el backend
resuelve instantes únicos, DST, cierre, duración y los extremos UTC representables.

El grupo y la fecha solicitan franjas. Hora, grupo y preferencia solicitan mesas.
Antes de usar una asignación se valida que la respuesta corresponda a esos
parámetros. Una mesa disponible puede integrar una agrupación para todo el
grupo, aunque no sea suficiente por sí sola. Seleccionar una mesa específica
espera su asignación remota antes de avanzar al contacto.

Las consultas llevan `AbortController` y una generación de selección. Una
respuesta de otra selección se descarta incluso si el transporte no respeta
la cancelación. Las consultas compuestas del frontend solo se publican cuando
sus respuestas comparten configuración y revisión. Una revisión inferior al
último resultado aceptado no reemplaza datos recientes. Una configuración nueva
provoca un único refresco y una nueva evaluación; los intentos de recuperación
automática son acotados, sin bucles de consulta bajo datos inestables.

Se comparte la consulta en vuelo y se reutiliza el último resultado de la misma
selección durante 30 segundos. Pasar de mesas a contacto no duplica esa consulta.
El formulario activo pide información nueva cada 60 segundos y al recuperar
visibilidad, salvo que haya una confirmación o un intento pendiente. No hay
polling de reservas cuando se navega a inicio/carta. Ante un error no se informa
que el restaurante está lleno: se presenta el fallo y una acción de reintento.

Cuando una hora deja de estar disponible se eliminan hora y preferencia y se
regresa a las horas, conservando fecha, grupo y contacto. Cuando solo falla la
preferencia se conserva la hora y se solicita otra elección de mesa. Un grupo
que ya no cumple los límites de una configuración nueva vuelve al primer paso.
No se elige automáticamente otra hora ni otra mesa específica. La asignación
automática solo se aplica cuando el usuario escoge esa opción.

`Retry-After` se respeta con una espera monotónica basada en `performance.now()`;
si la cabecera usa fecha HTTP se compara con Date del servidor. No depende de
`Date.now()` del dispositivo. No se envían nuevas consultas/altas durante esa
espera, aunque el usuario pulse reintentar.

## Confirmación e incertidumbre

Al confirmar una selección remota válida se construye un cuerpo exacto con fecha,
hora, grupo, preferencia, contacto, notas y versión esperada. Se genera una sola
clave `crypto.randomUUID()` para esa intención. El navegador nunca envía una
asignación definitiva ni identidad, origen, estado, permisos, reloj o capacidades.

El bloqueo síncrono del flujo comparte una única promesa de envío: un doble clic
no crea otra clave ni otro POST. Solo se muestra «Reserva confirmada» después de
recibir **201**, leer JSON y validar los datos. Código, grupo, intervalo, duración,
mesas y zona mostrados proceden de esa confirmación, aunque difieran de la
asignación consultada antes. El resultado recibe foco y queda visible en móvil.

| Resultado | Comportamiento |
| --- | --- |
| Rechazo estructurado `400/403/409/429` sin incertidumbre previa | Se informa el error, se conserva contacto y se permite corregir/revisar. Un cambio de configuración obtiene condiciones nuevas; nunca reenvía automáticamente el POST. |
| Timeout, pérdida de conexión, 5xx, respuesta ilegible o confirmación no válida | Se conserva cuerpo serializado, clave, token y zona de la intención. Se bloquea edición, cambio de selección y nueva reserva. Se ofrece «Repetir la misma solicitud». |
| Reintento de un resultado incierto | Envía exactamente el mismo cuerpo y clave. Ninguna consulta ni configuración posterior modifica esa intención. |
| Sesión/CSRF perdido o conflicto de idempotencia durante incertidumbre | Se bloquean nuevos intentos y bootstrap; se indica contactar con el restaurante. No se crea automáticamente otra sesión/reserva. |
| Rechazo durante un intento ya incierto | No se supone que deshaga un commit anterior; la incertidumbre se conserva hasta recuperar un 201 original. |

Durante una operación incierta no se consulta configuración: un bootstrap podría
crear una sesión diferente si la original se perdió y con ella otro ámbito de
idempotencia. La navegación interna conserva el intento y la acción de recuperación.
Un fallo CSRF/sesión definitivo antes de cualquier incertidumbre permite la acción
explícita «Actualizar sesión y disponibilidad», sin reenviar una reserva por sí sola.

Para cubrir un bootstrap desde otra pestaña tras perder la sesión, Django rota
CSRF al crear una identidad invitada nueva. El intento antiguo conserva su token
original y se rechaza antes de poder escribir en la sesión nueva. El bootstrap
de la misma sesión no rota el secreto. Hay pruebas HTTP y de navegador con commit
real para esta continuidad; no cambia el contrato de campos ni las reglas de negocio.
Una sesión que conserva identidad autenticada pero ya no puede resolver al
usuario también se rechaza: no se degrada silenciosamente a otro ámbito invitado.

El estado y los datos personales del intento se mantienen **solo en memoria**.
No se escriben en localStorage, sessionStorage ni URL. Recargar/cerrar la página,
reiniciar el navegador o reemplazar módulos durante desarrollo pierde el cuerpo
pendiente y su clave. Por eso el mensaje incierto indica no cerrar ni recargar:
si se pierde ese estado debe contactarse con el restaurante antes de hacer otra
reserva. No se implementa todavía recuperación por código, cuenta o teléfono.
Las cookies conservan la política y expiración Django; no son una garantía de
recuperación del cuerpo perdido. La navegación SPA sí conserva toda la intención.

## Contrato OpenAPI y pruebas

Se corrige `Tables.assignment_reason`: conserva los nueve códigos anteriores y
añade `null` explícito a `enum`, además de `nullable: true`. La forma de la API
no cambia. Las pruebas nuevas de Django validan cuerpos HTTP reales de
configuración, franjas, mesas, confirmación y errores contra ese documento,
incluyendo asignaciones nulas y no nulas. Una regresión demuestra que el contrato
anterior rechazaba la misma respuesta real con motivo nulo.

`openapi-schema-validator==0.6.3` se fija solo en requirements de desarrollo con
sus dependencias transitivas. Se selecciona explícitamente `OAS30Validator` y el
comprobador de formatos OAS 3.0; un validador JSON Schema genérico no representa
por sí solo `nullable` de OpenAPI 3.0. Las referencias usadas son internas al
documento, sin descargar esquemas remotos. La biblioteca y su clase de dialecto
se documentan en [PyPI](https://pypi.org/project/openapi-schema-validator/0.6.3/).
Producción no añade dependencias Python.

Desde `frontend`:

```bash
npm test
npm run lint
npm run build
npx playwright install chromium
npm run test:browser
```

Playwright está fijado como dependencia de desarrollo. `build` comprueba también
los tipos de las pruebas de navegador. `test:browser` arranca un Vite temporal en
`127.0.0.1:5174` y prueba el React real con API controlada en escritorio y móvil:
hooks, bootstrap StrictMode, revisiones/configuraciones, respuestas fuera de
orden, contacto, foco, reintentos, límites, errores y ausencia de simulación.

Para el recorrido completo, desde `backend`, con dependencias development,
PostgreSQL y Chromium preparados:

```bash
python manage.py test apps.reservations.tests_api.test_openapi --verbosity 2
python manage.py test --verbosity 2
python manage.py test e2e.browser_scenarios --verbosity 2
```

La suite `e2e.browser_scenarios` es explícita: Django crea **su base `test_` temporal**,
levanta LiveServer, inicia Vite en un puerto libre y ejecuta los recorridos
Playwright de escritorio/móvil. Incluye CSRF/origen a través del proxy, alta real,
consulta posterior de recursos y pérdida deliberada de la respuesta después de
un commit real. Luego comprueba en PostgreSQL las reservas, intervalos,
asignaciones, contactos normalizados, eventos, idempotencia y revisiones.
No configura endpoints de prueba ni escribe reservas en la base de desarrollo.
Los procesos y la base de pruebas se cierran al terminar.

Para reproducir solo los dos recorridos corregidos en fase 5:

```bash
python manage.py test e2e.browser_scenarios.RealOccupancyBrowserTests e2e.browser_scenarios.RealStaffBrowserTests --verbosity 2
```

El recorrido de ocupación espera el POST de prolongación y contrasta su recibo
con una lectura posterior del plano. El de personal utiliza el día y un reloj
fijo del servidor para que llegada y reservas previstas tengan intervalos
compatibles; verifica las respuestas HTTP además de los estados visibles y la
persistencia. Véanse [ocupación física](physical-occupancy.md) y
[operativa del personal](staff-operations.md#verificación).

Ejecutar `npm run test:browser` y la suite live de forma secuencial: ambas usan
`frontend/test-results/` y Playwright limpia ese directorio al iniciar cada
ejecución.

En Linux, si faltan bibliotecas del navegador, el entorno de pruebas debe preparar
las dependencias indicadas por `npx playwright install --with-deps chromium`.
GitHub Actions ejecuta esa preparación y ambas suites. Las capturas y trazas se
guardan en `frontend/test-results/` y no se versionan; contienen solo datos
ficticios de las pruebas. No se afirma una ejecución remota de CI o de Windows
a partir de las comprobaciones locales.

## Despliegue bajo el mismo origen

Servir el build estático y `/api` desde el mismo origen HTTPS. El proxy de Vite
es exclusivamente de desarrollo; `vite preview` no constituye el despliegue de
Django ni un proxy de producción. La infraestructura publicada debe dirigir
`/api` a Django, servir los assets y resolver las rutas SPA al documento de React.

Mantener los ajustes de producción de Django, cookies Secure/HttpOnly/SameSite,
CSRF, hosts explícitos y HSTS según el dominio. La terminación TLS y cualquier
cabecera reenviada requieren un contrato de confianza explícito; no se modifica
`SECURE_PROXY_SSL_HEADER` ni se confía en XFF automáticamente. Conservar Host y
Origin de forma verificable, aplicar límites de tráfico y, para varios workers,
la caché compartida descrita en la guía de API. Esta integración no despliega
la aplicación ni implementa registro, perfiles, autoservicio, puntos u
ocupación física.

## Auditoría de fase 2

El [paso 2.8](backend-step-2.8-report.md) amplía el recorrido real a diez altas
públicas: ocho anónimas y dos con una sesión Django de cliente existente. La
sesión se prepara solo en el orquestador de pruebas con la infraestructura
estándar de Django; no añade acceso alternativo ni registro de clientes al
producto. PostgreSQL verifica la titularidad además de las condiciones y recursos.
Las pruebas del modal comprueban cierre seguro, retirada de datos privados,
conservación de intención y reintento exacto; el conflicto idempotente bloquea
nuevas operaciones incluso después de comprobar o cerrar sesión.

## Integración de la fase 3

`/mi-cuenta` consume `/api/v1/accounts/`; los datos de contacto se precargan al
entrar en el último paso y pueden editarse sin escribir el perfil. El bootstrap
público precede a la consulta de sesión para conservar una sola sesión/CSRF.
`AccountFlow` conserva las intenciones inciertas y verifica identidad, revisión
y recibo. Los guardas compartidos impiden navegar hacia otra alta mientras existe
una operación incierta. Los formularios de autogestión consultan slots/mesas del
backend excluyendo solo la reserva propia; no incluyen otro motor.

`StaffFlow` y la agenda existente se reutilizan también en `/encargado` con
prefijo API y cookies independientes. Playwright añade `accounts.live.spec.ts`
al runner real Django/PostgreSQL existente; `manage.py test e2e.browser_scenarios`
ejecuta las tres suites reales. No cambia la arquitectura React/CSS Modules ni
se incorpora Tailwind. Ver [Identidades y permisos](identities-and-permissions.md).

## Comentarios QR de fase 7

`/comentarios` es una ruta independiente, sin enlaces en Header, Footer o la
navegación habitual. `ReviewFormFlow` canjea el token del fragmento por un formulario
firmado, conserva el envío incierto y respeta `Retry-After`. `ManagerReviews` usa
la sesión privada existente de `/encargado` y el permiso específico de comentarios.
La descarga SVG procede de Django; no se consulta un generador externo.

`reviews.browser.spec.ts` cubre escritorio, móvil y tablet.
`RealReviewsBrowserTests` añade el recorrido real a `e2e.browser_scenarios`, con
PostgreSQL temporal, descarga SVG y comprobación de privacidad, idempotencia,
gestión y revocación. En ese runner el origen del QR se ajusta al Vite temporal.
Véase la [guía de comentarios QR](qr-reviews.md).
