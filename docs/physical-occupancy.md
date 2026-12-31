# Ocupación física

El plano y la agenda utilizan los mismos recursos, motor de asignación, bloqueo
transaccional, revisiones e idempotencia. Una ocupación conserva sus mesas hasta
una liberación expresa; vencer la estimación nunca finaliza la visita.

Una estimación vencida se proyecta hasta el cierre del servicio del día actual,
en la zona horaria de la configuración activa. Después del cierre sigue
representando la presencia en el instante consultado. La proyección se recalcula
en cada lectura: bloquea mesas y sillas incompatibles durante ese servicio sin
reservarlas indefinidamente para días posteriores. Las estimaciones explícitas
vigentes conservan su propio final, incluso cuando abarcan otra fecha. Ninguna
de estas lecturas modifica la ocupación, sus recursos persistidos o su historial.

## Llegadas desde el plano y la agenda

- Plano: `POST /api/v1/staff/occupancies/`, con `reservation_id`,
  `expected_reservation_revision` y `expected_configuration_id`.
- Agenda: `POST /api/v1/staff/reservations/{reservation_id}/arrive/`, con
  `expected_revision`. La ruta administrativa equivalente aplica las mismas reglas.
- Ambos admiten `duration_minutes` opcional: entero entre 1 y 1440, contado
  desde el instante de la llegada. El campo también se puede ajustar en ambas
  interfaces; dejarlo vacío conserva el final originalmente confirmado.

Por defecto, el inicio físico es el instante de registro y la estimación termina
en `reservation.ends_at`. Llegar cinco minutos tarde no añade otros cinco minutos
al final, ni crea un conflicto con la siguiente reserva contigua. Un cambio
posterior de la duración general tampoco altera ese final confirmado. Si el
intervalo confirmado ya terminó, se exige una duración explícita
(`OCCUPANCY_ESTIMATE_REQUIRED`).

La reserva mantiene intervalo, duración, asignación, recursos originales e
historial. Su bloque previsto deja de bloquear al crearse el bloque físico,
evitando contar dos veces las mesas o las sillas. La llegada conserva el cupo de
la reserva. Se revalidan los recursos reales; una mesa con otra ocupación activa
no puede asignarse aunque su estimación haya vencido.

## Sobrepasos reales

`POST /api/v1/staff/occupancies/{occupancy_id}/edit/` admite
`confirm_conflicts: true` para registrar una estimación incompatible con reservas
o con las sillas consumidas por otros grupos ya presentes. El evento guarda
conflictos y tiempo de sobrepaso; las reservas y los demás grupos se conservan.

La confirmación solo reconoce los recursos que el grupo ya ocupa: las mesas
deben mantenerse o reducirse y los comensales no pueden aumentar. Si se añaden
mesas, se traslada el grupo o aumentan los comensales, la operación vuelve a
pasar todas las comprobaciones ordinarias, aunque incluya esa confirmación.
Una operación incompatible se rechaza sin modificar reservas, ocupaciones,
recursos, revisiones ni eventos. Otra ocupación activa de la misma mesa siempre
impide el cambio.

Las regresiones se encuentran en `backend/apps/staff/tests/test_occupancy.py`;
las pruebas de navegador cubren los campos de llegada y la confirmación desde
el plano. El contrato completo está en
[OpenAPI](reservation-api.openapi.json).

## Verificación de la corrección

- 208 pruebas de personal, API y persistencia sobre PostgreSQL 17.12, con
  `manage.py test apps.staff.tests apps.reservations.tests_api
  apps.reservations.tests_persistence --exclude-tag=performance`. La prueba de
  rendimiento también pasó en la batería ampliada anterior.
- 308 pruebas frontend (`npm test`), tipos de navegador, build y lint correctos.
- 30 pruebas Playwright de ocupación, llegadas y reintentos, en escritorio,
  móvil y tablet. OpenAPI valida peticiones y respuestas reales de las llegadas.
- Sin migraciones pendientes; `manage.py check --database default` correcto.

La batería general de navegador detectó un fallo previo en
`staff.browser.spec.ts`: «nuevas reservas aparecen automáticamente y la pestaña
oculta suspende consultas». Espera una única petición al recuperar visibilidad,
pero plano y agenda actualizan por separado. Se reprodujo también en una copia
del commit original de la rama; no se modifica en esta corrección.
