# Arquitectura del backend de reservas

La arquitectura vigente de la fase 3 se describe en [Identidades y permisos](identities-and-permissions.md)
y [Autenticación y correo](accounts-authentication.md). Conserva el motor, las
transacciones y las referencias históricas descritas aquí. El documento siguiente
recoge el diseño original de fase 2; las menciones a cuentas personales de camareros
y a perfiles como trabajo futuro quedan sustituidas por esas decisiones de fase 3.

## Diseño aprobado del paso 2.1

Estado: arquitectura del paso 2.1 aprobada. Fecha del diseño: 25 de diciembre de
2026. Base analizada: `cf807c3`. El paso 2.2 materializa el arranque técnico;
sus versiones y comandos se recogen en la [guía del backend](backend-setup.md).
El paso 2.3 materializa el motor puro y las diferencias aquí aprobadas; sus
contratos y validación se documentan en la [guía Python](reservation-engine-python.md)
y el [informe del paso 2.3](backend-step-2.3-report.md). El inventario y los
modelos propuestos de este diseño conservan su contexto histórico.
El paso 2.4 materializa la persistencia y el protocolo común; su
[guía](reservation-persistence.md) describe modelos, servicios e inicialización,
y el [informe](backend-step-2.4-report.md) recoge su validación en PostgreSQL.
El paso 2.5 materializa la API pública descrita en este diseño; su
[contrato y guía](reservation-api.md) documentan las decisiones HTTP,
sesión/CSRF, Unicode, idempotencia y límites de despliegue. Los apartados
históricos siguientes conservan su contexto de diseño aprobado.
El paso 2.6 materializa la [integración React/Django](frontend-backend-integration.md)
sin trasladar autoridad de negocio al navegador.
El paso 2.7 materializa la [operativa del personal](staff-operations.md): sesión
y grupos Django, agenda incremental, altas telefónicas/manuales y ciclo de vida.
La edición conjunta de selección/contacto amplía el servicio central existente;
no introduce otro motor. El encargado añade histórico y conserva el permiso de
configuración. El [paso 2.8](backend-step-2.8-report.md) audita el conjunto,
minimiza identidades y valida recuperación, concurrencia y rendimiento. El panel
de configuración, las cuentas de clientes y los puntos conservan su alcance posterior.

El backend será una aplicación Django con Django REST Framework (DRF) y
PostgreSQL. React, TypeScript y Vite se mantienen. La disponibilidad definitiva,
la asignación de recursos, los permisos y la escritura pertenecerán al servidor.
El motor TypeScript del paso 1 sirve como referencia de comportamiento y pruebas
durante su traslado progresivo a Python.

Este documento fue el único entregable del paso 2.1, exclusivamente documental.
Su inventario describe esa base histórica. El paso 2.2 añade Django operativo,
PostgreSQL, DRF, usuario personalizado mínimo, migraciones y comprobación técnica;
no implementa todavía las entidades ni rutas de negocio propuestas a
continuación. Los paneles, las cuentas de clientes, las recompensas, las
estadísticas y la ocupación física se diseñan como puntos de extensión, sin
desarrollarlos anticipadamente. El frontend y las reglas del motor del paso 1
mantienen su comportamiento.

## 1. Base real del repositorio

### 1.1. Inventario y responsabilidades actuales

| Ubicación | Evidencia y consecuencia para el diseño |
| --- | --- |
| [README](../README.md) | Describe una aplicación de demostración sin persistencia de reservas ni servidor operativo. |
| [App.tsx](../frontend/src/App.tsx) | Define `/`, `/carta` y `/reservas`; comparte configuración entre reservas y pie. No hay rutas de personal o cuentas. |
| [reservation.type.ts](../frontend/src/types/reservation.type.ts) | Separa borrador, mesa, preferencia, asignación, ocupación simulada, disponibilidad y confirmación. No contiene una entidad persistente ni estados de negocio. |
| [reservationConfig.ts](../frontend/src/services/reservationConfig.ts) | `RestaurantConfiguration` reúne `reservation`, `tables` y `assignment`. La fábrica combina valores sin validar ni congelar; la fachada valida al crearse. |
| [tableAssignmentEngine.ts](../frontend/src/services/tableAssignmentEngine.ts) | Motor físico puro: mesas libres, capacidades, cabeceras, prioridades y preferencia. No conoce fechas, React, usuarios o HTTP. |
| [reservation.service.ts](../frontend/src/services/reservation.service.ts) | Horarios, antelación, intervalos, cupos, sillas, consultas, reconciliación y confirmación simulada. Cada operación utiliza una referencia temporal única. |
| [reservationDate.ts](../frontend/src/utils/reservationDate.ts) y [reservationValidation.ts](../frontend/src/utils/reservationValidation.ts) | Fechas civiles, instantes en zona IANA, formatos estrictos, cuadrícula y último inicio efectivo. |
| [mocks/reservations.ts](../frontend/src/mocks/reservations.ts) | Ocupaciones relativas al día local de la referencia (hoy/mañana), filtradas por la fecha consultada. No son reservas reales que importar a producción. |
| [Reservas.tsx](../frontend/src/pages/reservations/Reservas.tsx) | Coordina disponibilidad, reloj, reconciliación y contacto. `submitMockReservation` revalida la selección, pero no valida el contacto por su cuenta ni escribe una reserva. |
| [reservationWizard.ts](../frontend/src/pages/reservations/reservationWizard.ts) | Reductor de cinco pasos, fases visuales `ready/exiting/entering`, envío y resultado simulado. No es el ciclo de vida de una reserva. |
| [Componentes de reservas](../frontend/src/components/reservations/) | Presentan calendario, horas, plano y contacto. Una mesa `available` puede participar en una asignación válida para todo el grupo; no significa solamente «mesa libre». |
| [api.ts](../frontend/src/services/api.ts), [useAvailability.ts](../frontend/src/hooks/useAvailability.ts), [useReservations.ts](../frontend/src/hooks/useReservations.ts) | Marcadores sin cliente HTTP ni consultas. Servicios de carta, reseñas y camareros también están pendientes; la carta usa datos locales. |
| [backend](../backend/) | `config`, `core`, `apps`, requirements y puntos de entrada contienen documentación o comentarios. No hay Django arrancable, modelos, rutas HTTP, autenticación ni dependencias declaradas. |
| [Guía del motor](reservation-engine.md) | Explica contratos, prioridades, límites temporales y pruebas del paso 1. Se conserva como referencia técnica. |
| [Informe documental](documentation-review.md) | Conserva verificaciones históricas y correcciones posteriores. Sus comprobaciones pendientes no se convierten en resultados actuales ni reabren el paso 1, que se toma como finalizado. |

También se revisó la organización del resto del cliente: páginas y componentes
de presentación, estilos, i18next con traducción parcial, servicios y hooks de
otros dominios y configuración de Vite/TypeScript. Esas áreas no requieren
reestructurarse para diseñar el backend de reservas.

### 1.2. Qué contratos se reutilizan y cuáles deben evolucionar

`ReservationDraft` contiene selecciones incompletas y contacto; seguirá siendo
estado de interfaz. `TablePreference` permite automático o una mesa obligatoria;
`TableAssignment` conserva zona, IDs ordenados, comensales, número de mesas,
cabeceras, excepcionalidad y modo. Son buenos contratos de referencia para DTO
y pruebas, sin convertir directamente todos los tipos internos en JSON: hoy hay
`Date` y `Map` en los contextos del servicio.

`MockReservation` solo contiene `date`, `startTime`, `guestCount` y `tableIds`.
Carece de identidad, estado, contacto, usuario, autor, origen y final propio.
Además, el servicio actual reconstruye todos sus finales usando la duración de
la configuración consultada. El backend debe utilizar intervalos individuales
persistidos; reutilizar ese formato para reservas confirmadas alteraría sus
condiciones al cambiar la duración.

`ReservationConfirmation` solo devuelve un código `ALF-SIM-…` de demostración.
No garantiza unicidad, almacenamiento ni autorización. El contrato real devolverá
una reserva confirmada después del commit. Los bloqueos de doble clic de React
seguirán siendo una ayuda visual; la protección real estará en el servidor.

## 2. Reglas que se conservan y diferencias de configuración

### 2.1. Comparación explícita de valores

Fuente: `RESERVATION_CONFIG`, `TABLE_ASSIGNMENT_CONFIG`, `RESTAURANT_TABLES` y
generación de franjas en los servicios actuales.

