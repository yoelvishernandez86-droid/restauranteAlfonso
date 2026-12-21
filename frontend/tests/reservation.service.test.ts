import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  getAvailableTimeSlots,
  getTableAssignment,
  getTableCapacity,
} from "../src/services/reservation.service.ts";
import type { MockReservation } from "../src/types/reservation.type";
import {
  addCalendarDays,
  getCanaryDateKey,
} from "../src/utils/reservationDate.ts";
import {
  INITIAL_RESERVATION_STATE,
  reservationWizardReducer,
} from "../src/pages/reservations/reservationWizard.ts";

const reference = new Date("2026-03-28T10:00:00.000Z");
const today = getCanaryDateKey(reference);

function reservation(
  startTime: string,
  guestCount: number,
  tableIds: number[],
): MockReservation {
  return { date: today, startTime, guestCount, tableIds };
}

describe("reglas de reservas", () => {
  it("calcula la capacidad de agrupaciones de mesas", () => {
    assert.equal(getTableCapacity(1), 3);
    assert.equal(getTableCapacity(2), 6);
    assert.equal(getTableCapacity(3), 8);
    assert.equal(getTableCapacity(4), 10);
    assert.equal(getTableCapacity(10), 22);
    assert.throws(() => getTableCapacity(0), RangeError);
  });

  it("usa bloques de 30 minutos y limita el inicio a las 20:30", () => {
    const slots = getAvailableTimeSlots(today, 2, { reference });

    assert.equal(slots.length, 18);
    assert.equal(slots[0].time, "12:00");
    assert.equal(slots.at(-1)?.time, "20:30");
    assert.ok(
      slots.every(
        ({ time }, index) =>
          index === 0 ||
          Number(time.slice(-2)) % 30 === 0,
      ),
    );
  });

  it("bloquea un tercer turno en una franja ya ocupada por dos reservas", () => {
    const existing = [
      reservation("12:00", 2, [1]),
      reservation("12:30", 2, [2]),
    ];

    assert.equal(
      getTableAssignment(
        today,
        "13:00",
        2,
        { kind: "automatic" },
        { reference, reservations: existing },
      ),
      null,
    );
  });

  it("respeta las 40 sillas disponibles durante el intervalo completo", () => {
    const existing = [reservation("12:00", 19, [1, 2, 3, 4, 5, 6, 7, 8, 9])];

    assert.notEqual(
      getTableAssignment(
        today,
        "12:00",
        22,
        { kind: "automatic" },
        { reference, reservations: [] },
      ),
      null,
    );
    assert.equal(
      getTableAssignment(
        today,
        "12:00",
        22,
        { kind: "automatic" },
        { reference, reservations: existing },
      ),
      null,
    );
  });

  it("agrupa mesas solo dentro de su zona e incluye la mesa solicitada", () => {
    const existing = [reservation("12:00", 8, [1, 2, 3, 4, 5, 6, 7, 8])];
    const selectedTable = getTableAssignment(
      today,
      "12:30",
      4,
      { kind: "specific", tableId: 9 },
      { reference, reservations: existing },
    );
    const unavailableCrossZoneGroup = getTableAssignment(
      today,
      "12:30",
      7,
      { kind: "specific", tableId: 9 },
      { reference, reservations: existing },
    );

    assert.ok(selectedTable?.tableIds.includes(9));
    assert.equal(unavailableCrossZoneGroup, null);
  });

  it("libera la misma mesa al terminar el bloqueo de 90 minutos", () => {
    assert.equal(
      getTableAssignment(today, "18:30", 2, {
        kind: "specific",
        tableId: 8,
      }, { reference }),
      null,
    );
    assert.equal(
      getTableAssignment(today, "20:00", 2, {
        kind: "specific",
        tableId: 8,
      }, { reference }),
      null,
    );
    assert.notEqual(
      getTableAssignment(today, "20:30", 2, {
        kind: "specific",
        tableId: 8,
      }, { reference }),
      null,
    );
  });

  it("deshabilita las horas pasadas según la hora local de Canarias", () => {
    const afterNoon = new Date("2026-03-28T12:15:00.000Z");
    const slots = getAvailableTimeSlots(today, 2, { reference: afterNoon });

    assert.equal(
      slots.find(({ time }) => time === "12:00")?.status,
      "unavailable",
    );
    assert.equal(
      slots.find(({ time }) => time === "12:30")?.status,
      "unavailable",
    );
  });

  it("calcula los días de calendario en Atlantic/Canary al cruzar medianoche", () => {
    const afterCanaryMidnight = new Date("2026-03-29T23:30:00.000Z");

    assert.equal(getCanaryDateKey(afterCanaryMidnight), "2026-03-30");
    assert.equal(addCalendarDays("2026-03-28", 1), "2026-03-29");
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
});
