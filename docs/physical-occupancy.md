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

## Sincronización del E2E real

En `occupancy.live.spec.ts`, el clic en «Prolongar 15 minutos» inicia un POST
asíncrono. Una consulta inmediata del plano puede leer todavía la revisión 3,
antes del commit de la prolongación. El escenario espera la respuesta del POST
de esa ocupación, exige `201` y revisión 4, y espera el cierre del editor antes
de consultar el plano. La lectura debe coincidir con el recibo persistido.
Se mantienen el final estimado a 60 minutos del instante inicial, los cinco
eventos del grupo sin reserva y las comprobaciones finales de PostgreSQL.

La prueba de regresión de llegadas futuras conserva el rechazo
`409 OCCUPANCY_CONFLICT` en plano y agenda cuando el intervalo físico desde
ahora hasta el final confirmado atraviesa otra reserva de la misma mesa.
Comprueba también que el rechazo no modifica reservas, recursos, revisiones,
idempotencia ni eventos, y que no crea ocupaciones.

## Verificación anterior de las reglas físicas

- 208 pruebas de personal, API y persistencia sobre PostgreSQL 17.12, con
  `manage.py test apps.staff.tests apps.reservations.tests_api
  apps.reservations.tests_persistence --exclude-tag=performance`. La prueba de
  rendimiento también pasó en la batería ampliada anterior.
- 308 pruebas frontend (`npm test`), tipos de navegador, build y lint correctos.
- 30 pruebas Playwright de ocupación, llegadas y reintentos, en escritorio,
  móvil y tablet. OpenAPI valida peticiones y respuestas reales de las llegadas.
- Sin migraciones pendientes; `manage.py check --database default` correcto.

La comprobación de visibilidad de `staff.browser.spec.ts` cuenta por separado
las consultas de agenda y plano desde `7ba801e`, integrado en `main` antes de
esta corrección de los E2E reales.

## Verificación de los E2E de fase 5

Validación local del 2 de enero de 2027 con Python 3.14.11, Node.js 22.22.2,
PostgreSQL 17.12 y las dependencias fijadas:

- 381 pruebas en `manage.py test`, incluida la nueva regresión y rendimiento.
- 107 pruebas del dominio y equivalencia con TypeScript ejecutadas también
  mediante `python -m unittest discover -s apps/reservations/tests -t . -v`.
- 308 pruebas frontend, lint y build correctos tras `npm ci`.
- 164 pruebas Playwright con API controlada, ejecutadas separadamente de la
  suite live.
- Los cinco casos Django de `manage.py test e2e.browser_scenarios --verbosity 2`
  completos sobre una base PostgreSQL `test_`, con Chromium y verificaciones
  posteriores de persistencia. Los dos casos corregidos pasaron además en una
  ejecución específica junto con la nueva regresión de llegadas futuras.
- `pip check`, `check --database default`, migraciones aplicadas, ausencia de
  migraciones pendientes y `check --deploy --fail-level WARNING` correctos con
  el perfil de producción de CI.
