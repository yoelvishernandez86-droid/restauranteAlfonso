/**
 * Evita rechazos interiores causados por tratar todas las mesas como idénticas.
 * Cada escenario usa un inventario propio con capacidades habituales modificadas,
 * manteniendo las prioridades y las restricciones físicas del motor compartido.
 * Contrasta ampliación convencional, cabeceras reales como último recurso,
 * selección obligatoria, sillas globales y estabilidad entre configuraciones.
 * Los casos se ejecutan sin reloj, reservas persistidas ni dependencias de React.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  createRestaurantConfiguration,
  DEFAULT_RESTAURANT_CONFIGURATION,
  validateRestaurantConfiguration,
} from "../src/services/reservationConfig.ts";
import type { RestaurantConfiguration } from "../src/services/reservationConfig.ts";
import { getTableAssignmentResult } from "../src/services/tableAssignmentEngine.ts";
import type { TablePreference } from "../src/types/reservation.type.ts";

/**
 * Crea un inventario independiente y ajusta el stock a las sillas físicas presentes.
 * @param chairCounts - Número de sillas habituales que sustituir por identificador.
 * @param overrides - Reglas alternativas de reserva o de capacidad/prioridades.
 * @returns Configuración nueva que el propio escenario exige que sea válida.
 */
function configurationWithChairs(
  chairCounts: Readonly<Record<number, number>>,
  overrides: {
    reservation?: Partial<RestaurantConfiguration["reservation"]>;
    assignment?: Partial<RestaurantConfiguration["assignment"]>;
  } = {},
): RestaurantConfiguration {
  const tables = DEFAULT_RESTAURANT_CONFIGURATION.tables.map((table) => ({
    ...table,
    normalChairCount: chairCounts[table.id] ?? table.normalChairCount,
  }));
  const configuration = createRestaurantConfiguration({
    tables,
    reservation: {
      totalChairs: tables.reduce((sum, table) => sum + table.normalChairCount, 0),
      ...overrides.reservation,
    },
    assignment: overrides.assignment,
  });
  assert.deepEqual(validateRestaurantConfiguration(configuration), []);
  return configuration;
}

/**
 * Consulta solo el cálculo físico con todas sus dependencias explícitas.
 * @param configuration - Inventario, capacidades y prioridades de este escenario.
 * @param freeTableIds - Mesas utilizables durante toda la reserva hipotética.
 * @param guestCount - Personas que debe sentar el motor.
 * @param preference - Mesa obligatoria o elección automática, que es el valor inicial.
 * @param occupiedChairs - Sillas consumidas por otros grupos, inicialmente cero.
 * @returns Asignación discriminada o el motivo de rechazo que devuelve el motor.
 */
function assign(
  configuration: RestaurantConfiguration,
  freeTableIds: readonly number[],
  guestCount: number,
  preference: TablePreference = { kind: "automatic" },
  occupiedChairs = 0,
) {
  return getTableAssignmentResult({
    configuration,
    freeTableIds,
    guestCount,
    preference,
    occupiedChairs,
  });
}

/**
 * Congela una copia del escenario para que una mutación accidental falle al escribir.
 * @param value - Objeto o colección sin ciclos, creado expresamente por las pruebas.
 * @returns La misma referencia con sus objetos descendientes congelados.
 */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/**
 * Las mesas heterogéneas obligan a evaluar capacidad real antes de descartar tamaños.
 * Las soluciones convencionales de cualquier tamaño conservan prioridad sobre las
 * excepcionales, aunque estas últimas necesiten menos mesas.
 */
