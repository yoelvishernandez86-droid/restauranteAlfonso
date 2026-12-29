# Cuentas, autenticación y correo

`/mi-cuenta` ofrece registro, verificación, acceso, recuperación, datos personales,
cambio de email/contraseña y reservas propias. El alta pide exclusivamente nombre
y apellidos, email, móvil, contraseña y confirmación. El email se normaliza con
`strip().lower()` y es el identificador de acceso; el móvil no identifica personas.
Las contraseñas pasan por los validadores y hashers configurados de Django.

La API está bajo `/api/v1/accounts/`; el contrato exacto de cuerpos, respuestas,
cookies y errores está en [OpenAPI](reservation-api.openapi.json). Las escrituras
exigen JSON estricto y CSRF también sin autenticar. El formulario público espera
el bootstrap de configuración antes de consultar la sesión, evitando crear dos
sesiones/secretos CSRF simultáneos. Todos los datos de cuenta usan `no-store`.

La verificación usa `PasswordResetTokenGenerator` de Django con propósito propio,
email pendiente y una versión persistida. Caduca en una hora. Consumir el enlace,
reenviar una verificación o cambiar contraseña invalida los enlaces anteriores.
La recuperación utiliza el generador estándar de Django: actualizar el hash
invalida tokens usados y sesiones antiguas. El cambio autenticado de contraseña
conserva la sesión actual con `update_session_auth_hash` y rota CSRF.
Las operaciones de consumo bloquean la fila del usuario para evitar reutilización
concurrente. El cambio de email requiere contraseña actual: la dirección anterior
sigue activa hasta verificar la nueva y superar la restricción única de PostgreSQL.

Los enlaces usan el origen externo configurado, nunca el Host recibido. UID y
token viajan en el fragmento del enlace de correo; el navegador retira ese fragmento
y los envía por POST solo al confirmar. No se consumen tokens al abrir un GET.
No se almacenan contraseñas ni tokens en localStorage/sessionStorage. Login devuelve
el mismo error para cuenta ausente, contraseña errónea, falta de verificación o
tipo de identidad incompatible. Registro duplicado y recuperación usan respuestas
genéricas y no cambian la cuenta existente.

## Preparar el correo

Las variables se documentan también en `backend/.env.example`:

```dotenv
ACCOUNT_FRONTEND_ORIGIN=https://restaurante.example
DJANGO_EMAIL_BACKEND=django.core.mail.backends.smtp.EmailBackend
EMAIL_HOST=smtp.example
EMAIL_PORT=587
EMAIL_USE_TLS=True
DEFAULT_FROM_EMAIL=Restaurante Alfonso <reservas@restaurante.example>
# EMAIL_HOST_USER y EMAIL_HOST_PASSWORD se suministran por el entorno seguro del despliegue.
```

En desarrollo, el backend predeterminado es `console.EmailBackend`, destinado
solo al terminal local. Las pruebas usan `locmem.EmailBackend`. Producción usa
SMTP por defecto y necesita origen HTTPS, remitente y servidor reales; no incluye
credenciales ni un proveedor comercial. Configurar el backend y reiniciar los
procesos Django. Verificar el envío y los enlaces con una cuenta de prueba antes
del despliegue. El envío se ejecuta tras el commit y tiene timeout de 10 segundos;
no se incorpora una cola de correo. Si falla la entrega puede solicitarse un nuevo
enlace. No dirigir el backend de consola a logs públicos de producción.

## Límites y operación

`ACCOUNT_AUTH_RATE=10/min` limita formularios por IP; `ACCOUNT_IDENTITY_RATE=5/min`
añade un límite por email normalizado con clave opaca. Recuperación/verificación
usa además `ACCOUNT_RECOVERY_RATE=5/hour` por IP. `STAFF_LOGIN_RATE=5/min` conserva
su límite. Son límites aproximados DRF: varios procesos requieren caché compartida
y límites del proxy de confianza. No se confía en X-Forwarded-For sin configurar
la infraestructura. Cookies Secure/HttpOnly/SameSite, HTTPS y Origin/CSRF conservan
los ajustes endurecidos de producción.

El borrador de una reserva y cada intención incierta viven solo en memoria.
Cambiar cuenta, acceder o salir rota CSRF y no recupera recibos bajo otra identidad.
La autogestión solo renueva CSRF de un intento tras comprobar el mismo ID de titular.
La tablet hace lo mismo con su ID técnico estable. Recargar o perder la sesión
anónima puede impedir recuperar su recibo: la interfaz exige consultar al restaurante
antes de repetir una reserva equivalente, como en la fase 2.

## Crear la cuenta privada del encargado

Desde una terminal protegida del servidor, crear una cuenta independiente:

```bash
cd backend
.venv/bin/python manage.py shell
```

```python
from django.contrib.auth import get_user_model
from getpass import getpass
get_user_model().objects.create_user(
    username="encargado", email="encargado@restaurante.example",
    password=getpass("Contraseña privada: "),
)
```

Asignar exclusivamente desde la terminal:

```bash
.venv/bin/python manage.py set_staff_role encargado --role Encargado
```

El comando exige una cuenta activa, con email, ajena a una identidad institucional.
Conserva otros grupos y permisos existentes; la administración del servidor debe
revisarlos al cambiar responsabilidades. No hay endpoint público de promoción.
`changepassword` Django permite renovar la clave. La recuperación pública pertenece
a clientes; el encargado recupera su acceso mediante ese procedimiento protegido.