| Parámetro | Paso 1 actual | Valor previsto para el backend | Tratamiento |
| --- | --- | --- | --- |
| Mesas | 20 | 20 | Coincide. |
| Distribución | Terraza 1–10; interior 11–20 | 10 por zona | Coincide; conservar identidad física. |
| Sillas | 42 compartidas | 42 compartidas | Coincide; no son 42 por zona. |
| Apertura / cierre | 12:00 / 22:00 | 12:00 / 22:00 | Coincide. |
| Primera reserva | 12:00, derivada de `openingTime` | 13:00 | Diferencia: falta un parámetro independiente. |
| Duración inicial | 90 minutos | 90 minutos | Coincide. |
| Separación de franjas | 30 minutos | 30 minutos | Coincide; ancla actual en apertura. |
| Máximo por franja | 2 llegadas | 2 reservas por franja | Coincide; no limita a dos reservas simultáneas. |
| Antelación mínima | `minimumAdvanceMinutes = 0` | 60 minutos online | Diferencia: política según operación y permiso. |
| Zona horaria | `Atlantic/Canary` | `Atlantic/Canary` | Coincide; independiente de la zona del navegador. |
| Último inicio | 20:30 | Conservar 20:30 inicialmente | Compatible con 90 minutos y cierre a las 22:00. |
| Máximo por grupo | 22 | Conservar 22 inicialmente | No se ha aprobado otro máximo. |
| Excepción interior con cabeceras | Activada como último recurso | Conservar | Parte de las reglas del paso 1. |

El futuro parámetro `first_reservation_time` separará inicio de reservas y
apertura: 13:00 y 12:00 respectivamente. La cuadrícula continuará anclada a la
apertura; se descartarán los inicios anteriores al primer inicio permitido.
Con estos valores se ofrecerán 13:00–20:30. Nunca se cambiará la apertura a las
13:00 para simular esta política.

La paridad Python se comprobará primero con los valores actuales de TypeScript
(12:00 y 0 minutos). La activación posterior de 13:00 y 60 minutos será una
configuración explícita, con pruebas específicas y trazabilidad. Este documento
no cambia el objeto `RestaurantConfiguration` ni sus valores predeterminados.

### 2.2. Invariantes físicos y de selección

- Una asignación utiliza una sola zona y mesas libres durante todo su intervalo.
  La preferencia específica exige incluir la mesa elegida, aunque se añadan otras;
  no se sustituye silenciosamente por otra mesa o zona.
- Las sillas son un fondo global compartido. Agrupar mesas no crea sillas.
  Las plazas normales de cada mesa son `min(normalChairCount, seatsPerTable)`.
- Inicialmente una mesa admite hasta tres personas; un grupo de varias admite
  hasta `2 × número de mesas + 2`, sujeto a capacidad real y sillas disponibles.
  Hay una cabecera para una mesa o dos para el conjunto, no dos por cada mesa.
- Las mesas 9 y 10 tienen tres sillas habituales; con `seatsPerTable = 2`, su
  tercera plaza sigue contabilizándose como cabecera en el cálculo.
- Automático intenta terraza, interior convencional e interior excepcional, en
  ese orden. El interior convencional amplía el número de mesas si las plazas
  normales reales no bastan. La excepción exige cabeceras reales y la bandera
  correspondiente; una alternativa en terraza puede impedirla también cuando
  se solicita una mesa interior concreta.
- Se conservan todas las prioridades de terraza: grupos pequeños, grupos de
  tres, parejas, secuencias por origen, alternativas 4/6/8 y preferencias de ocho
  personas. También los órdenes interiores, su inversión por origen y todos
  los desempates. Al ampliar agrupaciones de terraza se mantiene el criterio
  específico de esa rama (`candidateRank` y comparación numérica de IDs).
- Las coordenadas sirven para dibujar; no imponen adyacencia geométrica.
  La continuidad interior es una preferencia, no una prohibición absoluta.
  El orden de `tableIds` es parte del resultado y se conserva al persistir.

