/**
 * Verifica las reglas de reservas desde los cálculos físicos hasta el asistente.
 * Usa una referencia temporal fija y reservas inyectadas para aislar las consultas
 * del reloj real, además de casos de cambios estacionales en Atlantic/Canary.
 * Las configuraciones alternativas prueban que el servicio no recurra a valores
 * globales cuando recibe reglas propias de horario, aforo o asignación.
 * Combina escenarios JSON, invariantes y un dominio acotado de 92.928 simulaciones;
 * no ejecuta un navegador ni comprueba persistencia o concurrencia de un backend.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  getAvailableTables,
  getAvailableTimeSlots,
  createReservationService,
  getTableAssignment,
  getTableAssignmentResult as getServiceTableAssignmentResult,
  getTableCapacity,
  isValidReservationTime,
  reconcileReservationDraft,
  submitMockReservation,
} from "../src/services/reservation.service.ts";
import {
  DEFAULT_RESTAURANT_CONFIGURATION,
  RESERVATION_CONFIG,
  RESTAURANT_TABLES,
  validateRestaurantConfiguration,
  createRestaurantConfiguration,
} from "../src/services/reservationConfig.ts";
import {
  getTableAssignmentResult,
  getTerraceRequiredTables,
  getPhysicalTableCapacity,
  getHeadSeatsLimit,
} from "../src/services/tableAssignmentEngine.ts";
import type {
  MockReservation,
  ReservationDraft,
  TablePreference,
} from "../src/types/reservation.type";
import {
  addCalendarDays,
  getCanaryDateKey,
  getZonedDateTimeTimestamp,
} from "../src/utils/reservationDate.ts";
import {
  isValidReservationDateKey,
  isValidReservationTimeValue,
  parseReservationTime,
  getEffectiveLatestStartTime,
} from "../src/utils/reservationValidation.ts";
import {
  INITIAL_RESERVATION_STATE,
  reservationWizardReducer,
} from "../src/pages/reservations/reservationWizard.ts";

// Fixture temporal fija: sirve como referencia estable para fechas, horas y zonas horarias.
const reference = new Date("2026-03-28T10:00:00.000Z");
const today = getCanaryDateKey(reference);
/** Variante que permite comparar los mismos recursos sin cabeceras interiores. */
const noIndoorHeadSeats = createRestaurantConfiguration({
  reservation: { allowIndoorHeadSeatsAsLastResort: false },
});

/**
 * Crea una ocupación para los escenarios sin añadir validaciones ajenas al caso.
 * @param startTime - Hora local de llegada HH:mm.
 * @param guestCount - Sillas ocupadas durante la duración configurada.
 * @param tableIds - Mesas bloqueadas; pueden representar ocupaciones controladas.
 * @param date - Día local de la ocupación; por defecto, el de referencia.
 * @returns Reserva simulada para inyectar en las operaciones del servicio.
 */
function reservation(
  startTime: string,
  guestCount: number,
  tableIds: number[],
  date = today,
): MockReservation {
  return { date, startTime, guestCount, tableIds };
}

/**
 * Consulta el servicio con un reloj fijo y sin mocks implícitos.
 * @param time - Hora local a comprobar.
 * @param guestCount - Tamaño del nuevo grupo; por defecto, dos personas.
 * @param reservations - Ocupaciones explícitas; por defecto, ninguna.
 * @param preference - Modo automático o mesa obligatoria.
 * @param date - Día consultado; por defecto, el día de referencia.
 * @returns Asignación calculada o null si las reglas impiden reservar.
 */
function assign(
  time: string,
  guestCount = 2,
  reservations: readonly MockReservation[] = [],
  preference: TablePreference = { kind: "automatic" },
  date = today,
) {
  return getTableAssignment(date, time, guestCount, preference, {
    reference,
    reservations,
  });
}

/**
 * Contrasta el inventario inicial y la disponibilidad temporal: llegadas por
 * franja, aforo simultáneo, fronteras de ocupación y conservación del borrador.
 * También comprueba bloqueos de transición y recuperación del estado de envío.
 */
