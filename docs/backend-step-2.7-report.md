# Informe del paso 2.7 — revisión de operativa del personal

Fecha: 28 de diciembre de 2026. Rama: `feat/paso-2-7-operativa-personal`.
Base revisada: `11bbfcb5de3274815333f4ce61c2269180422aae`.
Se conservan el motor, los servicios transaccionales, los estados y el panel
implementados en esa base. Esta revisión corrige los recibos, la pérdida de
acceso y el selector de mesas. No avanza al paso 2.8 ni integra en `main`.

## Correcciones

1. **Recibos e inventario originales.** Las altas y modificaciones capturan una
   copia inmutable de configuración e inventario mediante
   `captureConfirmationConditions`. Se reutiliza `confirmedReservation` para
   comprobar fecha/hora, intervalo, duración, offsets, grupo, configuración y
   preferencia. Se contrasta además cada ID interno con su número visible y zona.
   Las alternativas automáticas válidas se aceptan aunque difieran de consultas
   previas. Contacto y origen se contrastan con la intención original.
2. **Transiciones.** Se guarda una fotografía serializada inmutable de la reserva
   origen. Llegada, finalización, cancelación y ausencia comprueban ID, código,
   estado/revisión y la conservación de titular, autor, contacto, origen,
   configuración, preferencia, fecha/hora, intervalo y asignación ordenada. El
   recibo ampliado reutiliza el serializer de confirmación, incluidas las
   adaptaciones de fotografías antiguas. No se interpreta un 201 incoherente como
   éxito ni se borra su cuerpo/clave idempotentes.
3. **Sesión y permisos.** Una denegación durante incertidumbre retira sesión
   visual, agenda y formularios. La intención privada queda solo en memoria.
   Se permite comprobar sesión y cerrarla con CSRF incluso tras revocar el rol.
   La identidad se verifica por ID, no por nombre: otra cuenta no recibe agenda
   ni puede reenviar ese intento. La misma cuenta autorizada puede renovar CSRF
   y repetir explícitamente el cuerpo/clave originales bajo el mismo ámbito
   `user:ID`. Si no puede recuperar acceso, o hay conflicto de clave, se requiere
   al encargado antes de registrar una operación equivalente.
4. **Mesas disponibles.** El formulario consulta el endpoint operativo existente
   al elegir fecha/hora/grupo y al cambiar preferencia. Usa `reservation_id` al
   modificar, deshabilita mesas incompatibles y mantiene automática por defecto.
   Descarta respuestas canceladas/obsoletas y comprueba versión e inventario.
   Actualiza cada 30 segundos mientras está visible/conectado. Si la mesa elegida
   deja de estar disponible, conserva la elección y exige revisarla. El motor
   conserva la validación definitiva y atómica al guardar.
5. **Contrato y documentación.** OpenAPI 1.2.0 añade campos obligatorios de
   intervalo/offsets/preferencia/referencias de titular/autor a los recibos y agenda
   privados, y documenta logout independiente del permiso operativo. Se mantiene
   `additionalProperties: false`, formatos, restricciones y las pruebas de contrato.
   Este archivo resuelve el enlace previamente roto.

## Responsabilidades y decisiones

`staff/services.py` presenta datos autorizados sin duplicar decisiones del motor.
Las referencias internas de titular/autor solo se usan para integridad y no se
muestran como perfiles de clientes ni se aceptan en escrituras. La API pública
mantiene su lista de campos y su protección de datos.

`staffFlow.ts` conserva intención, identidad y condiciones, valida recibos y
controla recuperación. `StaffPage` desmonta formularios al cambiar de identidad.
`StaffReservationForm.tsx` presenta disponibilidad remota; `staff-api.ts` reutiliza
los decodificadores públicos y transporte existente. No se añaden reglas físicas
en JavaScript, credenciales alternativas, penalizaciones, puntos o almacenamiento
personal persistente.

Las modificaciones conservan el bloqueo del restaurante, revisión esperada,
exclusión GiST, eventos e idempotencia ya existentes. No se requieren migraciones
nuevas en esta revisión.

## Regresiones

- Mesas inexistentes, números visibles incorrectos y zonas incompatibles.
- Alternativas automáticas válidas y configuración/inventario modificados durante
  un POST en vuelo.
- Las cuatro transiciones frente a cambios indebidos de fecha/hora, intervalo,
  grupo, contacto, notas, titular, autor, origen, configuración, preferencia y mesas.
- Reintentos exactos después de un recibo incoherente, sin publicar éxito previo.
- Revocación durante incertidumbre, retirada inmediata de datos privados,
  comprobación y cierre de sesión, reautenticación segura y bloqueo de otra cuenta.
- Disponibilidad real del selector, mesas ocupadas durante la edición, exclusión
  propia, respuestas antiguas y cambios de versión.
