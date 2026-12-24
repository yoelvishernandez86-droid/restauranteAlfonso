/**
 * Reproduce cambios de reloj durante una consulta sin utilizar esperas reales.
 * El reloj controlado distingue lecturas del instante actual de construcciones
 * de Date a partir de marcas temporales, necesarias para interpretar zonas IANA.
 * Comprueba que cada operación comparte referencia y ocupaciones, tanto en las
 * funciones exportadas como en las fachadas ligadas a una configuración.
 * Las confirmaciones posteriores deben revalidar con su propio instante nuevo.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getMockReservations } from "../src/mocks/reservations.ts";
import {
  createReservationService,
  getAvailableTables,
  getAvailableTimeSlots,
  getReservationAvailability,
  getTableAssignment,
  getTableAssignmentResult,
  reconcileReservationDraft,
  submitMockReservation,
} from "../src/services/reservation.service.ts";
import {
  createRestaurantConfiguration,
  DEFAULT_RESTAURANT_CONFIGURATION,
} from "../src/services/reservationConfig.ts";
import type { RestaurantConfiguration } from "../src/services/reservationConfig.ts";
import type {
  AvailabilityOptions,
  MockReservation,
  ReservationDraft,
} from "../src/types/reservation.type.ts";

/** Constructor real conservado para crear fixtures sin consumir el reloj simulado. */
const NativeDate = Date;
const date = "2026-03-28";
const preference = { kind: "automatic" } as const;
const reference = new NativeDate("2026-03-28T10:00:00.000Z");

/** Borrador completo reutilizable; cada operación debe tratarlo como entrada de solo lectura. */
const draft: ReservationDraft = {
  guestCount: 2,
  date,
  time: "12:00",
  tablePreference: preference,
  name: "Cliente de prueba",
  phone: "+34600000000",
  observations: "",
};

/**
 * Ejecuta una acción con lecturas sucesivas del reloj fijadas por el escenario.
 * Las construcciones con un valor explícito no cuentan como consulta al reloj.
 * @param instants - Instantes ISO para cada lectura; se repite el último al agotarlos.
 * @param action - Trabajo síncrono o asíncrono que usa el Date temporal del proceso.
 * @returns Resultado y número de lecturas actuales, incluidas las de Date.now().
 * @throws Propaga fallos de la acción y restaura Date incluso cuando esta rechaza.
 */
async function withClock<T>(
  instants: readonly string[],
  action: () => T | Promise<T>,
): Promise<{ value: T; reads: number }> {
  let reads = 0;
  /** Entrega la siguiente marca de reloj sin depender del Date sustituido. */
  const readClock = () => new NativeDate(
    instants[Math.min(reads++, instants.length - 1)],
  ).getTime();

  /** Date temporal que conserva las conversiones de instantes explícitos. */
  class ControlledDate extends NativeDate {
    /** Usa el reloj solo para la construcción sin argumentos. */
    constructor(...args: [] | [string | number | Date]) {
      super(args.length === 0
        ? readClock()
        : args[0] instanceof NativeDate ? args[0].getTime() : args[0]);
    }

    /** Cuenta también accesos directos al reloj que el servicio debe evitar. */
    static now() {
      return readClock();
    }
  }

  globalThis.Date = ControlledDate as DateConstructor;
  try {
    const value = await action();
    return { value, reads };
  } finally {
    globalThis.Date = NativeDate;
  }
}

/**
 * Reúne las consultas con options para comprobarlas con el mismo escenario.
 * @param options - Referencia opcional y ocupaciones explícitas o mocks del día.
 * @returns Acciones independientes; ninguna conserva reloj entre ejecuciones.
 */
function queries(options: AvailabilityOptions): Record<string, () => unknown> {
  return {
    tables: () => getAvailableTables(date, "12:00", 2, options),
    slots: () => getAvailableTimeSlots(date, 2, options),
    summary: () => getReservationAvailability(date, "12:00", 2, preference, options),
    assignment: () => getTableAssignment(date, "12:00", 2, preference, options),
    result: () => getTableAssignmentResult(date, "12:00", 2, preference, options),
  };
}