describe("reglas de reservas", () => {
  it("configura exactamente 20 mesas y 42 sillas habituales", () => {
    assert.equal(RESTAURANT_TABLES.length, 20);
    assert.equal(
      RESTAURANT_TABLES.reduce(
        (total, table) => total + table.normalChairCount,
        0,
      ),
      42,
    );
    assert.equal(RESERVATION_CONFIG.totalChairs, 42);
    assert.equal(
      RESTAURANT_TABLES.filter((table) => table.zone === "terraza").length,
      10,
    );
    assert.equal(
      RESTAURANT_TABLES.filter((table) => table.zone === "interior").length,
      10,
    );
    assert.equal(
      RESTAURANT_TABLES.find((table) => table.number === 9)?.normalChairCount,
      3,
    );
    assert.equal(
      RESTAURANT_TABLES.find((table) => table.number === 10)?.normalChairCount,
      3,
    );
  });

  it("calcula las capacidades correctas de una a diez mesas", () => {
    const capacities = [3, 6, 8, 10, 12, 14, 16, 18, 20, 22];

    capacities.forEach((capacity, index) => {
      assert.equal(getTableCapacity(index + 1), capacity);
    });
    assert.throws(() => getTableCapacity(0), RangeError);
    assert.throws(() => getTableCapacity(11), RangeError);
  });

  it("asigna el mínimo de mesas necesario para cada cantidad de personas", () => {
    const cases = [
      [3, 1],
      [4, 2],
      [6, 2],
      [8, 3],
      [9, 4],
      [12, 5],
      [14, 6],
      [16, 7],
      [18, 8],
      [20, 9],
      [22, 10],
    ] as const;

    for (const [guestCount, tableCount] of cases) {
      assert.equal(assign("19:00", guestCount)?.tableIds.length, tableCount);
    }
  });

  it("usa intervalos de 30 minutos y limita el inicio a las 20:30", () => {
    const slots = getAvailableTimeSlots(today, 2, { reference });

    assert.equal(slots.length, 18);
    assert.equal(slots[0].time, "12:00");
    assert.equal(slots.at(-1)?.time, "20:30");
    assert.ok(
      slots.every(
        ({ time }, index) => index === 0 || Number(time.slice(-2)) % 30 === 0,
      ),
    );
  });

  it("permite dos llegadas a las 19:00 y rechaza la tercera", () => {
    const existing = [
      reservation("19:00", 2, [1]),
      reservation("19:00", 2, [2]),
    ];

    assert.equal(assign("19:00", 2, existing), null);
    assert.notEqual(assign("19:00", 2, existing.slice(0, 1)), null);
  });

  it("cuenta una reserva con varios comensales y mesas como una llegada", () => {
    const existing = [reservation("19:00", 12, [1, 2, 3, 4, 5])];

    assert.notEqual(assign("19:00", 2, existing), null);
  });

  it("permite llegadas nuevas en franjas posteriores mientras haya recursos", () => {
    const atNineteen = [
      reservation("19:00", 2, [1]),
      reservation("19:00", 2, [2]),
    ];
    const firstAtNineteenThirty = reservation("19:30", 2, [3]);
    const secondAtNineteenThirty = reservation("19:30", 2, [4]);

    assert.notEqual(assign("19:30", 2, atNineteen), null);
    assert.notEqual(
      assign("19:30", 2, [...atNineteen, firstAtNineteenThirty]),
      null,
    );
    assert.notEqual(
      assign("20:00", 2, [
        ...atNineteen,
        firstAtNineteenThirty,
        secondAtNineteenThirty,
      ]),
      null,
    );
    assert.notEqual(
      assign("20:00", 2, [
        ...atNineteen,
        firstAtNineteenThirty,
        secondAtNineteenThirty,
        reservation("20:00", 2, [5]),
      ]),
      null,
    );
  });

  it("no cuenta llegadas de otra fecha en el límite de la franja", () => {
    const yesterday = addCalendarDays(today, -1);

    assert.notEqual(
      assign("19:00", 2, [
        reservation("19:00", 2, [1], yesterday),
        reservation("19:00", 2, [2], yesterday),
      ]),
      null,
    );
  });

  it("permite exactamente 42 sillas simultáneas y rechaza 43", () => {
    const existing = [
      reservation("18:30", 21, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
    ];

    assert.notEqual(assign("19:30", 21, existing), null);
    assert.equal(assign("19:30", 22, existing), null);
  });

  it("valida los horarios desde la configuración centralizada", () => {
    assert.equal(isValidReservationTime("11:30"), false);
    assert.equal(isValidReservationTime("12:00"), true);
    assert.equal(isValidReservationTime("19:15"), false);
    assert.equal(isValidReservationTime("20:30"), true);
    assert.equal(isValidReservationTime("21:00"), false);
    assert.equal(assign("11:30", 2), null);
    assert.equal(assign("19:15", 2), null);
  });

  it("no suma reservas que se solapan con partes distintas del intervalo", () => {
    const existing = [
      reservation("18:00", 20, [1, 2, 3, 4, 5, 6, 7, 8, 9]),
      reservation("19:30", 20, [11, 12, 13, 14, 15, 16, 17, 18, 19]),
    ];

    assert.ok(assign("19:00", 1, existing));
  });

  it("agrupa mesas solo dentro de una zona e incluye la mesa seleccionada", () => {
    const selectedTable = assign("12:30", 4, [], {
      kind: "specific",
      tableId: 9,
    });
    const blockedInterior = [
      reservation("12:00", 20, [1, 2, 3, 4, 5, 6, 7, 8, 9]),
    ];

    assert.ok(selectedTable?.tableIds.includes(9));
    assert.equal(
      assign("12:30", 7, blockedInterior, {
        kind: "specific",
        tableId: 10,
      }),
      null,
    );
  });

  it("permite volver a reservar una mesa justo al terminar sus 90 minutos", () => {
    const existing = [reservation("19:00", 2, [8])];
    const preference = { kind: "specific", tableId: 8 } as const;

    assert.equal(assign("18:00", 2, existing, preference), null);
    assert.equal(assign("18:30", 2, existing, preference), null);
    assert.equal(assign("19:30", 2, existing, preference), null);
    assert.equal(assign("20:00", 2, existing, preference), null);
    assert.notEqual(assign("20:30", 2, existing, preference), null);
  });

  it("comprueba bloqueos anteriores y posteriores a la reserva solicitada", () => {
    const preference = { kind: "specific", tableId: 8 } as const;

    assert.equal(
      assign("19:00", 2, [reservation("18:30", 2, [8])], preference),
      null,
    );
    assert.equal(
      assign("19:00", 2, [reservation("20:00", 2, [8])], preference),
      null,
    );
  });

  it("no deja que reservas de fechas diferentes bloqueen mesas", () => {
    const yesterday = addCalendarDays(today, -1);

    assert.ok(
      assign("19:00", 2, [reservation("19:00", 2, [8], yesterday)], {
        kind: "specific",
        tableId: 8,
      }),
    );
  });

  it("deshabilita las horas pasadas según la hora local de Canarias", () => {
    const afterNoon = new Date("2026-03-28T12:45:00.000Z");
    const slots = getAvailableTimeSlots(today, 2, { reference: afterNoon });

    assert.equal(
      slots.find(({ time }) => time === "12:00")?.status,
      "unavailable",
    );
    assert.equal(
      slots.find(({ time }) => time === "12:30")?.status,
      "unavailable",
    );
    assert.equal(
      slots.find(({ time }) => time === "13:00")?.status,
      "available",
    );
  });

  it("calcula los días en Atlantic/Canary al cruzar la medianoche", () => {
    const afterCanaryMidnight = new Date("2026-03-29T23:30:00.000Z");

    assert.equal(getCanaryDateKey(afterCanaryMidnight), "2026-03-30");
    assert.equal(getCanaryDateKey(afterCanaryMidnight, "UTC"), "2026-03-29");
    assert.equal(addCalendarDays("2026-03-28", 1), "2026-03-29");
  });

  it("conserva preferencias compatibles y elimina las que dejan de estarlo", () => {
    const compatibleDraft: ReservationDraft = {
      guestCount: 2,
      date: today,
      time: "14:00",
      tablePreference: { kind: "specific", tableId: 5 },
      name: "",
      phone: "",
      observations: "",
    };
    const incompatibleDraft = {
      ...compatibleDraft,
      time: "17:00",
      tablePreference: { kind: "specific", tableId: 4 } as const,
    };

    assert.equal(
      reconcileReservationDraft(compatibleDraft, reference).tablePreference
        ?.kind,
      "specific",
    );
    assert.equal(
      reconcileReservationDraft(incompatibleDraft, reference).tablePreference,
      null,
    );
  });

  it("permite avanzar y retroceder manteniendo las selecciones", () => {
    const draft = {
      ...INITIAL_RESERVATION_STATE.draft,
      guestCount: 2,
      date: today,
      time: "14:00",
      tablePreference: { kind: "specific" as const, tableId: 5 },
    };
    let state = reservationWizardReducer(INITIAL_RESERVATION_STATE, {
      type: "begin-transition",
      targetStep: 2,
      draft,
    });

    state = reservationWizardReducer(state, { type: "show-next-step" });
    state = reservationWizardReducer(state, { type: "finish-transition" });
    state = reservationWizardReducer(state, {
      type: "begin-transition",
      targetStep: 1,
      draft: state.draft,
    });
    state = reservationWizardReducer(state, { type: "show-next-step" });
    state = reservationWizardReducer(state, { type: "finish-transition" });

    assert.equal(state.step, 1);
    assert.deepEqual(state.draft, draft);
  });

  it("ignora una segunda transición mientras la primera está activa", () => {
    const transitioning = reservationWizardReducer(INITIAL_RESERVATION_STATE, {
      type: "begin-transition",
      targetStep: 2,
      draft: INITIAL_RESERVATION_STATE.draft,
    });
    const duplicate = reservationWizardReducer(transitioning, {
      type: "begin-transition",
      targetStep: 3,
      draft: transitioning.draft,
    });

    assert.strictEqual(duplicate, transitioning);
  });

  it("libera el estado de envío cuando falla la simulación", () => {
    const submitting = reservationWizardReducer(INITIAL_RESERVATION_STATE, {
      type: "begin-submit",
    });
    const failed = reservationWizardReducer(submitting, {
      type: "submit-failure",
      errors: { reservation: "Error de prueba." },
    });

    assert.equal(failed.isSubmitting, false);
    assert.equal(failed.errors.reservation, "Error de prueba.");
  });
});

/**
 * Fija las preferencias observables del motor: terraza, secuencias por origen,
 * alternativas y cabeceras interiores únicamente como último recurso.
 * Separa el rechazo de una preferencia específica de la búsqueda automática.
 */
describe("motor inteligente de asignación", () => {
  const allTableIds = RESTAURANT_TABLES.map((table) => table.id);

  /**
   * Evalúa el motor físico sin calendario ni reservas existentes.
   * @param guestCount - Comensales solicitados.
   * @param preference - Origen obligatorio o asignación automática.
   * @param freeTableIds - Mesas utilizables; por defecto, todo el inventario.
   * @param allowIndoorHeadSeatsAsLastResort - Activa la variante con cabeceras.
   * @returns Asignación o motivo de rechazo con una de las dos configuraciones.
   */
  function engine(
    guestCount: number,
    preference: TablePreference = { kind: "automatic" },
    freeTableIds = allTableIds,
    allowIndoorHeadSeatsAsLastResort = true,
  ) {
    return getTableAssignmentResult({
      tables: RESTAURANT_TABLES,
      freeTableIds,
      guestCount,
      preference,
      configuration: allowIndoorHeadSeatsAsLastResort
        ? DEFAULT_RESTAURANT_CONFIGURATION
        : noIndoorHeadSeats,
    });
  }

  it("prioriza terraza y conserva mesas pequeñas de tres personas", () => {
    const automatic = engine(2);
    assert.equal(automatic.assignment?.zone, "terraza");
    assert.ok(automatic.assignment?.tableIds[0] !== 9);
    assert.ok(automatic.assignment?.tableIds[0] !== 10);

    assert.deepEqual(
      engine(3, { kind: "specific", tableId: 9 }).assignment?.tableIds,
      [9],
    );
    assert.deepEqual(
      engine(
        3,
        { kind: "automatic" },
        [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
      ).assignment?.tableIds,
      [10],
    );
  });

  it("aplica las agrupaciones confirmadas de la mesa 1", () => {
    assert.deepEqual(
      engine(4, { kind: "specific", tableId: 1 }).assignment?.tableIds,
      [1, 2],
    );
    assert.deepEqual(
      engine(6, { kind: "specific", tableId: 1 }).assignment?.tableIds,
      [1, 2],
    );
    assert.deepEqual(
      engine(8, { kind: "specific", tableId: 1 }).assignment?.tableIds,
      [1, 2, 4],
    );
    assert.deepEqual(
      engine(10, { kind: "specific", tableId: 1 }).assignment?.tableIds,
      [1, 2, 4, 3],
    );
    assert.deepEqual(
      engine(12, { kind: "specific", tableId: 1 }).assignment?.tableIds,
      [1, 2, 4, 3, 6],
    );
    assert.deepEqual(
      engine(14, { kind: "specific", tableId: 1 }).assignment?.tableIds,
      [1, 2, 4, 3, 6, 5],
    );
  });

  it("usa una alternativa determinista cuando la mesa 4 está ocupada", () => {
    const free = [
      1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
    ];
    assert.deepEqual(
      engine(8, { kind: "specific", tableId: 1 }, free).assignment?.tableIds,
      [1, 2, 6],
    );
  });

  it("aplica la preferencia de la mesa 2 para ocho personas", () => {
    assert.deepEqual(
      engine(8, { kind: "specific", tableId: 2 }).assignment?.tableIds,
      [2, 1, 4],
    );
  });

  it("agrupa consecutivamente mesas interiores", () => {
    assert.deepEqual(
      engine(4, { kind: "specific", tableId: 11 }).assignment?.tableIds,
      [11, 12],
    );
    assert.deepEqual(
      engine(6, { kind: "specific", tableId: 11 }).assignment?.tableIds,
      [11, 12, 13],
    );
    assert.deepEqual(
      engine(8, { kind: "specific", tableId: 11 }).assignment?.tableIds,
      [11, 12, 13, 14],
    );
    assert.deepEqual(
      engine(6, { kind: "specific", tableId: 20 }).assignment?.tableIds,
      [20, 19, 18],
    );
  });

  it("solo utiliza cabeceras interiores cuando la solución convencional no existe", () => {
    const onlyTwoInterior = [11, 12];
    const five = engine(5, { kind: "specific", tableId: 11 }, onlyTwoInterior);
    assert.equal(five.assignment?.isExceptional, true);
    assert.equal(five.assignment?.headSeatsUsed, 1);
    assert.deepEqual(five.assignment?.tableIds, [11, 12]);

    const six = engine(6, { kind: "specific", tableId: 11 }, onlyTwoInterior);
    assert.equal(six.assignment?.isExceptional, true);
    assert.equal(six.assignment?.headSeatsUsed, 2);

    const disabled = engine(
      6,
      { kind: "specific", tableId: 11 },
      onlyTwoInterior,
      false,
    );
    assert.equal(disabled.assignment, null);
  });

  it("rechaza mezclar zonas y calcular 23 comensales", () => {
    assert.equal(engine(23).assignment, null);
    assert.deepEqual(
      engine(22, { kind: "automatic" }).assignment?.tableIds,
      [1, 2, 4, 3, 6, 5, 8, 7, 9, 10],
    );
    for (const tableId of engine(8).assignment?.tableIds ?? []) {
      assert.ok(tableId <= 10);
    }
  });

  it("calcula correctamente el mínimo de mesas de terraza", () => {
    const cases = [
      [1, 1],
      [3, 1],
      [4, 2],
      [6, 2],
      [7, 3],
      [8, 3],
      [9, 4],
      [10, 4],
      [11, 5],
      [12, 5],
      [13, 6],
      [14, 6],
      [15, 7],
      [16, 7],
      [17, 8],
      [18, 8],
      [19, 9],
      [20, 9],
      [21, 10],
      [22, 10],
    ] as const;
    cases.forEach(([guests, tables]) => {
      assert.equal(getTerraceRequiredTables(guests), tables);
    });
  });

  it("rechaza el límite de cabeceras y permite excepciones físicas válidas", () => {
    const cases = [
      [5, 2, 1, true],
      [6, 2, 2, true],
      [7, 3, 1, true],
      [8, 3, 2, true],
      [9, 3, 0, false],
      [9, 4, 1, true],
      [10, 4, 2, true],
      [11, 4, 0, false],
    ] as const;

    for (const [guests, tableCount, headSeats, allowed] of cases) {
      const free = [
        ...Array.from({ length: tableCount }, (_, index) => index + 11),
      ];
      const result = engine(guests, { kind: "specific", tableId: 11 }, free);
      if (allowed) {
        assert.ok(result.assignment, `${guests} personas, ${tableCount} mesas`);
        assert.equal(result.assignment.headSeatsUsed, headSeats);
        assert.ok(
          result.assignment.headSeatsUsed <= getHeadSeatsLimit(tableCount),
        );
      } else {
        assert.equal(
          result.assignment,
          null,
          `${guests} personas, ${tableCount} mesas`,
        );
      }
    }
  });

  it("devuelve SLOT_FULL antes que una combinación inexistente", () => {
    const existing = [
      reservation("19:00", 2, [1]),
      reservation("19:00", 2, [2]),
    ];
    const result = getServiceTableAssignmentResult(
      today,
      "19:00",
      2,
      { kind: "automatic" },
      { reference, reservations: existing },
    );
    assert.equal(result.reason, "SLOT_FULL");
  });

  it("diferencia los motivos de rechazo principales", () => {
    assert.equal(engine(23).reason, "INVALID_GUEST_COUNT");
    assert.equal(
      engine(2, { kind: "automatic" }, []).reason,
      "NO_AVAILABLE_TABLES",
    );
    assert.equal(
      engine(6, { kind: "specific", tableId: 99 }).reason,
      "REQUESTED_TABLE_UNAVAILABLE",
    );
  });

  it("nunca sustituye una mesa específica por otra zona", () => {
    const terraceOnly = engine(
      6,
      { kind: "specific", tableId: 1 },
      [1, 11, 12],
    );
    assert.equal(terraceOnly.assignment, null);
    assert.equal(terraceOnly.reason, "REQUESTED_TABLE_UNAVAILABLE");

    const interiorExceptionBlocked = engine(
      6,
      { kind: "specific", tableId: 11 },
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    );
    assert.equal(interiorExceptionBlocked.assignment, null);
  });

  it("corrige las agrupaciones automáticas y alternativas", () => {
    assert.deepEqual(
      engine(12, { kind: "automatic" }).assignment?.tableIds,
      [1, 2, 4, 3, 6],
    );

    const fourBusy = [1, 2, 3, 5, 6, 7, 8, 9, 10];
    assert.deepEqual(
      engine(7, { kind: "automatic" }, fourBusy).assignment?.tableIds,
      [1, 2, 6],
    );
    assert.deepEqual(
      engine(8, { kind: "automatic" }, fourBusy).assignment?.tableIds,
      [1, 2, 6],
    );
    assert.deepEqual(
      engine(8, { kind: "specific", tableId: 2 }, [2, 1, 3, 5, 6, 7, 8, 9, 10])
        .assignment?.tableIds,
      [2, 1, 6],
    );
    const fourAndSixBusy = [1, 2, 3, 5, 7, 8, 9, 10];
    assert.deepEqual(
      engine(8, { kind: "automatic" }, fourAndSixBusy).assignment?.tableIds,
      [1, 2, 8],
    );
    assert.deepEqual(
      engine(8, { kind: "specific", tableId: 1 }, fourAndSixBusy).assignment
        ?.tableIds,
      [1, 2, 8],
    );
    assert.deepEqual(
      engine(8, { kind: "specific", tableId: 2 }, [1, 2, 3, 5, 7, 8, 9, 10])
        .assignment?.tableIds,
      [2, 1, 8],
    );
  });
});

/**
 * Contrato de los casos de assignmentScenarios.json, que no admite comentarios.
 * input describe recursos libres y sillas ya ocupadas, sin cálculo temporal.
 * Los casos exitosos usan expected; los rechazados usan reason. Cada prueba
 * exige el resultado esperado, pero la lectura JSON no valida este tipo en runtime.
 */
type AssignmentScenario = {
  name: string;
  input: {
    guestCount: number;
    preference: TablePreference;
    freeTableIds: number[];
    occupiedChairs: number;
  };
  expected?: {
    zone: "terraza" | "interior";
    tableIds: number[];
    requiredTables: number;
    headSeatsUsed: number;
    isExceptional: boolean;
  };
  reason?:
    | "INVALID_GUEST_COUNT"
    | "INSUFFICIENT_CHAIRS"
    | "NO_AVAILABLE_TABLES"
    | "REQUESTED_TABLE_UNAVAILABLE"
    | "INDOOR_EXCEPTION_NOT_ALLOWED";
};

/**
 * Prueba validación estricta, propagación de motivos y configuraciones inyectadas.
 * Incluye horarios no alineados a horas exactas, cierre efectivo, aislamiento de
 * instancias, aforo reducido, capacidades propias y cambios de horario estacional.
 */
describe("validación estricta y configuracion", () => {
  it("valida formatos estrictos de hora y fecha", () => {
    for (const time of [
      "",
      " ",
      "7:00",
      "19:0",
      "19:00:15",
      "19:00:00",
      "19:00abc",
      "25:00",
      "24:00",
      "12:60",
      "-1:30",
      "19:15",
      "19:45",
      " 19:00",
      "19:00 ",
    ]) {
      assert.equal(isValidReservationTimeValue(time), false, time);
      assert.equal(isValidReservationTime(time), false, time);
    }
    assert.equal(isValidReservationTimeValue("12:00"), true);
    assert.equal(isValidReservationTimeValue("20:30"), true);
    assert.equal(parseReservationTime("19:00").valid, true);
    assert.equal(parseReservationTime("19:00:15").valid, false);

    for (const date of [
      "2026-02-29",
      "2026-02-30",
      "2026-04-31",
      "2026-13-01",
      "2026-00-15",
      "2026-12-00",
      "2026-1-2",
      "23/12/2026",
      "",
      " ",
    ]) {
      assert.equal(isValidReservationDateKey(date), false, date);
    }
    for (const date of ["2028-02-29", "2026-12-31", "2027-01-01"]) {
      assert.equal(isValidReservationDateKey(date), true, date);
    }
  });

  it("valida la configuración estructural del restaurante", () => {
    assert.deepEqual(validateRestaurantConfiguration(), []);
  });

  it("propaga INVALID_DATE e INVALID_TIME desde el servicio", () => {
    const invalidDate = getServiceTableAssignmentResult(
      "2026-02-30",
      "19:00",
      2,
      { kind: "automatic" },
      { reference },
    );
    assert.equal(invalidDate.reason, "INVALID_DATE");

    const invalidTime = getServiceTableAssignmentResult(
      today,
      "19:00:15",
      2,
      { kind: "automatic" },
      { reference },
    );
    assert.equal(invalidTime.reason, "INVALID_TIME");

    const pastTime = getServiceTableAssignmentResult(
      today,
      "12:00",
      2,
      { kind: "automatic" },
      { reference: new Date("2026-03-28T14:00:00.000Z") },
    );
    assert.equal(pastTime.reason, "INVALID_TIME");
  });

  it("calcula la última hora efectiva desde cierre y duración", () => {
    const atTwentyTwo = createRestaurantConfiguration({
      reservation: {
        closingTime: "22:00",
        durationMinutes: 90,
        openingTime: "12:00",
        latestStartTime: "20:30",
        slotMinutes: 30,
      },
    }).reservation;
    assert.equal(getEffectiveLatestStartTime(atTwentyTwo), "20:30");

    const atTwentyOne = createRestaurantConfiguration({
      reservation: {
        closingTime: "21:00",
        durationMinutes: 90,
        openingTime: "12:00",
        latestStartTime: "20:30",
        slotMinutes: 30,
      },
    }).reservation;
    assert.equal(getEffectiveLatestStartTime(atTwentyOne), "19:30");
    assert.equal(isValidReservationTimeValue("20:30", atTwentyOne), false);
    assert.equal(isValidReservationTimeValue("19:30", atTwentyOne), true);

    const closing2115 = createRestaurantConfiguration({
      reservation: {
        closingTime: "21:15",
        durationMinutes: 90,
        openingTime: "12:00",
        latestStartTime: "20:30",
        slotMinutes: 30,
      },
    }).reservation;
    assert.equal(getEffectiveLatestStartTime(closing2115), "19:30");
  });

  it("aplica alternativas dinámicas y aisladas", () => {
    const fourSixEight = createRestaurantConfiguration({
      assignment: {
        terraceThreeTableAlternatives: [4, 6, 8],
      },
    });
    const result468 = getTableAssignmentResult({
      tables: RESTAURANT_TABLES,
      freeTableIds: [1, 2, 3, 5, 7, 8, 9, 10],
      guestCount: 8,
      preference: { kind: "automatic" },
      configuration: fourSixEight,
    });
    assert.deepEqual(result468.assignment?.tableIds, [1, 2, 8]);

    const fourEightSix = createRestaurantConfiguration({
      assignment: {
        terraceThreeTableAlternatives: [4, 8, 6],
      },
    });
    const result486 = getTableAssignmentResult({
      tables: RESTAURANT_TABLES,
      freeTableIds: [1, 2, 3, 5, 7, 8, 9, 10],
      guestCount: 8,
      preference: { kind: "specific", tableId: 1 },
      configuration: fourEightSix,
    });
    assert.deepEqual(result486.assignment?.tableIds, [1, 2, 8]);

    const defaultResult = getTableAssignmentResult({
      tables: RESTAURANT_TABLES,
      freeTableIds: [1, 2, 3, 5, 7, 8, 9, 10],
      guestCount: 8,
      preference: { kind: "automatic" },
    });
    assert.deepEqual(defaultResult.assignment?.tableIds, [1, 2, 8]);
  });

  it("genera horarios desde la configuración inyectada", () => {
    const configuration = createRestaurantConfiguration({
      reservation: {
        closingTime: "21:00",
        durationMinutes: 90,
        openingTime: "12:00",
        latestStartTime: "20:30",
        slotMinutes: 30,
      },
    });
    const slots = getAvailableTimeSlots(today, 2, { reference, configuration });
    assert.equal(slots.at(-1)?.time, "19:30");
    assert.equal(
      slots.some(({ time }) => time === "20:30"),
      false,
    );
  });

  it("ancla los límites de llegadas al horario de apertura configurado", () => {
    const configuration = createRestaurantConfiguration({
      reservation: {
        openingTime: "13:15",
        maxReservationsPerSlot: 1,
      },
    });
    const service = createReservationService(configuration);
    const date = addCalendarDays(today, 1);
    const options = {
      reference,
      reservations: [reservation("13:30", 1, [11], date)],
    };

    assert.equal(
      service.getTableAssignmentResult(
        date,
        "13:15",
        2,
        { kind: "specific", tableId: 1 },
        options,
      ).reason,
      "SLOT_FULL",
    );
    assert.equal(
      service
        .getAvailableTimeSlots(date, 2, options)
        .find(({ time }) => time === "13:15")?.status,
      "unavailable",
    );
  });

  it("aplica las prioridades, preferencias y secuencias de asignación inyectadas", () => {
    const assignment = DEFAULT_RESTAURANT_CONFIGURATION.assignment;
    /** Crea un servicio variando solo las reglas que recibe cada comparación. */
    const serviceFor = (overrides: Partial<typeof assignment>) =>
      createReservationService(
        createRestaurantConfiguration({ assignment: overrides }),
      );
    const options = { reference, reservations: [] };
    const date = addCalendarDays(today, 1);

    assert.deepEqual(
      serviceFor({
        terraceThreePersonPriority: [1, 9, 10, 2, 3, 4, 5, 6, 7, 8],
      }).getTableAssignmentResult(
        date,
        "14:00",
        3,
        { kind: "automatic" },
        options,
      ).assignment?.tableIds,
      [1],
    );
    assert.deepEqual(
      serviceFor({
        terraceSmallTablePriority: [2, 1, 3, 4, 5, 6, 7, 8, 9, 10],
      }).getTableAssignmentResult(
        date,
        "14:00",
        2,
        { kind: "automatic" },
        options,
      ).assignment?.tableIds,
      [2],
    );
    assert.deepEqual(
      serviceFor({
        terracePreferredSequences: assignment.terracePreferredSequences.map(
          (sequence, index) => (index === 2 ? [1, 2, 6] : sequence),
        ),
      }).getTableAssignmentResult(
        date,
        "14:00",
        8,
        { kind: "automatic" },
        options,
      ).assignment?.tableIds,
      [1, 2, 6],
    );
    assert.deepEqual(
      serviceFor({
        terraceOriginTwoSequences: assignment.terraceOriginTwoSequences.map(
          (sequence, index) => (index === 2 ? [2, 1, 6] : sequence),
        ),
      }).getTableAssignmentResult(
        date,
        "14:00",
        8,
        { kind: "specific", tableId: 2 },
        options,
      ).assignment?.tableIds,
      [2, 1, 6],
    );
    assert.deepEqual(
      serviceFor({
        terraceEightPersonPreferences: {
          ...assignment.terraceEightPersonPreferences,
          5: [5, 7, 3],
        },
      }).getTableAssignmentResult(
        date,
        "14:00",
        8,
        { kind: "specific", tableId: 5 },
        options,
      ).assignment?.tableIds,
      [5, 7, 3],
    );
    assert.deepEqual(
      serviceFor({
        terraceThreeTableAlternatives: [6, 8, 4],
        terracePreferredSequences: assignment.terracePreferredSequences.map(
          (sequence, index) => (index === 2 ? [1, 2, 3] : sequence),
        ),
      }).getTableAssignmentResult(
        date,
        "14:00",
        7,
        { kind: "specific", tableId: 1 },
        {
          ...options,
          reservations: [reservation("14:00", 1, [3], date)],
        },
      ).assignment?.tableIds,
      [1, 2, 6],
    );
  });

  it("aplica el orden, la inversión y los pares configurados al agrupar", () => {
    const date = addCalendarDays(today, 1);
    const options = { reference, reservations: [] };
    /** Liga cambios de orden o parejas a un servicio con el resto de defaults. */
    const serviceFor = (
      overrides: Partial<typeof DEFAULT_RESTAURANT_CONFIGURATION.assignment>,
    ) =>
      createReservationService(
        createRestaurantConfiguration({ assignment: overrides }),
      );

    assert.deepEqual(
      serviceFor({
        interiorTableOrder: [11, 13, 12, 14, 15, 16, 17, 18, 19, 20],
      }).getTableAssignmentResult(
        date,
        "14:00",
        4,
        { kind: "specific", tableId: 11 },
        options,
      ).assignment?.tableIds,
      [11, 13],
    );
    assert.deepEqual(
      serviceFor({
        interiorReverseOrderOrigins: [12],
      }).getTableAssignmentResult(
        date,
        "14:00",
        4,
        { kind: "specific", tableId: 12 },
        options,
      ).assignment?.tableIds,
      [12, 11],
    );

    const blockedPreferredPair = {
      ...options,
      reservations: [reservation("14:00", 2, [1, 2], date)],
    };
    assert.deepEqual(
      serviceFor({
        terracePairTables: [[5, 6]],
      }).getTableAssignmentResult(
        date,
        "14:00",
        6,
        { kind: "automatic" },
        blockedPreferredPair,
      ).assignment?.tableIds,
      [5, 6],
    );
  });

  it("usa la zona horaria configurada al cargar reservas relativas", () => {
    const date = "2026-07-02";
    const referenceAtMidnightInCanary = new Date("2026-07-01T23:30:00.000Z");
    const utcService = createReservationService(
      createRestaurantConfiguration({
        reservation: { timeZone: "UTC" },
      }),
    );
    const canaryService = createReservationService(
      createRestaurantConfiguration({
        reservation: { timeZone: "Atlantic/Canary" },
      }),
    );

    assert.ok(
      utcService.getTableAssignmentResult(
        date,
        "12:00",
        2,
        { kind: "specific", tableId: 1 },
        { reference: referenceAtMidnightInCanary },
      ).assignment,
    );
    assert.equal(
      canaryService.getTableAssignmentResult(
        date,
        "12:00",
        2,
        { kind: "specific", tableId: 1 },
        { reference: referenceAtMidnightInCanary },
      ).assignment,
      null,
    );
  });

  it("rechaza horas inexistentes y ambiguas en los cambios de hora de Canarias", () => {
    assert.equal(
      getZonedDateTimeTimestamp("2026-03-29", "01:30", "Atlantic/Canary"),
      null,
    );
    assert.equal(
      getZonedDateTimeTimestamp("2026-10-25", "01:30", "Atlantic/Canary"),
      null,
    );
    assert.equal(
      getZonedDateTimeTimestamp("2026-03-29", "02:30", "Atlantic/Canary"),
      Date.parse("2026-03-29T01:30:00.000Z"),
    );
    assert.equal(
      getZonedDateTimeTimestamp("2026-10-25", "02:30", "Atlantic/Canary"),
      Date.parse("2026-10-25T02:30:00.000Z"),
    );
  });

  it("omite horas DST inválidas y calcula antelación y solapamientos por instante", async () => {
    // El horario nocturno hace visible el salto de primavera; los 90 minutos de
    // ocupación son tiempo transcurrido, aunque el reloj local salte una hora.
    const configuration = createRestaurantConfiguration({
      reservation: {
        openingTime: "00:30",
        closingTime: "05:00",
        latestStartTime: "04:00",
        durationMinutes: 90,
        minimumAdvanceMinutes: 60,
      },
    });
    const service = createReservationService(configuration);
    const springDate = "2026-03-29";
    const springStartReservations = [
      reservation("00:30", 2, [1], springDate),
    ];
    const springReference = new Date("2026-03-29T00:30:00.000Z");
    const springSlots = service.getAvailableTimeSlots(springDate, 2, {
      reference: springReference,
      reservations: springStartReservations,
    });

    assert.equal(
      springSlots.find(({ time }) => time === "01:00")?.status,
      "unavailable",
    );
    assert.equal(
      springSlots.find(({ time }) => time === "01:30")?.status,
      "unavailable",
    );
    assert.equal(
      springSlots.find(({ time }) => time === "02:00")?.status,
      "unavailable",
    );
    assert.equal(
      springSlots.find(({ time }) => time === "02:30")?.status,
      "available",
    );
    assert.equal(
      service.getAvailableTables(springDate, "02:30", 2, {
        reference: springReference,
        reservations: springStartReservations,
      }).find(({ id }) => id === 1)?.available,
      false,
    );
    assert.equal(
      service.getAvailableTables(springDate, "03:00", 2, {
        reference: springReference,
        reservations: springStartReservations,
      }).find(({ id }) => id === 1)?.available,
      true,
    );
    const springDraft: ReservationDraft = {
      guestCount: 2,
      date: springDate,
      time: "02:30",
      tablePreference: { kind: "specific", tableId: 2 },
      name: "",
      phone: "",
      observations: "",
    };
    const springConfirmation = await service.submitMockReservation(
      springDraft,
      springReference,
      springStartReservations,
    );
    assert.match(springConfirmation.confirmationCode, /^ALF-SIM-/);
    await assert.rejects(
      service.submitMockReservation(
        { ...springDraft, time: "01:30" },
        springReference,
        [],
      ),
      /disponibilidad ha cambiado/,
    );
    const reconciledSpringDraft = service.reconcileReservationDraft(
      { ...springDraft, time: "01:30" },
      springReference,
      [],
    );
    assert.equal(reconciledSpringDraft.time, null);
    assert.equal(reconciledSpringDraft.tablePreference, null);
    await assert.rejects(
      service.submitMockReservation(
        { ...springDraft, tablePreference: { kind: "specific", tableId: 1 } },
        springReference,
        springStartReservations,
      ),
      /disponibilidad ha cambiado/,
    );

    // En otoño 01:00 y 01:30 tienen dos ocurrencias: se rechazan ambas en vez
    // de escoger una implícitamente al consultar o confirmar la reserva.
    const fallConfiguration = createRestaurantConfiguration({
      reservation: {
        openingTime: "00:30",
        closingTime: "04:00",
        latestStartTime: "03:00",
        durationMinutes: 90,
      },
    });
    const fallService = createReservationService(fallConfiguration);
    const fallDate = "2026-10-25";
    const fallReference = new Date("2026-10-24T23:30:00.000Z");
    const fallReservations = [reservation("00:30", 2, [1], fallDate)];
    const fallSlots = fallService.getAvailableTimeSlots(fallDate, 2, {
      reference: fallReference,
      reservations: fallReservations,
    });

    assert.equal(
      fallSlots.find(({ time }) => time === "01:00")?.status,
      "unavailable",
    );
    assert.equal(
      fallSlots.find(({ time }) => time === "01:30")?.status,
      "unavailable",
    );
    assert.equal(
      fallSlots.find(({ time }) => time === "02:00")?.status,
      "available",
    );
    await assert.rejects(
      fallService.submitMockReservation(
        {
          guestCount: 2,
          date: fallDate,
          time: "01:30",
          tablePreference: { kind: "specific", tableId: 2 },
          name: "",
          phone: "",
          observations: "",
        },
        fallReference,
        fallReservations,
      ),
      /disponibilidad ha cambiado/,
    );
  });

  it("crea servicios aislados con configuraciones independientes", () => {
    const configuration21 = createRestaurantConfiguration({
      reservation: { closingTime: "21:00", durationMinutes: 90 },
    });
    const configuration21Snapshot = structuredClone(configuration21);
    const defaultConfigurationSnapshot = structuredClone(
      DEFAULT_RESTAURANT_CONFIGURATION,
    );
    const service21 = createReservationService(
      configuration21,
    );
    const defaultService = createReservationService(
      DEFAULT_RESTAURANT_CONFIGURATION,
    );
    const slots21 = service21.getAvailableTimeSlots(today, 2, {
      reference,
      reservations: [],
    });
    const defaultSlots = defaultService.getAvailableTimeSlots(today, 2, {
      reference,
      reservations: [],
    });
    assert.equal(slots21.at(-1)?.time, "19:30");
    assert.equal(defaultSlots.at(-1)?.time, "20:30");
    assert.equal(
      service21.getTableAssignmentResult(
        today,
        "20:30",
        2,
        { kind: "automatic" },
        { reference },
      ).reason,
      "INVALID_TIME",
    );
    assert.ok(
      defaultService.getTableAssignmentResult(
        today,
        "20:30",
        2,
        { kind: "automatic" },
        { reference, reservations: [] },
      ).assignment,
    );
    assert.deepEqual(configuration21, configuration21Snapshot);
    assert.deepEqual(
      DEFAULT_RESTAURANT_CONFIGURATION,
      defaultConfigurationSnapshot,
    );
  });

  it("rechaza configuraciones incompatibles y capacidad por mesa insuficiente", () => {
    const impossibleGuestLimit = createRestaurantConfiguration({
      reservation: { maxGuests: 23 },
    });
    assert.ok(
      validateRestaurantConfiguration(impossibleGuestLimit).includes(
        "maxGuestsExceedsPhysicalCapacity",
      ),
    );
    assert.throws(
      () => createReservationService(impossibleGuestLimit),
      /maxGuestsExceedsPhysicalCapacity/,
    );

    const tablesWithOneChair = RESTAURANT_TABLES.map((table) =>
      table.id === 1 ? { ...table, normalChairCount: 1 } : table,
    );
    const oneChairTableConfiguration = createRestaurantConfiguration({
      tables: tablesWithOneChair,
      reservation: { totalChairs: 41 },
    });
    assert.deepEqual(
      validateRestaurantConfiguration(oneChairTableConfiguration),
      [],
    );
    const service = createReservationService(oneChairTableConfiguration);
    const result = service.getTableAssignmentResult(
      addCalendarDays(today, 1),
      "14:00",
      3,
      { kind: "specific", tableId: 1 },
      { reference, reservations: [] },
    );
    assert.equal(result.assignment?.tableIds.length, 2);
    assert.ok(result.assignment?.tableIds.includes(1));
    assert.equal(
      service.getTableAssignmentResult(
        addCalendarDays(today, 1),
        "14:00",
        2,
        { kind: "specific", tableId: 1 },
        { reference, reservations: [] },
      ).assignment?.headSeatsUsed,
      1,
    );
  });

  it("mantiene configuración combinada en franjas, aforo y asignación", () => {
    // Combinar cambios detecta fugas de defaults que una modificación aislada
    // podría ocultar: horario, duración, antelación, llegadas, aforo y capacidad.
    const configuration = createRestaurantConfiguration({
      reservation: {
        openingTime: "13:00",
        closingTime: "21:00",
        latestStartTime: "20:30",
        durationMinutes: 120,
        minimumAdvanceMinutes: 180,
        maxReservationsPerSlot: 1,
        maxGuests: 6,
        totalChairs: 6,
      },
      assignment: {
        singleTableCapacity: 2,
      },
    });
    const service = createReservationService(configuration);
    const referenceAtEleven = new Date("2026-03-28T11:00:00.000Z");
    assert.deepEqual(validateRestaurantConfiguration(configuration), []);
    const slots = service.getAvailableTimeSlots(today, 2, {
      reference: referenceAtEleven,
      reservations: [],
    });

    assert.equal(slots[0].time, "13:00");
    assert.equal(slots[0].status, "unavailable");
    assert.equal(
      slots.find(({ time }) => time === "14:00")?.status,
      "available",
    );
    assert.equal(slots.at(-1)?.time, "19:00");
    assert.equal(
      service.getTableAssignmentResult(
        today,
        "14:00",
        2,
        { kind: "automatic" },
        {
          reference: referenceAtEleven,
          reservations: [reservation("14:00", 2, [1])],
        },
      ).reason,
      "SLOT_FULL",
    );
    assert.equal(
      service.getTableAssignmentResult(
        today,
        "14:00",
        3,
        { kind: "automatic" },
        {
          reference: referenceAtEleven,
          reservations: [reservation("13:00", 4, [1])],
        },
      ).reason,
      "INSUFFICIENT_CHAIRS",
    );
    assert.equal(
      service.getTableAssignmentResult(
        today,
        "14:00",
        3,
        { kind: "automatic" },
        { reference: referenceAtEleven, reservations: [] },
      ).assignment?.requiredTables,
      2,
    );

    const blockedByLongerDuration = service.getTableAssignmentResult(
      today,
      "18:30",
      2,
      { kind: "specific", tableId: 1 },
      {
        reference: referenceAtEleven,
        reservations: [reservation("17:00", 2, [1])],
      },
    );
    const freeAtDurationBoundary = service.getTableAssignmentResult(
      today,
      "19:00",
      2,
      { kind: "specific", tableId: 1 },
      {
        reference: referenceAtEleven,
        reservations: [reservation("17:00", 2, [1])],
      },
    );
    assert.equal(blockedByLongerDuration.assignment, null);
    assert.ok(freeAtDurationBoundary.assignment);
  });

  it("reconcilia y confirma usando la misma configuración inyectada", async () => {
    const configuration = createRestaurantConfiguration({
      reservation: {
        openingTime: "13:00",
        minimumAdvanceMinutes: 60,
      },
    });
    const service = createReservationService(configuration);
    const tomorrow = addCalendarDays(today, 1);
    const incompleteDraft: ReservationDraft = {
      guestCount: 2,
      date: tomorrow,
      time: "12:30",
      tablePreference: { kind: "specific", tableId: 1 },
      name: "",
      phone: "",
      observations: "",
    };
    const reconciled = service.reconcileReservationDraft(
      incompleteDraft,
      reference,
    );

    assert.equal(reconciled.time, null);
    assert.equal(reconciled.tablePreference, null);
    await assert.rejects(
      service.submitMockReservation(incompleteDraft, reference),
      /hora seleccionada/,
    );

    const validDraft = {
      ...incompleteDraft,
      time: "13:00",
    };
    const confirmation = await service.submitMockReservation(
      validDraft,
      reference,
    );
    assert.match(confirmation.confirmationCode, /^ALF-SIM-/);
    await assert.rejects(
      submitMockReservation(incompleteDraft, reference, configuration),
      /hora seleccionada/,
    );
  });

  it("confirma con el mismo conjunto de reservas usado para disponibilidad", async () => {
    const service = createReservationService(DEFAULT_RESTAURANT_CONFIGURATION);
    const date = today;
    const draft: ReservationDraft = {
      guestCount: 2,
      date,
      time: "12:00",
      tablePreference: { kind: "specific", tableId: 1 },
      name: "",
      phone: "",
      observations: "",
    };
    const options = { reference, reservations: [] as const };

    assert.ok(
      service.getTableAssignmentResult(
        date,
        draft.time!,
        draft.guestCount!,
        draft.tablePreference!,
        options,
      ).assignment,
    );
    await service.submitMockReservation(draft, reference, []);
  });

  it("aplica capacidades de mesa personalizadas al motor de asignación", () => {
    const tables = RESTAURANT_TABLES.map((table) =>
      table.id === 1 ? { ...table, normalChairCount: 3 } : table,
    );
    const configuration = createRestaurantConfiguration({
      tables,
      assignment: {
        seatsPerTable: 3,
        singleTableCapacity: 4,
      },
    });
    const service = createReservationService(configuration);
    const result = service.getTableAssignmentResult(
      addCalendarDays(today, 1),
      "14:00",
      4,
      { kind: "specific", tableId: 1 },
      { reference, reservations: [] },
    );

    assert.equal(result.assignment?.requiredTables, 1);
    assert.equal(result.assignment?.tableIds[0], 1);
  });

  it("aplica los límites configurados de asientos y cabeceras", () => {
    const configuration = createRestaurantConfiguration({
      reservation: { maxGuests: 20 },
      assignment: {
        seatsPerTable: 2,
        singleTableCapacity: 2,
        singleTableHeadSeats: 0,
        groupHeadSeats: 0,
      },
    });
    const service = createReservationService(configuration);
    const result = service.getTableAssignmentResult(
      addCalendarDays(today, 1),
      "14:00",
      5,
      { kind: "automatic" },
      { reference, reservations: [] },
    );

    assert.deepEqual(validateRestaurantConfiguration(configuration), []);
    assert.equal(getTableCapacity(1, configuration), 2);
    assert.equal(getTableCapacity(2, configuration), 4);
    assert.equal(result.assignment?.requiredTables, 3);
    assert.equal(result.assignment?.headSeatsUsed, 0);
  });

  it("respeta límites personalizados de comensales e intervalo horario", () => {
    const configuration = createRestaurantConfiguration({
      reservation: {
        openingTime: "13:00",
        closingTime: "21:00",
        slotMinutes: 60,
        maxGuests: 3,
      },
    });
    const service = createReservationService(configuration);
    const slots = service.getAvailableTimeSlots(addCalendarDays(today, 1), 3, {
      reference,
      reservations: [],
    });

    assert.deepEqual(
      slots.map(({ time }) => time),
      ["13:00", "14:00", "15:00", "16:00", "17:00", "18:00", "19:00"],
    );
    assert.equal(
      service.getTableAssignmentResult(
        addCalendarDays(today, 1),
        "14:00",
        4,
        { kind: "automatic" },
        { reference, reservations: [] },
      ).reason,
      "INVALID_GUEST_COUNT",
    );
  });

  it("mide escenarios representativos de asignación", () => {
    // Es una medición informativa: no existe un umbral de latencia que haga
    // fallar la suite y no sustituye a una prueba de carga del futuro backend.
    const iterations = 200;
    const durations: number[] = [];
    for (const guests of [1, 2, 3, 4, 6, 8, 12, 16, 20, 22]) {
      const start = process.hrtime.bigint();
      for (let index = 0; index < iterations; index += 1) {
        getTableAssignmentResult({
          tables: RESTAURANT_TABLES,
          freeTableIds: RESTAURANT_TABLES.map((table) => table.id),
          guestCount: guests,
          preference: { kind: "automatic" },
        });
      }
      durations.push(Number(process.hrtime.bigint() - start) / 1_000_000);
    }
    assert.equal(durations.length, 10);
  });
});

/**
 * Evita que el plano habilite una mesa que la selección específica rechazaría.
 * Compara los servicios de datos del plano y asignación, sin renderizar React,
 * con local vacío, terraza ocupada e interior ocupado: 3 × 22 × 20 = 1.320 casos.
 */
describe("integracion permanente del plano y servicios", () => {
  it("evalúa exactamente 1320 comprobaciones con ocupaciones controladas", () => {
    const tomorrow = addCalendarDays(today, 1);
    const referenceDate = new Date("2026-03-28T10:00:00.000Z");
    const occupancyConfigs: readonly (readonly number[])[] = [
      [],
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      [11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
    ];
    let checked = 0;

    for (const occupiedTableIds of occupancyConfigs) {
      const reservations: MockReservation[] =
        occupiedTableIds.length === 0
          ? []
          : [
              {
                date: tomorrow,
                startTime: "12:00",
                guestCount: 2,
                tableIds: [...occupiedTableIds],
              },
            ];

      for (let guestCount = 1; guestCount <= 22; guestCount += 1) {
        const tables = getAvailableTables(tomorrow, "12:00", guestCount, {
          reference: referenceDate,
          reservations,
        });
        for (let tableId = 1; tableId <= 20; tableId += 1) {
          checked += 1;
          const table = tables.find((item) => item.id === tableId);
          assert.ok(table);
          const assignment = getTableAssignment(
            tomorrow,
            "12:00",
            guestCount,
            { kind: "specific", tableId },
            { reference: referenceDate, reservations },
          );
          assert.equal(assignment !== null, table.available);
          if (assignment) {
            assert.ok(assignment.tableIds.includes(tableId));
            assert.equal(assignment.zone, table.zone);
          }
        }
      }
    }
    assert.equal(checked, 1320);
  });
});

/**
 * Compara la existencia de solución con un oráculo independiente de prioridades.
 * Recorre exhaustivamente el producto de las muestras declaradas, no todos los
 * subconjuntos posibles del local: 12 × 8 × 22 × 22 × 2 = 92.928 evaluaciones.
 */
describe("simulaciones exhaustivas de asignacion", () => {
  // Cada bit 0..9 indica si está libre la mesa de terraza 1..10. Las doce
  // muestras incluyen vacío, completo, extremos, parejas y huecos interiores.
  const terraceMasks = [0, 1, 2, 3, 7, 43, 173, 256, 512, 768, 1022, 1023];
  // El interior se muestrea con prefijos libres de longitud variable desde 11.
  const interiorCounts = [0, 1, 2, 3, 4, 6, 8, 10];

  /**
   * Expresa la capacidad física inicial sin llamar al cálculo de producción.
   * @param tableCount - Número positivo de mesas de una misma zona.
   * @returns Tres plazas para una mesa o dos por mesa más dos cabeceras.
   */
  function physicalCapacity(tableCount: number): number {
    return tableCount === 1 ? 3 : tableCount * 2 + 2;
  }

  /**
   * Calcula el mínimo de mesas de terraza con las reglas iniciales del oráculo.
   * @param guestCount - Comensales de la simulación, entre 1 y 22.
   * @returns Cantidad mínima que admite el grupo usando las cabeceras de terraza.
   */
  function terraceRequired(guestCount: number): number {
    if (guestCount <= 3) return 1;
    if (guestCount <= 6) return 2;
    return Math.ceil((guestCount - 2) / 2);
  }

  /**
   * Determina si existe espacio de terraza sin imponer un orden preferente.
   * @param terraceIds - Identificadores de mesas libres de terraza.
   * @param guestCount - Tamaño del grupo simulado.
   * @returns Si el número de mesas libres satisface el mínimo y la capacidad.
   */
  function terraceExists(
    terraceIds: readonly number[],
    guestCount: number,
  ): boolean {
    const required = terraceRequired(guestCount);
    return (
      terraceIds.length >= required && guestCount <= physicalCapacity(required)
    );
  }

  /**
   * Decide viabilidad por capacidad y zona sin reutilizar las búsquedas del motor.
   * La preferencia específica debe estar libre; las cabeceras interiores solo
   * sirven si no existe solución convencional ni alternativa de terraza.
   * @param terraceIds - Mesas libres de terraza en esta muestra.
   * @param interiorIds - Mesas libres de interior en esta muestra.
   * @param guestCount - Comensales solicitados, sujetos al límite inicial de 22.
   * @param preference - Elección automática o identificador obligatorio.
   * @param exceptionAllowed - Permite evaluar cabeceras interiores como último recurso.
   * @returns Si debe existir alguna asignación, sin predecir su orden concreto.
   */
  function referenceSolutionExists(
    terraceIds: readonly number[],
    interiorIds: readonly number[],
    guestCount: number,
    preference: TablePreference,
    exceptionAllowed: boolean,
  ): boolean {
    if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > 22) {
      return false;
    }
    if (preference.kind === "specific") {
      if (!Number.isInteger(preference.tableId) || preference.tableId < 1)
        return false;
      if (preference.tableId === 21) return false;
      if (preference.tableId >= 1 && preference.tableId <= 10) {
        if (!terraceIds.includes(preference.tableId)) return false;
        return terraceExists(terraceIds, guestCount);
      }
      if (preference.tableId >= 11 && preference.tableId <= 20) {
        if (!interiorIds.includes(preference.tableId)) return false;
        const conventional = Math.ceil(guestCount / 2);
        if (
          interiorIds.length >= conventional &&
          guestCount <= physicalCapacity(conventional)
        ) {
          return true;
        }
        if (terraceExists(terraceIds, guestCount)) return false;
        if (!exceptionAllowed) return false;
        for (let tableCount = 1; tableCount < conventional; tableCount += 1) {
          const headSeats = guestCount - tableCount * 2;
          const headLimit = tableCount === 1 ? 1 : 2;
          if (
            interiorIds.length >= tableCount &&
            headSeats >= 1 &&
            headSeats <= headLimit &&
            guestCount <= physicalCapacity(tableCount)
          ) {
            return true;
          }
        }
        return false;
      }
      return false;
    }

    if (terraceExists(terraceIds, guestCount)) return true;
    const conventional = Math.ceil(guestCount / 2);
    if (
      interiorIds.length >= conventional &&
      guestCount <= physicalCapacity(conventional)
    ) {
      return true;
    }
    if (!exceptionAllowed) return false;
    for (let tableCount = 1; tableCount < conventional; tableCount += 1) {
      const headSeats = guestCount - tableCount * 2;
      const headLimit = tableCount === 1 ? 1 : 2;
      if (
        interiorIds.length >= tableCount &&
        headSeats >= 1 &&
        headSeats <= headLimit &&
        guestCount <= physicalCapacity(tableCount)
      ) {
        return true;
      }
    }
    return false;
  }

  it("evalúa exactamente 92928 combinaciones independientes", () => {
    let combinationsEvaluated = 0;
    const start = process.hrtime.bigint();
    let violations = 0;

    for (const terraceMask of terraceMasks) {
      const terraceIds = Array.from(
        { length: 10 },
        (_, index) => index + 1,
      ).filter((tableId) => (terraceMask & (1 << (tableId - 1))) !== 0);

      for (const interiorCount of interiorCounts) {
        const interiorIds = Array.from(
          { length: interiorCount },
          (_, index) => index + 11,
        );
        const freeTableIds = [...terraceIds, ...interiorIds];

        for (let guestCount = 1; guestCount <= 22; guestCount += 1) {
          // 22 preferencias: automática, las 20 mesas existentes y la mesa 21
          // inexistente, que debe rechazarse incluso cuando haya recursos.
          const preferences: TablePreference[] = [
            { kind: "automatic" },
            ...Array.from({ length: 20 }, (_, index) => ({
              kind: "specific" as const,
              tableId: index + 1,
            })),
            { kind: "specific", tableId: 21 },
          ];

          for (const preference of preferences) {
            for (const exceptionAllowed of [false, true]) {
              combinationsEvaluated += 1;
              const result = getTableAssignmentResult({
                tables: RESTAURANT_TABLES,
                freeTableIds,
                guestCount,
                preference,
                configuration: exceptionAllowed
                  ? DEFAULT_RESTAURANT_CONFIGURATION
                  : noIndoorHeadSeats,
              });
              const shouldExist = referenceSolutionExists(
                terraceIds,
                interiorIds,
                guestCount,
                preference,
                exceptionAllowed,
              );

              if ((result.assignment !== null) !== shouldExist) {
                violations += 1;
                assert.fail(
                  `combinación inconsistente: terrace=${terraceMask}, interior=${interiorCount}, guests=${guestCount}, preference=${JSON.stringify(preference)}, exceptions=${exceptionAllowed}, reason=${result.reason}`,
                );
              }

              if (result.assignment) {
                assert.equal(
                  new Set(result.assignment.tableIds).size,
                  result.assignment.tableIds.length,
                );
                assert.ok(
                  guestCount <=
                    physicalCapacity(result.assignment.requiredTables),
                );
                assert.ok(
                  result.assignment.headSeatsUsed <=
                    (result.assignment.requiredTables === 1 ? 1 : 2),
                );
                if (preference.kind === "specific") {
                  assert.ok(
                    result.assignment.tableIds.includes(preference.tableId),
                  );
                }
              }
            }
          }
        }
      }
    }

    const elapsedMs = Number(process.hrtime.bigint() - start) / 1_000_000;
    console.log(
      `92.928 simulaciones: ${combinationsEvaluated} comprobadas en ${elapsedMs.toFixed(2)} ms, ${violations} incumplimientos`,
    );
    assert.equal(combinationsEvaluated, 92_928);
    assert.equal(violations, 0);
  });
});

/**
 * Carga 17 escenarios externos y comprueba resultados exactos o motivos esperados.
 * Añade invariantes de capacidad, unicidad y selección, además de estabilidad
 * del conjunto asignado al invertir el orden de entrada de las mesas libres.
 */
describe("escenarios JSON y invariantes", () => {
  const scenarios = JSON.parse(
    readFileSync(
      new URL("./assignmentScenarios.json", import.meta.url),
      "utf8",
    ),
  ) as AssignmentScenario[];

  for (const scenario of scenarios) {
    it(`escenario JSON: ${scenario.name}`, () => {
      const result = getTableAssignmentResult({
        tables: RESTAURANT_TABLES,
        ...scenario.input,
      });
      if (scenario.reason) {
        assert.equal(result.assignment, null, scenario.name);
        assert.equal(result.reason, scenario.reason, scenario.name);
        return;
      }
      if (!scenario.expected) {
        assert.fail(`${scenario.name}: missing expected result`);
      }
      assert.ok(result.assignment, scenario.name);
      assert.equal(
        result.assignment.zone,
        scenario.expected.zone,
        scenario.name,
      );
      assert.deepEqual(
        result.assignment.tableIds,
        scenario.expected.tableIds,
        scenario.name,
      );
      assert.equal(
        result.assignment.requiredTables,
        scenario.expected.requiredTables,
        scenario.name,
      );
      assert.equal(
        result.assignment.headSeatsUsed,
        scenario.expected.headSeatsUsed,
        scenario.name,
      );
      assert.equal(
        result.assignment.isExceptional,
        scenario.expected.isExceptional,
        scenario.name,
      );
    });
  }

  it("valida la capacidad física y el número de cabeceras", () => {
    assert.equal(getPhysicalTableCapacity(1), 3);
    assert.equal(getPhysicalTableCapacity(2), 6);
    assert.equal(getPhysicalTableCapacity(3), 8);
    assert.equal(getPhysicalTableCapacity(9), 20);
    assert.equal(getPhysicalTableCapacity(10), 22);
    assert.equal(getHeadSeatsLimit(1), 1);
    assert.equal(getHeadSeatsLimit(3), 2);

    for (let guests = 1; guests <= 22; guests += 1) {
      for (const freeTableIds of [
        RESTAURANT_TABLES.map((table) => table.id),
        [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
        [11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
      ]) {
        const result = getTableAssignmentResult({
          tables: RESTAURANT_TABLES,
          freeTableIds,
          guestCount: guests,
          preference: { kind: "automatic" },
        });
        if (!result.assignment) continue;
        const assignment = result.assignment;
        assert.equal(assignment.tableIds.length, assignment.requiredTables);
        assert.equal(
          new Set(assignment.tableIds).size,
          assignment.tableIds.length,
        );
        assert.ok(
          guests <= getPhysicalTableCapacity(assignment.requiredTables),
        );
        assert.ok(
          assignment.headSeatsUsed <=
            getHeadSeatsLimit(assignment.requiredTables),
        );
        if (assignment.zone === "interior") {
          if (!assignment.isExceptional) {
            assert.equal(assignment.headSeatsUsed, 0);
          }
        }
      }
    }
  });

  it("evalúa ocupaciones parciales y alteraciones deterministas", () => {
    const configurations = [
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
      [1, 2, 5, 6, 11, 12, 13, 14],
      [3, 4, 7, 8, 9, 10, 15, 16, 17, 18, 19, 20],
      [9, 10],
      [],
    ];
    let combinationsEvaluated = 0;

    for (const freeTableIds of configurations) {
      const shuffled = [...freeTableIds].reverse();
      for (let guests = 1; guests <= 22; guests += 1) {
        for (const preference of [
          { kind: "automatic" } as const,
          ...freeTableIds.map((tableId) => ({
            kind: "specific" as const,
            tableId,
          })),
        ]) {
          combinationsEvaluated += 1;
          const original = [...freeTableIds];
          const result = getTableAssignmentResult({
            tables: RESTAURANT_TABLES,
            freeTableIds,
            guestCount: guests,
            preference,
          });
          const shuffledResult = getTableAssignmentResult({
            tables: RESTAURANT_TABLES,
            freeTableIds: shuffled,
            guestCount: guests,
            preference,
          });
          assert.deepEqual(freeTableIds, original);
          // Se compara el conjunto ordenado: invertir la entrada no debe cambiar
          // las mesas elegidas, aunque el orden de presentación no se exige aquí.
          assert.equal(
            result.assignment
              ? [...result.assignment.tableIds].sort((a, b) => a - b).join(",")
              : null,
            shuffledResult.assignment
              ? [...shuffledResult.assignment.tableIds]
                  .sort((a, b) => a - b)
                  .join(",")
              : null,
          );
          if (!result.assignment) continue;
          assert.equal(
            new Set(result.assignment.tableIds).size,
            result.assignment.tableIds.length,
          );
          assert.ok(
            result.assignment.tableIds.every((tableId) =>
              freeTableIds.includes(tableId),
            ),
          );
          assert.ok(
            guests <=
              getPhysicalTableCapacity(result.assignment.requiredTables),
          );
          if (preference.kind === "specific") {
            assert.ok(result.assignment.tableIds.includes(preference.tableId));
          }
        }
      }
    }
    assert.ok(combinationsEvaluated >= 1000);
  });
});