describe("regresiones de agrupación interior con capacidades individuales", () => {
  it("agrupa 11, 12 y 13 para cuatro personas cuando la mesa 11 tiene una silla", () => {
    const configuration = configurationWithChairs({ 11: 1 });
    assert.equal(configuration.reservation.totalChairs, 41);
    const result = assign(configuration, [11, 12, 13], 4, {
      kind: "specific",
      tableId: 11,
    });

    assert.equal(result.reason, null);
    assert.deepEqual(result.assignment?.tableIds, [11, 12, 13]);
    assert.equal(result.assignment?.requiredTables, 3);
    assert.equal(result.assignment?.headSeatsUsed, 0);
    assert.equal(result.assignment?.isExceptional, false);
  });

  it("amplía la selección automática cuando todas las parejas tienen capacidad insuficiente", () => {
    const configuration = configurationWithChairs({ 11: 1, 12: 1, 13: 1 });
    const result = assign(configuration, [11, 12, 13], 3);

    assert.deepEqual(result.assignment?.tableIds, [11, 12, 13]);
    assert.equal(result.assignment?.isExceptional, false);
    assert.equal(result.assignment?.headSeatsUsed, 0);
  });

  it("prefiere cuatro mesas convencionales a dos mesas con cabeceras", () => {
    const configuration = configurationWithChairs({ 11: 1, 12: 1 });
    const result = assign(configuration, [11, 12, 13, 14], 6);

    assert.deepEqual(result.assignment?.tableIds, [11, 12, 13, 14]);
    assert.equal(result.assignment?.isExceptional, false);
    assert.equal(result.assignment?.headSeatsUsed, 0);
  });

  it("no añade una tercera mesa si otra pareja ya dispone de cuatro plazas normales", () => {
    const configuration = configurationWithChairs({ 11: 1 });
    const result = assign(configuration, [11, 12, 13, 14], 4);

    assert.deepEqual(result.assignment?.tableIds, [12, 13]);
    assert.equal(result.assignment?.requiredTables, 2);
    assert.equal(result.assignment?.isExceptional, false);
  });

  it("mantiene el recorrido configurado al ordenar las agrupaciones ampliadas", () => {
    const configuration = configurationWithChairs(
      { 11: 1 },
      {
        assignment: {
          interiorTableOrder: [14, 13, 12, 11, 15, 16, 17, 18, 19, 20],
        },
      },
    );
    const result = assign(configuration, [11, 12, 13, 14], 4, {
      kind: "specific",
      tableId: 11,
    });

    assert.deepEqual(result.assignment?.tableIds, [13, 12, 11]);
    assert.equal(result.assignment?.assignmentMode, "specific");
  });

  it("respeta el origen que invierte el recorrido también al ampliar el grupo", () => {
    const configuration = configurationWithChairs({ 16: 1 });
    const result = assign(configuration, [14, 15, 16, 17], 4, {
      kind: "specific",
      tableId: 16,
    });

    assert.deepEqual(result.assignment?.tableIds, [16, 15, 14]);
  });

  it("rechaza la ampliación si las sillas globales libres no cubren al grupo", () => {
    const configuration = configurationWithChairs({ 11: 1 });
    const result = assign(
      configuration,
      [11, 12, 13],
      4,
      { kind: "specific", tableId: 11 },
      38,
    );

    assert.deepEqual(result, { assignment: null, reason: "INSUFFICIENT_CHAIRS" });
  });

  it("no mezcla una mesa de terraza con el interior para completar capacidad", () => {
    const configuration = configurationWithChairs({ 11: 1 });
    const result = assign(configuration, [1, 11], 4, {
      kind: "specific",
      tableId: 11,
    });

    assert.deepEqual(result, {
      assignment: null,
      reason: "REQUESTED_TABLE_UNAVAILABLE",
    });
  });

  it("no sustituye la mesa obligatoria si esta figura ocupada", () => {
    const configuration = configurationWithChairs({ 11: 1 });
    const result = assign(configuration, [12, 13, 14], 4, {
      kind: "specific",
      tableId: 11,
    });

    assert.deepEqual(result, {
      assignment: null,
      reason: "REQUESTED_TABLE_UNAVAILABLE",
    });
  });

  it("informa ausencia de combinación si ni el inventario completo aporta plazas normales", () => {
    const configuration = configurationWithChairs(
      { 11: 1 },
      { reservation: { allowIndoorHeadSeatsAsLastResort: false } },
    );
    const result = assign(configuration, [11, 12, 13], 7);

    assert.deepEqual(result, { assignment: null, reason: "NO_VALID_COMBINATION" });
  });

  it("mantiene la excepción de dos mesas cuando no quedan tres convencionales", () => {
    const result = assign(DEFAULT_RESTAURANT_CONFIGURATION, [11, 12], 5);

    assert.deepEqual(result.assignment?.tableIds, [11, 12]);
    assert.equal(result.assignment?.isExceptional, true);
    assert.equal(result.assignment?.headSeatsUsed, 1);
  });

  it("respeta la desactivación de cabeceras en una configuración independiente", () => {
    const configuration = configurationWithChairs(
      { 11: 1, 12: 1, 13: 1 },
      { reservation: { allowIndoorHeadSeatsAsLastResort: false } },
    );
    const result = assign(configuration, [11, 12, 13], 4);

    assert.deepEqual(result, { assignment: null, reason: "NO_VALID_COMBINATION" });
  });

  it("impide cabeceras de una mesa interior elegida cuando existe alternativa en terraza", () => {
    const result = assign(DEFAULT_RESTAURANT_CONFIGURATION, [1, 2, 11, 12], 5, {
      kind: "specific",
      tableId: 11,
    });

    assert.deepEqual(result, {
      assignment: null,
      reason: "INDOOR_EXCEPTION_NOT_ALLOWED",
    });
  });

  it("usa dos cabeceras reales aunque las dos mesas igualen el mínimo teórico convencional", () => {
    const configuration = configurationWithChairs({ 11: 1, 12: 1, 13: 1 });
    const result = assign(configuration, [11, 12, 13], 4, {
      kind: "specific",
      tableId: 11,
    });

    assert.deepEqual(result.assignment?.tableIds, [11, 12]);
    assert.equal(result.assignment?.isExceptional, true);
    assert.equal(result.assignment?.headSeatsUsed, 2);
  });

  it("permite una cabecera real en una mesa individual con una sola silla habitual", () => {
    const configuration = configurationWithChairs({ 11: 1 });
    const result = assign(configuration, [11], 2, {
      kind: "specific",
      tableId: 11,
    });

    assert.deepEqual(result.assignment?.tableIds, [11]);
    assert.equal(result.assignment?.isExceptional, true);
    assert.equal(result.assignment?.headSeatsUsed, 1);
  });

  it("descarta excepciones que superan las cabeceras físicas del conjunto", () => {
    const configuration = configurationWithChairs({ 11: 1, 12: 1, 13: 1 });
    const result = assign(configuration, [11, 12, 13], 6);

    assert.deepEqual(result, { assignment: null, reason: "NO_VALID_COMBINATION" });
  });

  it("amplía también cuando seatsPerTable y la capacidad individual tienen otros valores", () => {
    const configuration = configurationWithChairs(
      { 11: 1, 12: 1, 13: 3 },
      { assignment: { seatsPerTable: 3, singleTableCapacity: 4 } },
    );
    const result = assign(configuration, [11, 12, 13], 5, {
      kind: "specific",
      tableId: 11,
    });

    assert.deepEqual(result.assignment?.tableIds, [11, 12, 13]);
    assert.equal(result.assignment?.isExceptional, false);
    assert.equal(result.assignment?.headSeatsUsed, 0);
  });

  it("conserva prioridad de terraza con la configuración original", () => {
    const result = assign(DEFAULT_RESTAURANT_CONFIGURATION, [1, 2, 4, 11, 12, 13], 8);

    assert.equal(result.assignment?.zone, "terraza");
    assert.deepEqual(result.assignment?.tableIds, [1, 2, 4]);
    assert.equal(result.assignment?.isExceptional, false);
  });

  it("produce el mismo resultado con inventario invertido sin mutar ni compartir estado", () => {
    const configuration = deepFreeze(
      structuredClone(configurationWithChairs({ 11: 1 })),
    );
    const before = structuredClone(configuration);
    const freeTableIds = deepFreeze([11, 12, 13]);
    const preference = deepFreeze({ kind: "specific", tableId: 11 } as const);
    const first = assign(configuration, freeTableIds, 4, preference);
    const reordered = {
      ...configuration,
      tables: [...configuration.tables].reverse(),
    };

    assert.deepEqual(assign(reordered, [...freeTableIds].reverse(), 4, preference), first);
    assert.deepEqual(configuration, before);
    assert.deepEqual(freeTableIds, [11, 12, 13]);
    const original = assign(DEFAULT_RESTAURANT_CONFIGURATION, [11, 12, 13], 4, preference);
    assert.deepEqual(original.assignment?.tableIds, [11, 12]);
    assert.deepEqual(assign(configuration, freeTableIds, 4, preference), first);
    assert.equal(DEFAULT_RESTAURANT_CONFIGURATION.tables.find(({ id }) => id === 11)?.normalChairCount, 2);
  });
});