describe("referencia única por operación", () => {
  for (const [name, query] of Object.entries(queries({ reservations: [] }))) {
    it(`${name}: captura una sola referencia implícita`, async () => {
      const { reads } = await withClock([reference.toISOString()], query);
      assert.equal(reads, 1);
    });
  }

  for (const [name, query] of Object.entries(queries({ reference, reservations: [] }))) {
    it(`${name}: respeta la referencia explícita sin consultar el reloj`, async () => {
      const { reads } = await withClock(["2030-01-01T00:00:00.000Z"], query);
      assert.equal(reads, 0);
    });
  }

  it("reconcilia con una sola lectura implícita", async () => {
    const { value, reads } = await withClock(
      [reference.toISOString()],
      () => reconcileReservationDraft(draft),
    );
    assert.deepEqual(value, draft);
    assert.equal(reads, 1);
  });

  it("confirma con una sola lectura implícita, incluido el código simulado", async () => {
    const { value, reads } = await withClock(
      [reference.toISOString()],
      () => submitMockReservation(draft),
    );
    assert.equal(reads, 1);
    assert.equal(value.confirmationCode, `ALF-SIM-${reference.getTime().toString(36).toUpperCase()}`);
  });

  it("confirmación y reconciliación explícitas no usan el reloj real", async () => {
    const { value, reads } = await withClock(["2030-01-01T00:00:00.000Z"], async () => {
      assert.deepEqual(reconcileReservationDraft(draft, reference), draft);
      return submitMockReservation(draft, reference);
    });
    assert.equal(reads, 0);
    assert.equal(value.confirmationCode, `ALF-SIM-${reference.getTime().toString(36).toUpperCase()}`);
  });

  it("materializa mocks con una lectura implícita y ninguna con referencia explícita", async () => {
    const implicit = await withClock([reference.toISOString()], () => getMockReservations(date));
    const explicit = await withClock(["2030-01-01T00:00:00.000Z"], () => getMockReservations(date, reference));
    assert.equal(implicit.reads, 1);
    assert.equal(explicit.reads, 0);
    assert.deepEqual(implicit.value, explicit.value);
  });

  for (const [name, first, later, minimumAdvanceMinutes] of [
    ["antelación mínima", "2026-03-28T11:30:00.000Z", "2026-03-28T11:30:00.001Z", 30],
    ["inicio de franja", "2026-03-28T11:59:59.999Z", "2026-03-28T12:00:00.001Z", 0],
  ] as const) {
    it(`mantiene el resumen coherente al cruzar ${name}`, async () => {
      const configuration = createRestaurantConfiguration({ reservation: { minimumAdvanceMinutes } });
      const { value, reads } = await withClock([first, later], () =>
        getReservationAvailability(date, "12:00", 2, preference, { configuration, reservations: [] }),
      );
      assert.ok(value.automaticAssignment);
      assert.ok(value.requestedAssignment);
      assert.ok(value.tables.some(({ available }) => available));
      assert.equal(value.assignmentReason, null);
      assert.equal(reads, 1);
    });
  }

  it("mantiene los mocks del mismo día de referencia al cruzar medianoche", async () => {
    const first = "2026-03-28T23:59:59.999Z";
    const later = "2026-03-29T00:00:00.001Z";
    const selected = { kind: "specific", tableId: 11 } as const;
    const expected = getReservationAvailability("2026-03-29", "13:00", 2, selected, {
      reference: new NativeDate(first),
    });
    assert.equal(expected.tables.find(({ id }) => id === 11)?.available, false);
    const actual = await withClock([first, later], () =>
      getReservationAvailability("2026-03-29", "13:00", 2, selected),
    );
    assert.deepEqual(actual.value, expected);
    assert.equal(actual.reads, 1);
  });

  it("cada método de fachada toma su referencia al invocarse y no al crearla", async () => {
    const service = createReservationService(DEFAULT_RESTAURANT_CONFIGURATION);
    const actions: readonly (() => unknown)[] = [
      () => service.getAvailableTables(date, "12:00", 2, { reservations: [] }),
      () => service.getAvailableTimeSlots(date, 2, { reservations: [] }),
      () => service.getReservationAvailability(date, "12:00", 2, preference, { reservations: [] }),
      () => service.getTableAssignment(date, "12:00", 2, preference, { reservations: [] }),
      () => service.getTableAssignmentResult(date, "12:00", 2, preference, { reservations: [] }),
      () => service.reconcileReservationDraft(draft),
      () => service.submitMockReservation(draft),
    ];
    for (const action of actions) {
      const { reads } = await withClock([reference.toISOString()], action);
      assert.equal(reads, 1);
    }
    const creation = await withClock([reference.toISOString()], () => createReservationService(DEFAULT_RESTAURANT_CONFIGURATION));
    assert.equal(creation.reads, 0);
  });

  it("una consulta posterior usa un instante actualizado sin congelar la fachada", async () => {
    const service = createReservationService(createRestaurantConfiguration({
      reservation: { minimumAdvanceMinutes: 30 },
    }));
    const before = await withClock(["2026-03-28T11:30:00.000Z"], () =>
      service.getTableAssignmentResult(date, "12:00", 2, preference, { reservations: [] }),
    );
    const after = await withClock(["2026-03-28T11:30:00.001Z"], () =>
      service.getTableAssignmentResult(date, "12:00", 2, preference, { reservations: [] }),
    );
    assert.ok(before.value.assignment);
    assert.equal(after.value.reason, "INVALID_TIME");
  });

  it("revalida la confirmación posterior con el nuevo límite de antelación", async () => {
    const service = createReservationService(createRestaurantConfiguration({
      reservation: { minimumAdvanceMinutes: 30 },
    }));
    const before = new NativeDate("2026-03-28T11:30:00.000Z");
    const after = new NativeDate("2026-03-28T11:30:00.001Z");
    assert.ok(service.getTableAssignmentResult(date, "12:00", 2, preference, { reference: before, reservations: [] }).assignment);
    await service.submitMockReservation(draft, before, []);
    await assert.rejects(service.submitMockReservation(draft, after, []), /disponibilidad ha cambiado/);
  });
});

