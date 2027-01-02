# Fase 7: comentarios privados mediante QR

El restaurante recibe comentarios propios sin exigir una cuenta. El formulario
pide únicamente nombre y comentario y no aparece en la navegación habitual.
El acceso se entrega mediante un QR gestionado en `/encargado`. Los comentarios
se conservan privados en Django/PostgreSQL; ningún estado los publica.

## Uso del encargado

La sesión administrativa conserva sus cookies separadas de las de clientes y
tablets. Se requiere identidad `manager` y el permiso `reviews.manage_reviews`.
La migración concede ese permiso al grupo `Encargado`; no lo concede a
`Camarero`, a clientes ni a dispositivos institucionales.

1. Abrir `/encargado` e iniciar sesión con la cuenta personal.
2. Pulsar **Consultar comentarios y QR**. La consulta no genera códigos.
3. Pulsar **Generar QR** para crear el primer acceso. El panel muestra su enlace
   y permite **Descargar QR** como SVG, apto para impresión sin perder calidad.
4. **Renovar QR** requiere confirmación e invalida el enlace anterior, los QR
   impresos y los formularios ya abiertos. Es necesario distribuir el nuevo QR.
5. **Revocar QR** desactiva el acceso sin borrar comentarios. Una renovación
   posterior crea otro enlace; nunca reactiva el antiguo.

Los comentarios se ordenan del más reciente al más antiguo, en páginas de 25.
Los filtros permiten consultar nuevos, leídos, archivados o todos. Se puede
marcar como leído, archivar y recuperar un comentario archivado. El nombre,
texto y fecha originales se conservan; no se editan ni publican desde este panel.
La fecha se presenta en hora de Canarias. Los cambios usan revisión esperada
para impedir que una sesión sobrescriba decisiones de otra.

## Formulario y persistencia

El enlace tiene la forma `/comentarios#token=…`. El fragmento no se envía al
servidor frontal en la petición de la página ni como parte de `Referer`. No se
incluye el token en consultas GET ni se guarda en `localStorage` o `sessionStorage`.
La página no incluye cabecera, pie ni enlaces de la navegación habitual y añade
`noindex`, `nofollow` y política de referencia `no-referrer`.

El navegador prepara una sesión Django anónima y CSRF, y canjea el token por
POST. El servidor emite un formulario firmado, vinculado a esa sesión y al QR
actual, con validez de 30 minutos. No se piden email, teléfono, contraseña,
puntuación ni datos de reserva, ni se crea o vincula una cuenta de cliente.

El nombre debe tener entre 2 y 80 caracteres y el comentario entre 5 y 2000,
después de quitar espacios exteriores. Se conserva Unicode y el comentario
admite saltos de línea. Se rechazan tipos incorrectos, campos desconocidos,
controles no válidos y Unicode no representable. El contenido se representa
como texto escapado por React; no se interpreta HTML.

`Review` guarda nombre, comentario, fecha de creación del servidor, estado
privado, revisión y datos técnicos mínimos de recepción: identificador único
del formulario, huella de sesión y versión del QR. La última gestión registra
encargado y fecha. No se persiste la dirección IP del visitante.

Cada formulario admite un único contenido. Ante una respuesta perdida después
del commit, el navegador conserva el cuerpo y ofrece comprobar el mismo envío.
Mientras el QR y el formulario sigan vigentes, la repetición devuelve el recibo
original y no crea otra fila. La revocación y la caducidad también impiden recuperar
un recibo mediante el formulario anterior. El panel y la
recepción reutilizan el bloqueo transaccional del restaurante, sin modificar
la disponibilidad, las reservas ni sus revisiones.

## Seguridad y protección contra spam

- El QR utiliza 32 bytes aleatorios generados con `secrets` y una firma de Django.
  La semilla almacenada en PostgreSQL no basta para construir un enlace válido.
  Generar o renovar requiere permiso y revisión; no existe generación pública.
- CSRF se exige también a invitados. El token QR concede acceso al formulario;
  no sustituye la sesión, CSRF ni los permisos del encargado.
- La espera mínima de dos segundos se valida en el servidor. Un campo trampa
  oculto debe permanecer vacío. La misma sesión debe esperar 30 segundos entre
  comentarios nuevos; los reintentos del mismo envío recuperan su recibo.
- Los límites por defecto son 30 accesos/minuto por IP, 60 intentos de envío/hora
  por IP y 3 intentos/hora por sesión. Los intentos fallidos y reintentos también
  consumen el límite aproximado de solicitudes.
- Las respuestas `429` incluyen `Retry-After`, respetado por la interfaz. Se
  utiliza la dirección real del par, sin confiar automáticamente en cabeceras
  reenviadas. Los límites DRF usan la caché configurada; varios workers requieren
  una caché compartida y límites adicionales en el proxy de confianza, igual que
  la [API de reservas](reservation-api.md).
- La vigencia del QR se comprueba de nuevo dentro de la transacción de envío.
  Una revocación y una recepción concurrentes se ordenan por el mismo bloqueo:
  se conserva un comentario confirmado antes de revocar y se rechaza uno posterior.
- No existe API pública de listado o detalle de comentarios. Conocer un ID de
  comentario no permite consultarlo. Las lecturas administrativas y SVG llevan
  `Cache-Control: no-store`; el SVG se genera localmente con Segno 1.6.6.

## Instalación y configuración

Desde `backend`, con el entorno PostgreSQL habitual:

```bash
.venv/bin/python -m pip install -r requirements/development.txt
.venv/bin/python manage.py migrate --noinput
.venv/bin/python manage.py check --database default
```

La migración `reviews.0001_initial` crea QR y comentarios y amplía el permiso del
grupo `Encargado`. No modifica reservas, identidades, ocupaciones ni configuración.
Segno es Python puro y no necesita Pillow, servicios externos ni migraciones de
datos ajenos a esta fase.