La especificación detallada sigue siendo el código y la
[guía del motor](reservation-engine.md#búsqueda-y-prioridades). Portar no significa
reemplazar las prioridades por una heurística nueva.

### 2.3. Invariantes temporales y de aforo

- Entrada estricta `YYYY-MM-DD` y `HH:mm`, fechas gregorianas reales, sin
  recortar o normalizar silenciosamente formatos. El contrato actual admite
  años 0001–9999 y no establece horizonte máximo de reserva.
- Fecha civil e instante absoluto son conceptos distintos. Las horas ambiguas
  o inexistentes en la zona IANA se rechazan; no se escoge una ocurrencia DST.
  Duración y antelación se comparan como tiempo absoluto.
- Último inicio: mínimo entre el configurado y `closingTime - durationMinutes`,
  ajustado hacia abajo a la cuadrícula anclada en apertura.
- El código actual rechaza días pasados y el minuto local actual completo,
  incluso con antelación cero. La excepción del personal elimina únicamente
  la antelación mínima; no habilita reservas pasadas ni cambia esa frontera.
- Los intervalos son semiabiertos `[inicio, fin)`. Una reserva puede comenzar
  exactamente cuando termina otra.
- El límite por franja cuenta inicios dentro de su intervalo, no solo igualdad
  textual de hora, ni todas las reservas que sigan ocupando recursos.
- Las sillas se validan con un barrido de eventos sobre la ventana candidata,
  compensando entradas y salidas del mismo instante antes de comprobar el pico.
  Sumar todas las reservas que intersectan la ventana sobrecontaría ocupaciones
  que no coinciden entre sí.
- Cada operación usa un único reloj de referencia. La confirmación obtiene uno
  nuevo; no reutiliza el instante de una consulta anterior del navegador.

Se preservará la precedencia de rechazo del servicio:
`INVALID_GUEST_COUNT → INVALID_DATE → INVALID_TIME → SLOT_FULL →
INSUFFICIENT_CHAIRS → motor físico`. Este último conserva sus ramas y códigos
`REQUESTED_TABLE_UNAVAILABLE`, `NO_AVAILABLE_TABLES`,
`INDOOR_EXCEPTION_NOT_ALLOWED` y `NO_VALID_COMBINATION`. No se impone esa
precedencia a errores HTTP, de contacto o de autorización ajenos al motor.

## 3. Arquitectura general y distribución de responsabilidades

Se propone un monolito modular Django y una base PostgreSQL. Es suficiente para
un restaurante y permite una única transacción para todas las restricciones;
no se necesitan microservicios, colas ni dos motores operativos permanentes.

```mermaid
flowchart LR
    UI[React: asistente y futuros paneles] --> HTTP[API DRF: contratos y permisos]
    HTTP --> APP[Servicios de aplicación]
    APP --> DOMAIN[Motor Python puro]
    APP --> ORM[Persistencia Django y transacciones]
    ORM --> PG[(PostgreSQL)]
    ORM --> INPUT[Configuración e intervalos persistidos]
    INPUT --> DOMAIN
    DOMAIN --> APP
```

| Capa | Responsabilidad |
| --- | --- |
| React | Navegación, borrador, animaciones, presentación, validación inmediata y autocompletado. No autoriza ni promete recursos. |
| Adaptador HTTP del frontend | Serialización, errores, sesión, versión de configuración e idempotencia. Sustituirá progresivamente las llamadas locales del servicio actual. |
| Vistas y serializers DRF | Forma y tipos de entrada, límites de campos, autenticación, permisos de operación y representación pública. No implementan otra asignación de mesas. |
| Servicios de aplicación | Casos de uso: crear, modificar, cancelar, registrar llegada/ausencia, activar configuración. Establecen actor, transacción, bloqueo, reloj, validación definitiva e historial. |
| Dominio Python | Reglas físicas y temporales deterministas, con configuración, referencia e intervalos explícitos. Sin ORM, HTTP, usuarios Django o React. Recibe una política efectiva autorizada. |
| Consultas y adaptadores ORM | Recuperan configuración y recursos reales, producen entradas del motor y persisten resultados. Las consultas de disponibilidad no reservan. |
| PostgreSQL | Integridad referencial, restricciones locales, exclusión de mesas y coordinación concurrente. La suma temporal de sillas y el cupo se garantizan mediante el protocolo transaccional. |

El dominio valida también al invocarse desde tareas o herramientas internas.
Compartir servicios evita que un serializer, el futuro panel o Django admin
eludan reglas. La comprobación de formato del cliente puede mantenerse como
ayuda; la autoridad de negocio no se duplica.

## 4. Estructura Django propuesta

Se aprovechan los paquetes existentes. Este árbol es una distribución futura;
no crea estos módulos en el paso 2.1.

```text
backend/
  config/
    settings/{base,development,production}.py
    urls.py, asgi.py, wsgi.py
  core/
    permissions.py          # utilidades comunes de autorización
    validators.py           # formatos comunes, sin reglas físicas duplicadas
    utils.py                # solo utilidades realmente compartidas
  apps/
    accounts/               # identidad, usuario intercambiable y sesión
    staff/                  # futuras funciones de personal; misma identidad User
    tables/
      models.py             # restaurante, mesas y configuración versionada
      services.py           # validación y activación de configuración
      selectors.py          # lecturas de inventario/configuración
      api/                  # configuración pública y futura gestión autorizada
    reservations/
      models.py             # reserva, recursos, asignaciones e historial
      domain/
        assignment.py       # portado de tableAssignmentEngine
        availability.py     # restricciones temporales, sillas y cupos
        configuration.py    # tipos inmutables y validación de configuración
        dates.py            # fechas civiles y conversión a instantes
        types.py            # entradas y resultados independientes del ORM
      services.py           # comandos transaccionales
      selectors.py         # reservas/recursos necesarios para las consultas
      api/{serializers,views,urls,permissions}.py
      tests/                # dominio, API y pruebas transaccionales
    menu/, reviews/, qrcodes/ # paquetes existentes, fuera de esta implementación
  requirements/{base,development,production}.txt
```

`tables` es dueño del inventario y de la configuración central del restaurante;
`reservations` decide cómo usarlos. Los tipos puros de configuración no importan
modelos. La activación utilizará las comprobaciones del dominio y el mismo
protocolo de escritura que las reservas, evitando ciclos entre modelos.

`accounts` será dueño de la identidad; `staff` no creará un segundo sistema de
usuarios. Se propone decidir `AUTH_USER_MODEL` antes de las primeras migraciones
y preparar un usuario mínimo intercambiable, sin desarrollar registro o perfiles
de clientes por adelantado. Django recomienda tomar esa decisión al iniciar el
proyecto y exige situar el modelo intercambiable en su primera migración.
[Referencia oficial](https://docs.djangoproject.com/en/5.2/topics/auth/customizing/#using-a-custom-user-model-when-starting-a-project).

El paso 2.2 fija las versiones de Python, Django, DRF, driver y PostgreSQL,
justificadas en la [guía del backend](backend-setup.md#versiones-y-reproducibilidad).
Las versiones de documentación enlazadas en este diseño no constituyen por sí
solas dependencias instaladas.

## 5. Modelos conceptuales y relaciones

Los nombres y campos siguientes fijan responsabilidades y restricciones para
revisión. No son modelos Django definitivos ni migraciones ejecutables.

### 5.1. Restaurante, inventario y configuración

| Entidad propuesta | Datos y reglas principales |
| --- | --- |
| `Restaurant` | Una fila estable para Alfonso, nombre, referencia a configuración activa y revisión de disponibilidad. Será además el punto común de bloqueo. No se convierte en una plataforma multirrestaurante. |
| `RestaurantConfigurationVersion` | Restaurante, número de versión único por restaurante, versión de esquema de reglas, política temporal y aforo, `assignment_rules`, creador, fecha de creación y activación. Una versión activada no se edita ni se elimina. |
| `RestaurantTable` | Identidad física estable, restaurante, identificador entero positivo para el motor y número visible. Unicidad por restaurante. No reciclar IDs de mesas retiradas. |
| `ConfigurationTable` | Versión, mesa, zona, coordenadas y `normal_chair_count`. Una fila por mesa y versión; captura inventario y disposición históricos. Retirar una mesa significa omitirla de una versión futura, conservando su identidad e historial. |

La política tendrá campos tipados equivalentes a `reservation`, más
`first_reservation_time`. `assignment_rules` conservará todos los arrays y mapas
de `assignment` con esquema explícito y validación de tipos, duplicados,
capacidades y referencias a mesas de esa versión. No será JSON arbitrario.
El inventario versionado evita que editar una zona o capacidad reescriba el
significado de una asignación antigua.

### 5.2. Reserva, recursos e historial

| Entidad propuesta | Datos y reglas principales |
| --- | --- |
| `Reservation` | Identificador interno, código público único, restaurante, `customer_user` opcional, `created_by` opcional, origen, estado, comensales, preferencia solicitada, contacto, observaciones, condiciones confirmadas, revisión y marcas temporales. |
| `ResourceBlock` | Restaurante, inicio y fin operativos, `chair_count` y `blocks_availability`. Proyección del compromiso de recursos de una reserva; cada reserva tiene exactamente uno. Permite distinguir condiciones históricas de liberación efectiva. |
| `TableAllocation` | Bloque, mesa, posición en el resultado, intervalo y bandera de bloqueo. Una fila por mesa del bloque; conserva orden y permite exclusión temporal local en PostgreSQL. |
| `ReservationEvent` | Reserva, tipo de evento, estado anterior/nuevo, actor opcional, instante, motivo, identificador de operación y cambios antes/después, incluyendo condiciones y asignación cuando cambian. Historial de solo adición por servicios. |
| `IdempotencyRecord` | Clave de operación, ámbito seguro de actor/sesión, contenido de solicitud comparable, resultado y reserva asociada. Unicidad de ámbito y clave; no contiene un segundo borrador de negocio editable. |

La reserva guarda `starts_at` y `ends_at` absolutos confirmados, duración aplicada,
fecha y hora locales originales, zona IANA aplicada, versión de configuración y
versión del motor. Conserva también zona asignada, cabeceras utilizadas,
excepcionalidad y modo. Los IDs ordenados se reconstruyen por la posición de las
asignaciones; los eventos conservan las asignaciones anteriores si se modifican.

`ResourceBlock` cuenta las sillas una sola vez por grupo, no una vez por cada
mesa asignada. Inicialmente `chair_count = guest_count` y su intervalo coincide
con el confirmado. Cancelar o declarar ausencia desactiva el compromiso sin
borrar las condiciones; completar puede truncar su final efectivo. No existe
una reserva nueva por cada mesa de un grupo.

La copia de intervalo y bandera en `TableAllocation` es una proyección deliberada
para la restricción de exclusión: se actualiza junto al bloque en la misma
transacción. Las condiciones históricas siguen en reserva/eventos. Estas copias
no son dos fuentes independientes de reglas de negocio.

### 5.3. Identidad y contacto

`customer_user` identifica al cliente titular; `created_by` identifica a quien
introdujo la reserva. Son relaciones diferentes al mismo `AUTH_USER_MODEL`:

| Caso | `customer_user` | `created_by` | Origen |
| --- | --- | --- | --- |
| Invitado por web | `null` | `null` | `online` |
| Cliente con sesión, reserva propia | Usuario de la sesión | Usuario de la sesión | `online` |
| Llamada introducida por camarero | `null` por defecto | Camarero autenticado | `phone` |
| Alta manual del personal | Cliente verificado o `null` | Empleado autenticado | `staff_manual` |

Una llamada solo se asociará a una cuenta mediante un procedimiento explícito
autorizado y verificado. Coincidir en nombre o teléfono no acredita identidad.
No se vinculará al camarero como cliente ni se completará el formulario telefónico
con el perfil del empleado. La gestión operativa no equivale a reservar para sí.

Nombre y teléfono se copian a la reserva, con su representación original y una
normalización separada del teléfono. Se propone conservar `original_name` y
`original_phone` al crear, además de los datos de contacto vigentes si luego se
corrigen expresamente. Los cambios de perfil nunca actualizan esos campos.
La edición de contacto de una reserva será explícita y quedará en el historial.

Para clientes con sesión, el futuro cliente web podrá precargar nombre y teléfono
desde su perfil y permitir revisarlos. El backend obtendrá la titularidad de la
sesión, no de un `customer_user_id` público. No se requiere cuenta para reservar.
Las reservas, eventos y asignaciones se conservan al cancelar. La desactivación
de una cuenta no borra el historial; la política de supresión/anonimización y
retención se decidirá antes de publicar cuentas de clientes. Configuraciones y
mesas históricas tendrán borrado protegido; las referencias opcionales a usuarios
podrán quedar nulas si se aplica esa política.

### 5.4. Diagrama entidad-relación

```mermaid
erDiagram
    RESTAURANT ||--o{ CONFIGURATION_VERSION : versiona
    RESTAURANT o|--o| CONFIGURATION_VERSION : activa
    RESTAURANT ||--o{ RESTAURANT_TABLE : identifica
    CONFIGURATION_VERSION ||--|{ CONFIGURATION_TABLE : contiene
    RESTAURANT_TABLE ||--o{ CONFIGURATION_TABLE : describe
    RESTAURANT ||--o{ RESERVATION : recibe
    CONFIGURATION_VERSION ||--o{ RESERVATION : condiciones
    USER o|--o{ RESERVATION : cliente_opcional
    USER o|--o{ RESERVATION : autor_opcional
    USER o|--o{ CONFIGURATION_VERSION : creador
    RESERVATION o|--|| RESOURCE_BLOCK : compromete
    RESOURCE_BLOCK ||--|{ TABLE_ALLOCATION : distribuye
    RESTAURANT_TABLE ||--o{ TABLE_ALLOCATION : bloquea
    RESERVATION ||--|{ RESERVATION_EVENT : registra
    USER o|--o{ RESERVATION_EVENT : actor_opcional
    RESERVATION o|--o{ IDEMPOTENCY_RECORD : resultado
    RESOURCE_BLOCK ||..o| PHYSICAL_OCCUPANCY_FUTURE : uso_fisico
    RESERVATION o|..o| PHYSICAL_OCCUPANCY_FUTURE : llegada
```

Las relaciones discontinuas y `PHYSICAL_OCCUPANCY_FUTURE` describen solo una
extensión posterior. `USER` representa la identidad futura, no un registro
obligatorio de clientes. La configuración activa debe pertenecer al mismo
restaurante; las versiones candidatas e históricas pueden no estar activas. Antes
de aceptar reservas habrá una versión activa. Cada reserva tiene un bloque;
inicialmente todo bloque pertenece a una reserva, y la relación opcional permite
los futuros bloques de llegadas sin reserva. No se admitirán bloques huérfanos:
deberán pertenecer a una reserva o, cuando exista el módulo, a una ocupación.
El bloque y sus mesas pertenecerán al mismo restaurante; esas coherencias entre
entidades se validarán en los servicios, además de las restricciones locales.

## 6. Ciclo de vida y cambios de una reserva

### 6.1. Estados de dominio

| Estado | Significado | Efecto sobre disponibilidad |
| --- | --- | --- |
| `confirmed` | Reserva válida confirmada automáticamente al guardarse. | Bloquea mesas y sillas durante su intervalo; cuenta como llegada en su franja. |
| `arrived` | El personal registra que el cliente ha llegado. | Mantiene el compromiso; no crea otro consumo. La ocupación real será una extensión posterior. |
| `completed` | El servicio ha terminado. | Libera recursos desde el final efectivo registrado. Conserva la llegada en el cómputo de la franja. |
| `cancelled` | Reserva cancelada explícitamente. | Retira su compromiso y cupo para disponibilidad futura; conserva historial. |
| `no_show` | El personal registra que el cliente no ha asistido. | Retira su compromiso y cupo para disponibilidad futura. No equivale a cancelación ni borra la reserva. |

El predicado propuesto para contar llegadas incluye `confirmed`, `arrived` y
`completed`; excluye `cancelled` y `no_show`. Se cuenta desde las reservas y su
inicio confirmado, independientemente de que su bloque siga activo. Liberar una
mesa por finalización no permite eludir el cupo de esa franja. Este criterio se
compartirá entre consultas, comandos y pruebas; no existía en el modelo mock,
que carece de estados, y forma parte del diseño a revisar.

```mermaid
stateDiagram-v2
    [*] --> confirmed: validación y commit
    confirmed --> arrived: registrar llegada
    arrived --> completed: finalizar servicio
    confirmed --> cancelled: cancelar
    confirmed --> no_show: registrar ausencia
    completed --> [*]
    cancelled --> [*]
    no_show --> [*]
```

No se crea un estado pendiente para esperar aprobación del encargado: la reserva
se confirma automáticamente si cumple las reglas. Tampoco se persiste el
borrador del asistente como una reserva que bloquee mesas.

Las ausencias se podrán registrar para cualquier origen y para clientes con o
sin cuenta. Se propone permitir `confirmed → no_show` una vez alcanzado el
inicio, sin automatismo ni penalización implícita. El margen para declarar una
ausencia o una llegada temprana sigue pendiente de aprobación. Una llegada ya
registrada requerirá corregirse explícitamente si fue errónea; no se permitirá
reescribir cualquier estado terminal mediante un `PATCH status` arbitrario.

Las correcciones autorizadas quedarán como eventos adicionales, con motivo y
revisión. Reactivar una cancelación o ausencia será un comando separado y
revalidará recursos; nunca recuperará a ciegas las mesas anteriores. Repetir el
mismo comando no duplicará efectos ni eventos.

### 6.2. Ediciones y validación

Cambiar fecha, hora, comensales, preferencia, mesas, duración operativa o un estado
con efecto en recursos ejecutará el servicio transaccional y el motor. Al editar
se excluirá el compromiso propio anterior para no contarlo dos veces y se
validará el resultado completo antes de sustituirlo. Si falla, la reserva anterior
permanece intacta. No se liberan recursos en una transacción para intentar
reservarlos después en otra.

Una actualización de nombre, teléfono u observaciones no reasigna mesas ni
vuelve a aplicar la antelación a una reserva ya confirmada. Registra historial y
comprueba permisos/revisión. Llegar o liberar recursos verifica la transición y
la coherencia de los compromisos mediante el mismo dominio, sin someter otra
vez una llegada actual a las reglas de crear una reserva futura.

La duración por defecto o las prioridades nuevas no reescriben condiciones
confirmadas. Una reprogramación explícita usará la configuración vigente para
la nueva selección, con condiciones nuevas y evento antes/después. Una edición
solo de contacto conserva la versión previa. No se concede al personal una
excepción general de disponibilidad.

Antes de la gestión física, `arrived` sigue representando el intervalo programado;
no demuestra que la mesa esté físicamente libre cuando termina. Esa limitación
deberá ser visible en la futura gestión operativa hasta incorporar la ocupación.

### 6.3. Historial y contador de ausencias

`ReservationEvent` registrará creación, modificación, llegada, finalización,
cancelación, ausencia y correcciones. El estado vigente de `Reservation` facilita
las consultas; los eventos explican cómo se alcanzó.

Las ausencias de invitados aparecen en el historial general mediante reservas
`no_show` con `customer_user = null`; no se crea una identidad ficticia para
agruparlas. Las de registrados se consultan por `customer_user`, nunca por
`created_by`. El contador personal futuro se calculará a partir de reservas cuyo
estado efectivo sea `no_show`, contando una vez cada reserva. Contar eventos de
ausencia duplicaría resultados al corregir o repetir operaciones. No se añade
ahora un contador mutable, bloqueo de cuentas, puntos o sanciones.

## 7. Reservas online, telefónicas y permisos

### 7.1. Un único caso de uso de reserva

El alta pública y la del personal desembocarán en `create_reservation`, con
contexto de actor y canal validado por el servidor. La diferencia se limitará a
la política de antelación autorizada y a la auditoría:

- Invitado o cliente por el flujo público: mínimo online de 60 minutos en la
  configuración prevista.
- Camarero o encargado por la operación de personal: puede omitir esa antelación.
  Conserva primer inicio, cierre, cuadrícula, fecha válida, rechazo del pasado,
  cupo, sillas, capacidades, prioridades y restricciones de mesas.
- Un `origin: phone`, `is_staff` o `bypass_advance` enviado por un cliente no
  concede permisos. El servidor decide el contexto permitido. Un empleado que
  reserve mediante el flujo público seguirá su política online.

El futuro botón «Reservar mesa» del panel del camarero abrirá un formulario para
el cliente de la llamada, utilizará la operación de personal y registrará al
empleado como autor. Este paso no implementa ni el botón ni el panel.

### 7.2. Matriz de autorización objetivo

El encargado hereda las capacidades operativas del camarero.

| Operación | Invitado | Cliente autenticado | Camarero | Encargado |
| --- | --- | --- | --- | --- |
| Ver configuración pública y disponibilidad | Sí, sin datos personales | Sí | Sí | Sí |
| Crear reserva online | Sí | Sí, titularidad propia | Sí | Sí |
| Gestionar reserva propia | Con credencial específica futura | Solo sus reservas | También como cliente en flujo público | También como cliente en flujo público |
| Alta telefónica/manual sin mínimo online | No | No | Sí | Sí |
| Modificar/cancelar reservas operativas | No | Solo propias según política | Sí | Sí |
| Registrar llegada, finalización y ausencia | No | No | Sí | Sí |
| Ver datos para el servicio | No | Solo propios | Agenda operativa necesaria | Sí |
| Ver historial general y estadísticas futuras | No | Historial personal futuro | No por defecto | Sí |
| Cambiar configuración | No | No | No | Sí |
| Ocupar/liberar mesas, en fase futura | No | No | Sí | Sí |

Se usarán grupos y permisos Django para roles de negocio, junto con permisos por
acción y propiedad. `is_staff` permite acceso administrativo de Django; no es
por sí solo el rol de camarero ni la autorización para saltar antelación.
Los endpoints públicos serán la excepción explícita a una política cerrada.

Los listados del cliente se filtrarán por titular, las operaciones comprobarán
el objeto y el servicio verificará el actor. En DRF los permisos por objeto no
filtran automáticamente listados y la creación requiere una comprobación
específica. Se diseñarán las tres comprobaciones juntas.
[Referencia oficial de permisos](https://www.django-rest-framework.org/api-guide/permissions/#limitations-of-object-level-permissions).

Para gestionar reservas de invitados se propone una credencial aleatoria,
limitada a una reserva, revocable y almacenada de forma segura mediante
bibliotecas establecidas. El código de confirmación, el nombre o conocer el
teléfono no serán credenciales de gestión. Entrega, caducidad y recuperación
de ese acceso se aprobarán antes de habilitar autoservicio de invitados; hasta
entonces, las modificaciones se atenderán por personal autorizado. No se
presupone un servicio de SMS o correo inexistente.

La integración de sesión se resolverá antes de la API de personal. Se propone
servir frontend y API bajo el mismo origen, con sesión Django, cookies protegidas
y CSRF en las operaciones correspondientes. El alta pública también necesitará
protección frente a abuso. No se elige JWT ni se instala un proveedor por
anticipado. La autenticación identifica; los permisos anteriores autorizan.
[Referencia de sesión y CSRF en DRF](https://www.django-rest-framework.org/topics/ajax-csrf-cors/).

## 8. Estrategia de configuración centralizada

### 8.1. Versiones y condiciones confirmadas

PostgreSQL será la fuente persistente de configuración. El frontend consumirá
una representación pública versionada para horarios, plano y presentación; no
conservará otro conjunto de reglas predeterminadas como autoridad alternativa.
No se publicarán autores, datos personales ni información interna de historial.

Cada versión contendrá la política temporal y de capacidad, inventario completo
y todas las reglas de asignación. Se validará con las reglas equivalentes a
`validateRestaurantConfiguration` y con el esquema nuevo: primer inicio dentro
del horario, cuadrícula válida, último inicio efectivo, IDs y referencias
coherentes, capacidades y suma de sillas. La configuración utilizada por una
operación se convertirá en objetos inmutables del dominio.

Las reservas guardarán la versión de sus condiciones y sus intervalos absolutos.
Las nuevas solicitudes usarán la versión activa; las anteriores conservarán
duración, horario, mesas y contacto. Los límites físicos actuales se comprobarán
contra la suma de todos los compromisos afectados, también los confirmados con
versiones antiguas. No se mantendrán fondos de sillas separados por versión.

### 8.2. Proceso futuro de cambio por el encargado

1. Preparar una versión candidata y validarla estructuralmente, sin modificar la
   versión activa.
2. Previsualizar su impacto sobre reservas y recursos vigentes/futuros. Devolver
   conflictos identificados, regla afectada e intervalo, accesibles solo al
   encargado. La previsualización no garantiza que nada cambie después.
3. Al solicitar activación, comprobar permiso y versión esperada, bloquear el
   restaurante y repetir la comprobación con el estado actual de PostgreSQL.
4. Si hay incompatibilidades, rechazar la activación con un informe. Mantener
   la versión activa y todas las reservas. Resolverlas explícitamente o activar
   más adelante; no implementar todavía un programador de cambios futuros.
5. Si es compatible, activar de forma atómica, registrar quién/cuándo/motivo y
   actualizar la revisión de disponibilidad. La versión anterior se conserva.

### 8.3. Conflictos que deben detectarse

- Reducir sillas por debajo del pico comprometido o eliminar/trasladar una mesa
  con reservas pendientes. Reducir capacidad o cabeceras de una agrupación ya
  confirmada. No modificar la identidad histórica de la mesa para resolverlo.
- Cambiar apertura, primer inicio, cierre, zona horaria o cuadrícula de modo que
  excluya compromisos futuros. Se comparan instantes e intervalos guardados,
  sin reinterpretarlos automáticamente en la zona nueva.
- Reducir cupo de llegadas o cambiar tamaño/ancla de franja. Se reagruparán todos
  los inicios afectados según la cuadrícula candidata, incluso si pertenecen a
  versiones distintas; no basta con contar la misma cadena `HH:mm`.
- Cambiar capacidades, bandera de excepción o referencias de reglas de forma
  incompatible con una asignación mantenida. Las nuevas prioridades, por sí
  solas, no obligan a redistribuir una asignación que sigue siendo físicamente
  válida.

Cambiar la duración por defecto afecta solo a nuevas reservas: los finales
confirmados no se recalculan. Aumentar antelación no invalida reservas ya
aceptadas. La auditoría de compatibilidad usa funciones del mismo dominio para
recursos y condiciones, sin volver a ejecutar contra «ahora» la validación de
una alta online. No se cancela una reserva porque ya no cumpla un mínimo pensado
para nuevas solicitudes.

## 9. Integridad, concurrencia y confirmación definitiva

### 9.1. Protocolo único de escritura

La estrategia inicial será `transaction.atomic()` más `select_for_update()`
de la fila estable `Restaurant`, evaluado dentro de la transacción, con
aislamiento PostgreSQL `READ COMMITTED`. Todos los escritores de recursos o
configuración seguirán ese protocolo, incluidas cancelaciones, estados,
herramientas administrativas y la futura ocupación. El bloqueo serializa las
decisiones de disponibilidad del restaurante incluso con varios procesos.
Django y PostgreSQL mantienen los bloqueos de fila hasta finalizar la
transacción; una consulta normal no reserva recursos.
[Django: bloqueo de filas](https://docs.djangoproject.com/en/5.2/ref/models/querysets/#select-for-update),
[PostgreSQL: bloqueos](https://www.postgresql.org/docs/17/explicit-locking.html#LOCKING-ROWS).

Bloquear solo reservas ya existentes no protege un día vacío ni inserciones
nuevas. Bloquear solo mesas tampoco coordina los 42 asientos compartidos o las
llegadas de la misma franja en mesas diferentes. La fila común existirá antes
de aceptar tráfico, no se creará de manera improvisada durante la primera alta.

Secuencia de creación o modificación con efecto en disponibilidad:

1. Validar forma de entrada y permiso general; iniciar la transacción.
2. Obtener el bloqueo del restaurante antes de leer el estado de recursos o la
   configuración que fundamentará la decisión.
3. Resolver actor autorizado, canal e idempotencia. Si ya existe la misma
   operación válida, devolver el resultado guardado; si cambia su contenido,
   rechazar la reutilización de la clave.
4. Leer configuración activa y, si hay una edición, reserva y revisión esperada.
   Capturar una sola referencia temporal del servidor después de esperar el
   bloqueo; compartirla en toda la validación.
5. Consultar en la base primaria todos los bloques solapados y las llegadas de
   las franjas afectadas. No limitar la consulta a un día textual como hacen los
   mocks. Excluir el compromiso propio anterior en una edición.
6. Ejecutar el dominio: entradas, tiempo, cupos, pico de sillas, mesas libres y
   asignación. Aplicar solo la excepción de antelación derivada del permiso.
7. Validar el resultado completo y guardar reserva, bloque, asignaciones,
   evento, revisión e idempotencia dentro de la misma transacción.
8. Hacer commit y entonces responder con la confirmación. Un error revierte el
   conjunto, incluidas liberaciones o modificaciones parciales.

La autoridad es la configuración leída tras el bloqueo. Una versión esperada
desactualizada puede producir `409 CONFIGURATION_CHANGED` para que el cliente
revise condiciones, en lugar de confirmar otras silenciosamente. En una edición,
una revisión de reserva obsoleta produce `409 RESERVATION_CHANGED`, evitando que
dos empleados sobrescriban cambios aunque ambos se ejecuten secuencialmente.

La disponibilidad previa es orientativa y no crea una retención. Si dos
solicitudes quieren el último recurso, la segunda espera; después observa lo
confirmado por la primera y vuelve a calcular. Se aceptan ambas solo si juntas
siguen siendo compatibles. Una consulta GET no se convierte en garantía por
haber respondido instantes antes.

### 9.2. Restricciones e índices PostgreSQL

Se propone incorporar al implementar persistencia:

- Claves foráneas, códigos públicos únicos, revisión positiva, comensales/sillas
  positivos e intervalos con `fin > inicio`. Unicidad de mesa por bloque y de
  posición dentro del resultado.
- Exclusión sobre `TableAllocation`: misma mesa y solapamiento del intervalo
  `tstzrange` con límites `[)`, condicionada a `blocks_availability = true`.
  Intervalo y condición residen en esa fila: no dependen de un join al estado
  de la reserva. Bloque y proyecciones se sincronizan transaccionalmente.
- Índices de reservas por restaurante/inicio/estado, por cliente/inicio,
  eventos por reserva/instante, y recursos por restaurante e intervalo.
  El índice GiST de la exclusión ayuda con solapamientos por mesa.

PostgreSQL proporciona rangos de instantes y restricciones de exclusión; Django
expone `ExclusionConstraint` y la extensión `btree_gist` para combinar igualdad de
identificador con solapamiento. El soporte de la extensión se verificará al
elegir el entorno de base de datos.
[Rangos PostgreSQL](https://www.postgresql.org/docs/17/rangetypes.html#RANGETYPES-CONSTRAINT),
[Restricciones Django](https://docs.djangoproject.com/en/5.2/ref/contrib/postgres/constraints/).

La exclusión protege mesas, pero no suma sillas ni cuenta llegadas en otras filas.
Esos invariantes dependen del bloqueo común y la revalidación; no se presentan
como un simple `CHECK` por reserva. Las escrituras directas por ORM, admin,
operaciones masivas, scripts o SQL que eludan el servicio estarán prohibidas en
la aplicación. El usuario SQL de ejecución tendrá privilegios limitados; no se
afirma protección frente a un administrador que altere la base por fuera del
protocolo. Se probarán las coherencias entre bloque y asignaciones.

Cancelar, completar o marcar ausencia también toma el bloqueo y valida la
transición y proyección resultante. Liberar no requiere volver a cumplir la
antelación de alta. Restaurar o ampliar un compromiso ejecuta de nuevo la
comprobación completa de disponibilidad.

### 9.3. Duración del bloqueo y recuperación

Las transacciones serán breves: sin llamadas externas, esperas de interfaz ni
envíos de mensajes. Los efectos futuros derivados del commit se programarían
con `on_commit`; ese mecanismo no garantiza por sí solo entrega duradera de una
notificación. Django descarta el callback si la transacción se revierte.
[Referencia de transacciones](https://docs.djangoproject.com/en/5.2/topics/db/transactions/#performing-actions-after-commit).

Los timeouts de bloqueo o errores transitorios devolverán un fallo reintentable
sin prometer reserva. Los reintentos usarán la misma clave de idempotencia y una
transacción nueva, con lectura y validación nuevas. Los errores de integridad se
tratarán después del rollback, sin continuar usando una transacción rota.
No se usarán `skip_locked` ni locks en memoria como sustitutos del protocolo.

El bloqueo global limita el paralelismo de escritura, pero resulta razonable para
20 mesas. Se medirá su espera antes de considerar bloqueos por día o franja:
esa optimización necesitaría coordinar intervalos cruzados y cambios de
configuración sin debilitar las garantías actuales.

## 10. Contrato de API e integración futura con React

Rutas orientativas bajo `/api/v1`; se cerrará OpenAPI antes de conectar el
cliente. No son endpoints creados por este documento.

| Operación propuesta | Alcance |
| --- | --- |
| `GET /restaurant/configuration` | Configuración pública activa, versión e inventario necesario para presentar el plano y horario. |
| `GET /availability/slots` | Fecha y comensales; franjas disponibles/no disponibles. |
| `GET /availability/tables` | Fecha, hora, comensales y preferencia; plano, asignación y motivo, preservando el significado actual de `available`. |
| `POST /reservations` | Alta pública sin registro obligatorio. Contacto y selección; titularidad y origen resueltos en servidor. |
| `POST /staff/reservations` | Alta manual/telefónica autorizada; mismo servicio, actor registrado y política de personal. |
| Consulta/edición propia y comandos de cancelación | Cuenta propietaria o acceso de invitado específicamente autorizado; nunca un listado público. |
| Agenda y comandos operativos de personal | Modificación, llegada, finalización, ausencia y correcciones autorizadas; sin exponer historial general al camarero por defecto. |
| Previsualización/activación de configuración | Solo encargado; control de versión y comprobación transaccional de conflictos. |

Las consultas admitirán únicamente parámetros de selección. El navegador no
podrá imponer `reference`, reservas existentes, capacidades, permisos o una
configuración propia como en las pruebas locales. El reloj es del servidor.
Las consultas de personal aplicarán la misma autorización que su alta, para
mostrar correctamente horas que el flujo público no puede ofrecer.

Cada consulta compuesta leerá configuración, revisión y recursos en una
transacción breve de solo lectura con snapshot `REPEATABLE READ`, establecido
antes de las lecturas. Así no mezclará una configuración con recursos de un
estado posterior. No tomará el bloqueo de escritura ni creará una retención.
Devolverá versión, revisión de disponibilidad e instante de cálculo; la
confirmación seguirá revalidando bajo el protocolo de escritura `READ COMMITTED`
del apartado 9. PostgreSQL mantiene la misma vista entre lecturas de una
transacción `REPEATABLE READ`.
[Referencia de aislamiento](https://www.postgresql.org/docs/17/transaction-iso.html#XACT-REPEATABLE-READ).

La entrada de reserva usará fecha/hora local estrictas y preferencia automática
o específica. La respuesta de alta incluirá identificador, código público, estado
`confirmed`, condiciones e intervalo con offset explícito, asignación ordenada,
versión de configuración y revisión. Una respuesta pública no incluirá datos
de otras reservas, autores o historial. El código público no acredita acceso.

Los campos de asignación, estado, titular, autor y excepción serán de solo
lectura o se establecerán en comandos autorizados. No se aceptará un JSON de
`tableIds` del cliente como asignación definitiva.

Se conservarán los códigos de negocio del paso 1 y una estructura estable para
errores de campos. Se propone `400` para entrada inválida, `401/403` para
autenticación/permisos, `404` para objetos fuera del ámbito visible y `409` para
conflictos de disponibilidad, configuración, revisión o idempotencia. Los errores
de dominio nuevos no se camuflarán como `NO_VALID_COMBINATION`.

La validación de contacto se trasladará al servidor manteniendo como referencia
la actual: nombre recortado de 2–80, teléfono con `+` y 7–15 dígitos (el primero
distinto de cero) tras quitar espacios, paréntesis, puntos y guiones,
observaciones hasta 500. Se conservará también el valor original.
El límite HTML de 24 caracteres del teléfono no es
un validador del servidor. Habrá que fijar semántica Unicode y normalización
comunes antes de declarar paridad del contacto entre JavaScript y Python.

El adaptador del cliente conservará los pasos y la reconciliación de selecciones:
al fallar una hora borra hora/preferencia; al fallar solo una agrupación borra
preferencia; conserva contacto. Podrá mantener ese estado local y usar las
respuestas remotas para decidir compatibilidad. Ante un conflicto de confirmación
conservará contacto, actualizará disponibilidad y permitirá revisar la selección.
La confirmación visual llegará después de persistir, nunca al generar un código
local. Este trabajo de integración se hará en una etapa posterior.

## 11. Preparación de ocupación física — extensión futura

Una reserva promete recursos para un intervalo; una ocupación representa personas
sentadas. No se creará una reserva ficticia para clientes sin reserva ni se
mezclarán ausencias con estados de ocupación.

Se propone una futura `PhysicalOccupancy`, con restaurante, inicio real, fin
previsto, liberación efectiva, sillas utilizadas, empleado y vínculo opcional a
una reserva. Tendrá un `ResourceBlock` y una o varias mesas del registro común
`TableAllocation`:

- Si procede de una reserva, compartirá su bloque. Registrar llegada no sumará
  las mismas sillas o mesas como reserva y ocupación por separado.
- Una llegada sin reserva creará un bloque propio sin reserva. Se comprobarán
  mesas, sillas e intervalo contra reservas próximas mediante el mismo dominio
  de recursos. No consumirá el cupo de reservas por franja por defecto; esa
  decisión operativa deberá confirmarse antes de implementarla.
- Ocupar, añadir mesas, cambiar sillas, prolongar y liberar usarán el bloqueo del
  restaurante. Una prolongación detectará el siguiente compromiso y no lo
  desplazará o cancelará automáticamente.
- La hora prevista no será prueba de liberación real. Una ocupación abierta
  mantendrá el estado físico «ocupada» hasta liberarse. Se comprobará su duración
  prevista contra compromisos próximos y se detectará si sigue abierta al
  acercarse o sobrepasar el siguiente. No se cancelará ese compromiso ni se
  declarará la mesa libre automáticamente.
- Las observaciones de uso real se conservarán en `PhysicalOccupancy`, separadas
  de los intervalos exclusivos de compromisos admitidos. Una prolongación
  compatible puede ampliar `ResourceBlock` y sus asignaciones. Si ya invade otra
  reserva, se registra el sobrepaso real y el conflicto en el módulo físico, sin
  forzar un intervalo que violaría la exclusión de `TableAllocation` ni borrar
  la reserva siguiente. La exclusión protege compromisos; no niega hechos
  físicos que hayan ocurrido.
- El adaptador de disponibilidad combinará compromisos y observaciones activas
  mediante una vista de recursos del dominio. Una reserva y su ocupación se
  identificarán por el mismo bloque para contar una sola vez sus mesas y
  sillas; un grupo distinto con compromiso próximo seguirá siendo otro consumo.
  Un sobrepaso conocido impedirá nuevas operaciones incompatibles y exigirá
  resolución del personal. Las observaciones físicas no constituirán otro motor
  ni una segunda fuente de reservas.

La política de duración estimada, márgenes y tratamiento de ocupaciones abiertas
al consultar fechas futuras se aprobará antes de habilitar este módulo. También
se concretará el registro de conflictos y de mesas realmente utilizadas. Una
API no puede garantizar la hora de salida de personas sentadas; debe conservar
la realidad observada y distinguirla de lo prometido, sin declarar libres las
mesas por el mero vencimiento de una estimación.

El diseño permitirá un plano táctil con selección de una o varias mesas, acción
«Ocupar», introducción mínima de personas y «Liberar» con una operación atómica.
Se reutilizarán IDs y coordenadas del inventario y se devolverá el estado conjunto
necesario para actualizar el plano. Ni esa interfaz ni sus entidades, rutas o
acciones se implementan ahora.

## 12. Plan de migración TypeScript → Python

La migración separa equivalencia de reglas, persistencia e integración para
poder localizar diferencias sin sostener dos fuentes de verdad en producción.

| Fase propuesta | Trabajo y criterio de salida |
| --- | --- |
| Contratos de referencia | Extraer fixtures portables a partir de escenarios existentes, sin modificar sus resultados ni reemplazar los tests del paso 1. Documentar tipos, orden de IDs, códigos y configuración actual. |
| Motor físico puro | Portar capacidades, combinaciones, prioridades y desempates. Ejecutar los 17 escenarios exactos y regresiones de inventario heterogéneo contra Python. |
| Tiempo y disponibilidad | Portar cuadrícula, fechas, DST, antelación, barrido de sillas y cupos con reloj inyectado. Primero paridad con intervalos equivalentes a los mocks y valores actuales. |
| Adaptación persistente | Recibir intervalos reales con finales individuales, estados y recursos activos. Probar diferentes duraciones confirmadas coexistentes; no recalcularlas usando el default nuevo. |
| Política prevista | Incorporar primer inicio independiente, 60 minutos online y excepción autorizada del personal. Documentar estas diferencias deliberadas respecto al baseline del paso 1. |
| Servicios y API | Integrar el motor verificado con transacciones, permisos, versiones e idempotencia; validar antes de guardar. |
| Sustitución del cliente | Conectar el servicio HTTP detrás de los puntos existentes. Retirar de la ruta productiva los mocks y la decisión de negocio local cuando el servidor sea autoridad. Conservar fixtures/historial de referencia. |

Durante el portado, TypeScript y Python pueden compararse fuera de producción
con las mismas entradas y referencia. No se necesita un servidor Node adicional
ni que Django invoque el navegador para decidir reservas. Una vez conectado,
React no confirmará reservas basándose en el motor local ni ofrecerá una
confirmación simulada como alternativa cuando la API falle.

Precauciones concretas del portado:

- Python admite booleanos como subclase de entero; se rechazarán donde hoy se
  exige un número entero de comensales, mesas o minutos. No se aceptarán cadenas
  numéricas mediante coerciones permisivas del serializer. Los dígitos de los
  formatos seguirán siendo ASCII; no se ampliará el contrato usando expresiones
  regulares Unicode más permisivas.
- No se perderá el orden de listas al usar conjuntos, consultas ORM sin orden
  o mapas JSON cuyas claves numéricas pasan a ser texto.
- `zoneinfo` requiere comprobar la correspondencia local → UTC → local y la
  unicidad de instantes; construir un `datetime` con zona no basta para rechazar
  huecos o repeticiones. Se compararán las regresiones temporales existentes.
  [Zona IANA y `fold`](https://docs.python.org/3/library/zoneinfo.html#using-zoneinfo),
  [PEP 495: horas inválidas](https://peps.python.org/pep-0495/#mind-the-gap).
- La suma de duración y las diferencias de antelación se harán sobre instantes
  UTC. La aritmética de `datetime` sobre una misma zona puede seguir el tiempo
  de pared e ignorar la transición DST; no sustituirá la duración absoluta.
  [Aritmética de `datetime`](https://docs.python.org/3/library/datetime.html#datetime-objects).
- Se fijarán datos de zonas para pruebas reproducibles: ICU/Intl y `zoneinfo`
  pueden diferir en offsets históricos. Se probarán años 1–99, segundos de
  offsets históricos y desbordamientos cerca de 0001/9999, sin recortar el
  contrato silenciosamente.
- La configuración Python será inmutable durante cada operación. No se copiará
  el comportamiento de referencias mutables de la fábrica TypeScript como
  mecanismo de gestión de configuración persistente.

## 13. Estrategia de pruebas y evidencia

### 13.1. Base del paso 1

Se mantienen intactas las cuatro suites de [frontend/tests](../frontend/tests/):

| Suite | Referencia para la migración |
| --- | --- |
| `reservation.service.test.ts` | Reglas, servicio, configuración, reducer, 17 escenarios JSON, 1.320 comparaciones plano/servicio y 92.928 evaluaciones de muestras. |
| `tableAssignment.regression.test.ts` | Inventario heterogéneo, ampliación de grupos, cabeceras reales, prioridades e inmutabilidad. |
| `reservationClock.regression.test.ts` | Una referencia por operación, fronteras temporales, reloj nuevo al confirmar y coherencia de consultas compuestas. |
| `reservationDate.regression.test.ts` | Fechas civiles, zonas extremas, DST, bisiestos, años 1–99 y offsets históricos. |

El inventario de código genera 181 casos en 12 grupos; no todos son declaraciones
literales porque hay bucles. La simulación cubre `12 × 8 × 22 × 22 × 2 = 92.928`
combinaciones seleccionadas, no todos los subconjuntos posibles de mesas. La
suite no renderiza React ni prueba red, persistencia, permisos o concurrencia.

Verificación realizada para esta propuesta: `npm test` correcto con Node
`22.22.2` y npm `10.9.7`, incluida comprobación de tipos. La salida de esta
ejecución informó cuatro archivos aprobados y cero fallos; el recuento de 181
casos procede del inventario, no de un desglose emitido en esa ejecución. No se
instalaron dependencias ni se modificaron pruebas del paso 1.

### 13.2. Cobertura futura por capas

| Capa | Casos necesarios antes de aceptar la etapa correspondiente |
| --- | --- |
| Dominio puro | Fixtures idénticos TS/Python, resultados y orden exactos, precedencia, todas las capacidades y prioridades, configuraciones alternativas, reloj fijo y ausencia de mutaciones. |
| Tiempo | 13:00 frente a apertura 12:00, límite exacto de 60 minutos, bypass solo de personal, rechazo del minuto actual, límites `[inicio, fin)`, DST y extremos de fechas. |
| Intervalos persistidos | Reservas con duraciones distintas, límites en fronteras, sillas coincidentes frente a solapamientos parciales y consultas que no dependan del mismo día textual. |
| Modelos e integridad | FKs, unicidades, intervalos válidos, asignaciones ordenadas, sincronización bloque/mesas, exclusión PostgreSQL e historial conservado. |
| API y permisos | Invitado sin cuenta, titular propio, acceso a reserva ajena denegado, listados filtrados, intento de falsificar origen/autor/bypass y separación cliente/camarero. |
| Contacto e identidad | Normalización sin perder original, perfil que cambia sin alterar reservas, autocompletado revisable y ausencia de asociación por simple coincidencia de teléfono. |
| Estados e historial | Transiciones válidas/inválidas, repetición idempotente, corrección auditada, liberación y restauración revalidada, ausencias de invitados/registrados y contador sin duplicados. |
| Configuración | Vista previa frente a activación concurrente, versión obsoleta, sillas reducidas, mesa retirada, cuadrícula cambiada y duración nueva sin alterar reservas anteriores. |
| Integración React | Reconciliación remota, contacto conservado ante conflicto, doble clic/reintento, confirmación solo tras respuesta persistida y ausencia de fallback simulado. |
| Ocupación, cuando se desarrolle | Sin doble consumo al llegar, varias mesas, sillas, llegada sin reserva, ocupación abierta, prolongación y conflicto con reserva próxima. |

### 13.3. Concurrencia real en PostgreSQL

Se usarán conexiones independientes, sincronización controlada y
`TransactionTestCase` o equivalente transaccional. SQLite y pruebas de dominio
no demuestran el comportamiento del bloqueo o la exclusión. Django advierte que
`TestCase` envuelve cada prueba en una transacción y puede ocultar un uso
incorrecto de `select_for_update()` fuera de `atomic()`.
[Referencia de pruebas de bloqueo](https://docs.djangoproject.com/en/5.2/ref/models/querysets/#select-for-update).

Los escenarios deben comprobar el estado final confirmado, no solo códigos HTTP:

1. Dos altas sobre la misma última mesa, incluso sin reservas previas.
2. Altas en mesas distintas cuyo pico conjunto superaría las 42 sillas.
3. Altas compatibles físicamente que juntas excederían dos llegadas por franja.
4. Dos altas compatibles que sí deben confirmarse, y reservas consecutivas que
   reutilizan una mesa exactamente en el límite.
5. Edición o reactivación simultánea con otra alta, sin contar dos veces el
   compromiso propio y sin perder la reserva original si falla.
6. Activación de configuración simultánea con alta/cambio, y cancelación que
   libera antes de la revalidación de otra solicitud.
7. Dos envíos con la misma clave que generan una sola reserva; misma clave con
   contenido distinto que se rechaza; respuesta perdida y reintento posterior.
8. Dos empleados con la misma revisión de reserva: uno cambia y el otro recibe
   conflicto, sin sobreescribirlo.
9. Error al escribir asignaciones o evento que revierte también reserva y bloque;
   espera de bloqueo que cruza el mínimo de antelación y usa el reloj actualizado.

## 14. Etapas siguientes propuestas

La secuencia del diseño aprobado se amplía con el paso 2.8 de pruebas integrales
y auditoría final. Cada etapa debe terminar con un resultado verificable antes
de pasar a la siguiente.

| Etapa | Alcance y salida revisable |
| --- | --- |
| 2.2 — Arranque técnico | Elegir versiones, hacer operativos settings/manage/ASGI/WSGI, dependencias, PostgreSQL local y CI. Resolver usuario intercambiable antes de migrar; sin registro de clientes ni paneles. Salida: backend mínimo arrancable y pruebas conectadas a PostgreSQL. |
| 2.3 — Motor Python | Contratos y portado puro físico/temporal con paridad del paso 1. Después incorporar explícitamente 13:00/60 minutos y políticas de actor. Salida: fixtures equivalentes y diferencias previstas probadas, sin cambio del frontend. |
| 2.4 — Persistencia y transacciones | Inventario/configuración versionada, reservas, recursos, eventos, idempotencia, restricciones y protocolo común. Salida: pruebas de intervalos individuales, cambios de configuración y concurrencia reales. |
| 2.5 — API de reservas | DRF público, configuración, disponibilidad y creación confirmada. Contratos y errores documentados. Salida: reserva persistida sin registro y conflicto concurrente resuelto correctamente. |
| 2.6 — Integración web | Implementar adaptador en puntos existentes y conectar asistente/pie a la configuración del servidor. Salida: reserva real completa, recuperación ante conflicto y retirada de la autoridad local/mocks en producción. |
| 2.7 — Operación del personal | Sesión y permisos, API manual/telefónica, llegadas/ausencias y edición. Panel del camarero y botón «Reservar mesa» en una entrega propia, después de validar la API. |
| 2.8 — Pruebas integrales y auditoría final | Verificar de extremo a extremo las funcionalidades entregadas: contratos web/API, permisos, persistencia, configuración e integridad concurrente en PostgreSQL. Revisar seguridad, instrucciones de despliegue y documentación; registrar riesgos y trabajo fuera de alcance antes del cierre. No adelanta funciones aún no implementadas. |
| Posteriores, con alcance separado | Cuentas y autoservicio, historial personal y contador de ausencias; panel del encargado y configuración; ocupación física táctil; estadísticas; puntos y recompensas. No se presuponen implementaciones simultáneas. |

La autenticación mínima necesaria para personal y la reserva de `AUTH_USER_MODEL`
no obligan a adelantar el producto completo de usuarios. Las referencias de
titular, eventos e intervalos permiten añadirlo sin rediseñar reservas. Puntos y
recompensas podrán consumir eventos de reservas completadas cuando se aprueben
sus reglas; no se crean saldos, tablas o automatismos ahora.

## 15. Decisiones pendientes y riesgos

Las decisiones de negocio del encargo —Django/DRF/PostgreSQL, reserva sin cuenta,
confirmación automática, recursos compartidos, roles y excepción de antelación
del personal— se toman como aprobadas. Lo siguiente precisa el diseño o condiciona
etapas futuras, sin bloquear la entrega documental del paso 2.1.

| Decisión o riesgo | Propuesta y momento de resolver |
| --- | --- |
| Versiones y despliegue | Selección fijada en el paso 2.2 y documentada en la guía del backend. Mantener sus actualizaciones de seguridad y comprobar el entorno de despliegue real antes de publicarlo; no deducir versiones instaladas de las referencias de este diseño. |
| Modelo de usuario y sesión | El paso 2.2 establece `accounts.User` antes de primeras migraciones y la base de autenticación de DRF. El paso 2.7 incorpora permisos y sesión del personal. Registro, recuperación y perfiles de clientes permanecen como producto futuro. |
| Primer inicio y antelación | Implementados y probados desde 2.3: primer inicio configurable inicialmente a las 13:00 y 60 minutos online. El motor TypeScript histórico conserva su referencia original. |
| Llegadas y ausencias | Aprobar margen de llegada, instante a partir del que marcar ausencia, cómputo de cupo por estado y permisos de corrección. Propuesta inicial: ausencia manual desde el inicio y cupo contado para confirmed/arrived/completed; sin penalizaciones automáticas. |
| Edición/cancelación del cliente | Aprobar plazos y campos editables antes de autoservicio. La autorización propia no supone poder reabrir estados terminales o saltarse disponibilidad. |
| Gestión de invitados | Aprobar entrega, caducidad y recuperación de credencial de gestión. Hasta habilitarla, canal de personal; nunca código visible o teléfono como prueba de propiedad. |
| Configuración incompatible | Rechazo de activación y resolución explícita como comportamiento inicial. Programación por fecha o excepciones a compromisos existentes requerirían otro diseño aprobado. |
| Alcance temporal | Sin horizonte máximo ni servicios que crucen medianoche en el paso 1. Si se añaden, hacerlo expresamente; aun así las consultas persistentes usarán intervalos absolutos completos. |
| Portado de fechas y contacto | Riesgo de coerciones, Unicode, datos IANA y extremos de `datetime`. Resolver con fixtures comparativos; no ocultar diferencias estrechando el contrato. |
| Protocolo de escritura eludido | Sillas/cupos no están protegidos por una exclusión de mesas. Centralizar servicios, controlar permisos SQL y admin, y probar todos los caminos de escritura. |
| Tiempo de cálculo y bloqueo global | Medir asignación y espera en PostgreSQL real. El test de tiempos actual no es carga ni establece un objetivo de latencia. Optimizar solo con evidencia y preservando invariantes. |
| Contacto e historial | Aprobar retención, anonimización y datos visibles por rol antes de producción. Evitar datos personales en logs técnicos y respuestas públicas de disponibilidad. |
| Ocupación real | Fijar estimación, margen, consulta futura de ocupaciones abiertas, registro de sobrepasos/conflictos, cupo para llegadas sin reserva y liberación parcial antes de construirla. La observación física debe poder registrar un sobrepaso sin violar la exclusión de compromisos ni borrar la reserva siguiente. |
| Recompensas y estadísticas | Reglas y agregados pendientes. Derivarlos de reservas/eventos cuando se aborde cada función; no añadir reglas o contadores anticipados. |

El diseño del paso 2.1 está aprobado como referencia del desarrollo. El paso 2.2
implementa el arranque técnico, el 2.3 el motor Python y el 2.4 la persistencia y
las transacciones. Los pasos 2.5–2.7 implementan API, integración y operativa;
el informe 2.8 documenta el estado final y su verificación. Los informes de cada entrega distinguen lo implementado
de las extensiones futuras descritas aquí.