/**
 * Congela recursivamente fixtures de dominio para descubrir escrituras inesperadas.
 * @param value - Objeto o array propio del escenario; no se utiliza con instantes Date.
 * @returns El mismo valor, congelado junto con sus objetos descendientes.
 */
function freeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
  return value;
}

describe("coherencia entre consulta, reconciliación y confirmación", () => {
  it("conserva recursos, configuración y entradas en un flujo interior heterogéneo", async () => {
    const configuration = freeze(structuredClone(createRestaurantConfiguration({
      tables: DEFAULT_RESTAURANT_CONFIGURATION.tables.map((table) => ({
        ...table,
        normalChairCount: table.id === 11 ? 1 : table.normalChairCount,
      })),
      reservation: { totalChairs: 41, maxReservationsPerSlot: 3 },
    })));
    const reservations: readonly MockReservation[] = freeze([
      { date, startTime: "12:00", guestCount: 20, tableIds: [1,2,3,4,5,6,7,8,9,10] },
      { date, startTime: "12:00", guestCount: 14, tableIds: [14,15,16,17,18,19,20] },
    ]);
    const selectedDraft = freeze({ ...draft, guestCount: 4, tablePreference: { kind: "specific", tableId: 11 } as const });
    const service = createReservationService(configuration);
    const options = { reference, reservations };
    const result = service.getReservationAvailability(date, "12:00", 4, selectedDraft.tablePreference, options);
    assert.equal(result.assignmentReason, null);
    assert.deepEqual(result.requestedAssignment?.tableIds, [11,12,13]);
    for (const table of result.tables) {
      assert.equal(table.available, service.getTableAssignmentResult(date, "12:00", 4, { kind: "specific", tableId: table.id }, options).assignment !== null);
    }
    assert.equal(service.getAvailableTimeSlots(date, 4, options).find(({ time }) => time === "12:00")?.status, "available");
    assert.equal(service.reconcileReservationDraft(selectedDraft, reference, reservations), selectedDraft);
    await service.submitMockReservation(selectedDraft, reference, reservations);
    assert.deepEqual(service.getReservationAvailability(date, "12:00", 4, selectedDraft.tablePreference, options), result);
  });

  it("dos configuraciones no interfieren y las opciones no sustituyen la de su fachada", async () => {
    const configurationA: RestaurantConfiguration = createRestaurantConfiguration({ reservation: { openingTime: "13:00" } });
    const configurationB = createRestaurantConfiguration({ reservation: { timeZone: "Europe/Madrid", minimumAdvanceMinutes: 180 } });
    const original = JSON.stringify([configurationA, configurationB]);
    const serviceA = createReservationService(freeze(structuredClone(configurationA)));
    const serviceB = createReservationService(freeze(structuredClone(configurationB)));
    const options = { reference, reservations: [], configuration: configurationB };
    const a = serviceA.getTableAssignmentResult(date, "13:00", 2, preference, options);
    const b = serviceB.getTableAssignmentResult(date, "13:00", 2, preference, { ...options, configuration: configurationA });
    assert.ok(a.assignment);
    assert.equal(b.reason, "INVALID_TIME");
    await serviceA.submitMockReservation({ ...draft, time: "13:00" }, reference, []);
    assert.deepEqual(serviceA.getTableAssignmentResult(date, "13:00", 2, preference, options), a);
    assert.equal(JSON.stringify([configurationA, configurationB]), original);
  });
});