Configurar `REVIEWS_FRONTEND_ORIGIN` con el origen público real, por ejemplo
`https://alfonso.example`, sin ruta, parámetros o fragmento. Si se omite, hereda
`ACCOUNT_FRONTEND_ORIGIN`. En desarrollo el ejemplo utiliza
`http://localhost:5173`. El QR debe apuntar al frontend, no al puerto interno de
Django. En producción conservar HTTPS, cookies seguras y el despliegue bajo el
mismo origen de la [guía de integración](frontend-backend-integration.md).

Los límites se pueden configurar con `REVIEWS_ACCESS_RATE`,
`REVIEWS_CREATE_IP_RATE` y `REVIEWS_CREATE_SESSION_RATE`, manteniendo el formato
DRF. La caché compartida sigue las variables `PUBLIC_API_CACHE_BACKEND` y
`PUBLIC_API_CACHE_LOCATION` existentes.

## API

Contrato completo: [reviews-api.openapi.json](reviews-api.openapi.json).
Las escrituras JSON devuelven `201`; los errores mantienen el sobre común de
la API. Las operaciones administrativas requieren la cookie privada del encargado.

| Ruta desde `/api/v1` | Método | Uso |
| --- | --- | --- |
| `/reviews/session/` | GET | Preparar sesión anónima y CSRF. |
| `/reviews/access/` | POST | Validar token QR y emitir formulario firmado. |
| `/reviews/` | POST | Enviar nombre y comentario privados. |
| `/manager/reviews/` | GET | Listar por `status` y `page`. |
| `/manager/reviews/qr/` | GET / POST | Consultar, generar o renovar el QR. |
| `/manager/reviews/qr/revoke/` | POST | Revocar el acceso. |
| `/manager/reviews/qr/download/` | GET | Descargar SVG del QR activo. |
| `/manager/reviews/{review_id}/` | POST | Marcar leído, archivar o recuperar. |

Los cambios del QR envían `expected_revision`; solo la primera generación utiliza
`null`. La gestión envía `expected_revision` y `status` (`new`, `read`, `archived`).
Un cambio concurrente devuelve `409`. No se admiten campos de publicación.

## Verificación

```bash
# backend
.venv/bin/python manage.py test apps.reviews --verbosity 2
.venv/bin/python manage.py test
.venv/bin/python manage.py test e2e.browser_scenarios --verbosity 2

# frontend
npm test
npm run lint
npm run build
npm run test:browser
```

Las pruebas incluyen validación, permisos y cookies separadas, CSRF y origen,
privacidad, límites por IP/sesión, espera mínima, honeypot, expiración, reintentos
concurrentes y carrera entre envío y revocación. OpenAPI valida respuestas reales.
Playwright cubre escritorio, móvil y tablet con API controlada y un recorrido
real de tablet/móvil, con descarga SVG, commit cuya respuesta se pierde, gestión
del comentario e invalidación de enlaces y formularios abiertos. Django verifica
después los registros en PostgreSQL.

Ejecutar las suites Playwright controlada y live de forma secuencial porque
comparten `frontend/test-results/`. Capturas y trazas contienen únicamente datos
ficticios y tokens de la base temporal, y no se versionan.

## Comprobación previa de la CI de fase 5

Antes de crear esta rama se consultó la
[CI de `eb92a59`](https://github.com/yoelvishernandez86-droid/restauranteAlfonso/actions/runs/53220497584).
Frontend y dominio en Linux/Windows pasaron; los recorridos corregidos de
ocupación y personal también. El job backend falló en el acceso administrativo
móvil de `accounts.live.spec.ts:95`.

La reproducción con el orquestador anterior, esperando los cierres reales,
devuelve `429 RATE_LIMITED` en el acceso administrativo móvil. Los cierres que
se interrumpían al navegar hacían variar el consumo de solicitudes y el resultado.

Los proyectos de cuentas compartían los contadores de autenticación de una sola
invocación, pese a representar sesiones independientes. El orquestador ejecuta
ahora escritorio y móvil por separado y limpia la caché entre ambos, manteniendo
los límites reales dentro de cada recorrido. Se comprueban además las respuestas
HTTP de acceso del encargado y cierre de sesión; el cierre debe terminar antes
de destruir el contexto. No se cambian límites de producción ni se añaden reintentos
automáticos para ocultar fallos.

## Resultados de la entrega

Validación local del 2 de enero de 2027, con Python 3.14.11, Django 5.2.20,
PostgreSQL 17.12, Node.js 22.22.2 y dependencias instaladas desde los archivos fijados:

- 404 pruebas Django/PostgreSQL correctas, incluidas las 23 pruebas nuevas de
  validación, API, contrato, concurrencia y QR, además de rendimiento existente.
- 107 pruebas del dominio puro y equivalencia TypeScript correctas también en
  su ejecución independiente sin arrancar Django.
- 318 pruebas frontend correctas; lint, tipos y build correctos tras `npm ci`.
- 188 pruebas Playwright con API controlada correctas en escritorio, móvil y tablet.
- Los seis casos de `e2e.browser_scenarios` correctos sobre PostgreSQL temporal:
  cuentas, configuración, ocupación, reservas públicas, comentarios QR y personal.
  Incluyen 22 pruebas de navegador reales entre los distintos tamaños.
- `pip check`, comprobación Django de base de datos, migraciones aplicadas,
  `makemigrations --check --dry-run` y `check --deploy --fail-level WARNING`
  correctos con el perfil de producción de CI.

Estos resultados corresponden a ejecución local. La comprobación remota previa
de la fase 5 se describe arriba; no se presenta como una CI remota de esta rama.