- PostgreSQL y OpenAPI verifican los recibos ampliados, conservación de identidad
  y resultado idempotente después de reautenticar al mismo empleado.
- Integración React/Django/PostgreSQL: el recorrido de tablet altera deliberadamente
  el número visible de un recibo tras un commit real; móvil pierde la respuesta.
  Ambos recuperan el mismo resultado con dos intentos y una sola edición persistida.

## Verificaciones locales

Las suites se ejecutan con Python 3.14.11, Node 22.22.2, PostgreSQL 17.12 y las
versiones fijadas del proyecto. PostgreSQL, Chromium y sus bibliotecas se prepararon
bajo `/tmp`; los tests usan una base `test_` creada/eliminada por Django, separada
de la base de desarrollo. No se modifican sus datos ni credenciales.

| Comprobación | Resultado real |
| --- | --- |
| `npm test` | Correcto: 8 archivos de pruebas TypeScript; 27 casos específicos de `staffFlow.test.ts`. |
| Motor Python aislado | 107 pruebas correctas. |
| Django + PostgreSQL | 299 pruebas correctas, incluidas concurrencia, seguridad y contratos. |
| Validación OpenAPI | Correcta dentro de Django: respuestas HTTP reales con `OAS30Validator`, sin relajar esquemas. |
| Playwright con API controlada | 73 recorridos correctos: escritorio, móvil y tablet. |
| React + Django + PostgreSQL real | 2 pruebas Django orquestadoras correctas: 6 recorridos públicos y 2 de personal. |
| ESLint | Correcto, sin errores ni avisos. |
| `npx tsc -b` | Correcto, incluidos frontend, pruebas y Playwright. |
| Build | Correcto con Vite. |
| `check --database default` | Correcto, sin incidencias. |
| `migrate --check` | Correcto; migraciones aplicadas. |
| `makemigrations --check --dry-run` | Correcto: no hay cambios de modelos pendientes. |
| `pip check` | Correcto, sin dependencias incompatibles. |
| `check --deploy --fail-level WARNING` | Correcto con el perfil endurecido de ejemplo, sin afirmar un despliegue. |
| `git diff --check` | Correcto. |

Los logs de errores internos en tests corresponden a fallos inyectados para
comprobar rollback y respuestas seguras; no son fallos de la suite. No se
exceptúan ni desactivan pruebas. GitHub Actions ejecuta CI por push; su estado
para el SHA publicado se comprueba y se enlaza en la entrega.

## Límites operativos

Cerrar o recargar el navegador pierde el intento guardado en memoria. Si no se
puede recuperar con la identidad original, hay que comprobarlo con el encargado
antes de repetir una operación equivalente. No se habilita recuperación por
código, almacenamiento personal en el navegador o transferencia de intentos a
otro usuario.

La limitación de login sigue siendo aproximada por caché DRF; varios workers
requieren el backend compartido y el proxy documentados. No se afirma una prueba
de carga ni un despliegue. El panel de configuración del encargado, la vinculación
web de cuentas nuevas y las funciones de puntos/penalizaciones mantienen su
alcance posterior.

## Archivos de esta revisión

- [`backend/apps/staff/services.py`](../backend/apps/staff/services.py)
- [`backend/apps/staff/tests/test_api.py`](../backend/apps/staff/tests/test_api.py)
- [`backend/apps/staff/views.py`](../backend/apps/staff/views.py)
- [`docs/backend-step-2.7-report.md`](backend-step-2.7-report.md)
- [`docs/reservation-api.openapi.json`](reservation-api.openapi.json)
- [`docs/staff-operations.md`](staff-operations.md)
- [`frontend/e2e/staff.browser.spec.ts`](../frontend/e2e/staff.browser.spec.ts)
- [`frontend/e2e/staff.live.spec.ts`](../frontend/e2e/staff.live.spec.ts)
- [`frontend/src/hooks/useStaff.ts`](../frontend/src/hooks/useStaff.ts)
- [`frontend/src/pages/staff/StaffPanel.tsx`](../frontend/src/pages/staff/StaffPanel.tsx)
- [`frontend/src/pages/staff/StaffReservationForm.tsx`](../frontend/src/pages/staff/StaffReservationForm.tsx)
- [`frontend/src/services/staff-api.ts`](../frontend/src/services/staff-api.ts)
- [`frontend/src/services/staffFlow.ts`](../frontend/src/services/staffFlow.ts)
- [`frontend/src/types/staff.type.ts`](../frontend/src/types/staff.type.ts)
- [`frontend/tests/staffFixtures.ts`](../frontend/tests/staffFixtures.ts)
- [`frontend/tests/staffFlow.test.ts`](../frontend/tests/staffFlow.test.ts)
