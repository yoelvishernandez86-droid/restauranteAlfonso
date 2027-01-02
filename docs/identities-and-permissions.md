# Identidades y arquitectura de la fase 3

Se amplía `accounts.User`, el `AUTH_USER_MODEL` existente, sin sustituir sus PK,
contraseñas Django, grupos, permisos ni relaciones históricas. `identity_kind`
distingue cliente, acceso institucional y encargado. El tipo no concede por sí
solo permisos: las operaciones administrativas exigen también permisos Django.
`is_staff` por sí solo no autoriza la operativa.

| Acceso | Identidad y sesión | Ámbito |
| --- | --- | --- |
| Invitado | UUID emitido por Django en la sesión existente | Disponibilidad y alta online, sin registro |
| Cliente | Cuenta personal, email verificado y sesión Django | Perfil, próximas reservas, histórico y autogestión exclusivamente propios |
| Personal | Usuario técnico estable por dispositivo, contraseña inutilizable | Agenda de hoy/futuro, teléfono/presencial, edición, cancelación, llegada, fin y ausencia |
| Encargado | Cuenta personal creada/asignada desde el servidor; cookie separada | Operativa, histórico general, consulta de clientes, correcciones y revocación de dispositivos |

No se crean cuentas de camareros. Los registros públicos no admiten tipo,
grupos, permisos, `is_staff`, `is_superuser`, titular ni autor. Las identidades
operativas y administrativas nunca se convierten en clientes al reservar.
Las titularidades válidas ya guardadas se conservan incluso si después cambia
el tipo de su usuario.

## Responsabilidades

- `accounts.models`: campos personales, tipo de identidad y acceso/auditoría del dispositivo.
- `accounts.backends`: acceso por email mediante `ModelBackend` Django; se conserva
  el backend estándar para los identificadores internos históricos y los comandos Django.
- `accounts.services` y `tokens`: alta, correo verificado, recuperación y dispositivos;
  usan hashers, tokens, sesiones y transacciones Django.
- `accounts.middleware`: selecciona las cookies administrativas para `/api/v1/manager/`
  antes de las capas de sesión, CSRF y autenticación existentes; no implementa autenticación adicional.
- `accounts.reservation_views`: permisos por objeto, listas privadas y adaptación HTTP.
- `reservations.services`: único motor de escritura, reloj, bloqueo, revisión,
  recursos, eventos e idempotencia; aplica también las restricciones del cliente.
- `NoShowCorrection`: enlaza un evento de ausencia con su corrección, ambos conservados.
- `accountFlow`, `staffFlow` y `reservationFlow`: estado en memoria, recibos e intenciones
  inciertas. Los guardas impiden cambiar de flujo o identidad mientras falta resolverlas.
- `/mi-cuenta`, `/personal` y `/encargado`: presentación con React/CSS Modules y
  los tokens de diseño existentes. Los horarios y permisos proceden de la API.

## Comentarios privados (fase 7)

Los comentarios privados de fase 7 utilizan `reviews.manage_reviews`, concedido
al grupo `Encargado` por `reviews.0001_initial`. Las rutas
`/api/v1/manager/reviews/` exigen identidad `manager` y la cookie administrativa
separada; una identidad institucional o cliente no obtiene acceso aunque reciba
ese permiso por error. La capacidad `can_manage_reviews` controla la presentación
del panel. El formulario QR es anónimo y sus comentarios no se vinculan al perfil.
Ver [comentarios por QR](qr-reviews.md).

## Reservas, límites y ausencias

El titular de un alta online se obtiene exclusivamente del usuario autenticado
del backend. Contacto y perfil son datos separados. Cambiar cualquiera no
reescribe el otro ni los originales históricos. No se buscan coincidencias de
nombre, email o móvil para vincular reservas o ausencias anteriores.

El cliente solo modifica `confirmed` cuando `starts_at - now >= 1 hora`. También
se exige al nuevo inicio una hora real, además de todas las reglas de la política
online del motor. El comando excluye su propio consumo, toma el bloqueo del
restaurante y comprueba la revisión antes de editar. Cualquier fallo revierte
la operación completa. Cancela `confirmed` cuando `now < starts_at`, incluso
si falta menos de una hora; en el instante exacto del inicio se rechaza.
Las reglas operativas del personal conservan su política autorizada anterior.

El contador consulta reservas propias en `no_show` y sus eventos de ausencia sin
corrección. No hay campo contador ni incrementos independientes. Una corrección
requiere `correct_no_show`, identidad de encargado, revisión, clave idempotente y
justificación. Añade `no_show_corrected` y `NoShowCorrection`, conservando estado,
autor, momento, explicación, fotografía y recursos liberados. El histórico del
cliente identifica la ausencia corregida y el contador deja de incluirla.
La reactivación interna desde `no_show` exige también encargado/justificación,
registra la corrección y pasa por las comprobaciones normales de disponibilidad.

## Migraciones y compatibilidad

`accounts.0003` añade campos y dispositivos, normaliza correos existentes y
clasifica identidades privilegiadas. Conserva PK, usernames, FK, reservas,
eventos y recibos. Revoca las contraseñas de operadores antiguos para impedir
que se siga usando identificación individual durante el servicio. Esas cuentas
permanecen como autores históricos; los dispositivos nuevos reciben su usuario técnico.

Si dos correos no vacíos colisionan tras `strip().lower()`, la migración se
interrumpe atómicamente con un error sin datos personales. Un operador debe
resolver los correos de las identidades afectadas antes de repetirla. Nunca
fusiona usuarios, reasigna reservas ni decide cuál es la misma persona por móvil.
PostgreSQL impone normalización y unicidad condicional, permitiendo varios
correos vacíos en identidades técnicas/históricas. `accounts.0004` protege la
auditoría del dispositivo y la estabilidad de su relación con el usuario.

`reservations.0004` añade permiso y relación de corrección; `0005` impone su
inmutabilidad y valida que los dos eventos corresponden a la misma reserva,
con autor, justificación y orden de revisiones. No se altera el histórico previo.
Las migraciones se prueban tanto desde cero como desde el esquema de fase 2.
La normalización y revocación de contraseñas antiguas no se deshacen al revertir
el esquema: antes de actualizar una instalación real debe conservarse una copia.

La entrega original de fase 3 no incluía configuración avanzada; la fase 4 la
incorpora según el apartado siguiente. Las estadísticas, la ocupación física,
los puntos, las sanciones y los bloqueos por ausencias continúan fuera del alcance.

## Configuración privada (fase 4)

La sección de configuración de `/encargado` y
`/api/v1/manager/configurations/` requieren identidad `manager` activa y permiso
`tables.manage_configuration`; disponer del permiso con una identidad cliente
o institucional no habilita estas operaciones. Se usan las mismas cookies
administrativas separadas y CSRF de fase 3, sin nuevos roles. Véase
[configuración del encargado](manager-configuration.md).
