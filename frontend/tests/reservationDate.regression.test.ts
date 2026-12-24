/**
 * Fija las regresiones de fechas civiles y años anteriores al 100 del motor.
 * Las etiquetas deben conservar el calendario en cualquier zona configurada,
 * mientras que la conversión de horas sí debe producir el instante de esa zona.
 * Usa resultados de calendario e ISO explícitos, sin depender del reloj real.
 * Incluye offsets históricos con segundos y mantiene el rechazo de huecos y
 * repeticiones estacionales, además de entradas de calendario inexistentes.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  addCalendarDays,
  addCalendarMonths,
  createUtcCalendarDate,
  formatDateKey,
  formatReservationDate,
  getCanaryDateKey,
  getCanaryMinuteOfDay,
  getDateDifferenceInDays,
  getZonedDateTimeTimestamp,
  isDateBeforeToday,
} from "../src/utils/reservationDate.ts";
import { isValidReservationDateKey } from "../src/utils/reservationValidation.ts";

/** Zonas solicitadas: extremos de offset y cambios estacionales europeos y cubanos. */
const timeZones = [
  "Atlantic/Canary",
  "Europe/Madrid",
  "Pacific/Kiritimati",
  "Pacific/Honolulu",
  "America/Havana",
  "UTC",
];

/** Fechas y rótulos fijados alrededor de saltos horarios y fronteras del calendario. */
const dateLabels = [
  ["2026-03-28", "sábado, 28 de marzo de 2026"],
  ["2026-03-29", "domingo, 29 de marzo de 2026"],
  ["2026-10-25", "domingo, 25 de octubre de 2026"],
  ["2026-03-08", "domingo, 8 de marzo de 2026"],
  ["2026-11-01", "domingo, 1 de noviembre de 2026"],
  ["2024-02-29", "jueves, 29 de febrero de 2024"],
  ["2026-12-31", "jueves, 31 de diciembre de 2026"],
  ["2027-01-01", "viernes, 1 de enero de 2027"],
] as const;

/** Recorre las mismas fechas civiles en todas las zonas sin desplazar sus campos. */
describe("regresión: formato de fechas civiles independiente del offset", () => {
  for (const zone of timeZones) {
    for (const [dateKey, label] of dateLabels) {
      it(`${dateKey} conserva sus campos en ${zone}`, () => {
        assert.equal(formatReservationDate(dateKey, zone), label);
      });
    }
  }

  it("representa una fecha civil aunque la zona haya omitido ese día completo", () => {
    assert.equal(
      formatReservationDate("2011-12-30", "Pacific/Apia"),
      "viernes, 30 de diciembre de 2011",
    );
  });

  it("continúa rechazando una zona desconocida", () => {
    assert.throws(() => formatReservationDate("2026-03-28", "Invalid/Zone"), RangeError);
  });
});

/** Comprueba la aritmética gregoriana sin la conversión implícita de años 0–99 a 1900–1999. */
describe("regresión: años positivos anteriores al 100", () => {
  it("conserva cuatro cifras en claves de calendario y en la observación local", () => {
    assert.equal(formatDateKey(1, 1, 1), "0001-01-01");
    assert.equal(formatDateKey(99, 1, 1), "0099-01-01");
    assert.equal(getCanaryDateKey(new Date("0099-01-01T12:00:00.000Z"), "UTC"), "0099-01-01");
    assert.equal(getCanaryMinuteOfDay(new Date("0099-01-01T12:00:00.000Z"), "UTC"), 720);
  });

  it("suma y resta días al cambiar de mes, año y siglo", () => {
    const cases = [
      ["0099-01-01", 1, "0099-01-02"],
      ["0099-01-31", 1, "0099-02-01"],
      ["0099-03-01", -1, "0099-02-28"],
      ["0099-12-31", 1, "0100-01-01"],
      ["0100-01-01", -1, "0099-12-31"],
      ["0001-01-01", 0, "0001-01-01"],
      ["0001-01-01", 1, "0001-01-02"],
      ["0004-02-28", 1, "0004-02-29"],
      ["0004-02-29", 1, "0004-03-01"],
      ["0004-03-01", -1, "0004-02-29"],
    ] as const;
    for (const [start, days, expected] of cases) {
      assert.equal(addCalendarDays(start, days), expected);
      assert.equal(getDateDifferenceInDays(start, expected), days);
      assert.equal(getDateDifferenceInDays(expected, start), days === 0 ? 0 : -days);
    }
  });

  it("calcula distancias entre fechas a ambos lados del año 100", () => {
    assert.equal(getDateDifferenceInDays("0099-12-31", "0100-01-01"), 1);
    assert.equal(getDateDifferenceInDays("0100-01-01", "0099-12-31"), -1);
    assert.equal(getDateDifferenceInDays("0004-02-28", "0004-03-01"), 2);
    assert.equal(getDateDifferenceInDays("0001-01-01", "0100-01-01"), 36159);
  });

  it("desplaza meses del calendario conservando el año original y normalizando el cambio", () => {
    assert.deepEqual(addCalendarMonths(99, 0, 1), { year: 99, month: 1 });
    assert.deepEqual(addCalendarMonths(99, 11, 1), { year: 100, month: 0 });
    assert.deepEqual(addCalendarMonths(100, 0, -1), { year: 99, month: 11 });
    assert.deepEqual(addCalendarMonths(1, 0, 0), { year: 1, month: 0 });
  });

  it("comparte con la cuadrícula del calendario años, semanas y meses UTC correctos", () => {
    assert.equal(createUtcCalendarDate(1, 0, 1).toISOString(), "0001-01-01T00:00:00.000Z");
    assert.equal(createUtcCalendarDate(1, 0, 1).getUTCDay(), 1);
    assert.equal(createUtcCalendarDate(99, 0, 1).getUTCDay(), 4);
    assert.equal(createUtcCalendarDate(4, 2, 0).getUTCDate(), 29);
    assert.equal(createUtcCalendarDate(100, 2, 0).getUTCDate(), 28);
    assert.equal(createUtcCalendarDate(99, 12, 1).getUTCFullYear(), 100);
  });

  it("formatea el año real sin trasladarlo al siglo XX", () => {
    for (const zone of timeZones) {
      assert.equal(formatReservationDate("0099-01-01", zone), "jueves, 1 de enero de 99");
      assert.equal(formatReservationDate("0004-02-29", zone), "domingo, 29 de febrero de 4");
    }
  });

  it("convierte años bajos a instantes UTC exactos, incluida la medianoche del año 1", () => {
    for (const dateKey of ["0001-01-01", "0004-02-29", "0099-01-01", "0099-12-31", "0100-01-01"]) {
      for (const time of ["00:00", "12:00", "23:59"]) {
        const timestamp = getZonedDateTimeTimestamp(dateKey, time, "UTC");
        assert.equal(timestamp, Date.parse(`${dateKey}T${time}:00.000Z`));
      }
    }
  });

  it("respeta offsets históricos con segundos al convertir fechas locales tempranas", () => {
    const historicalOffsets = [
      ["Atlantic/Canary", "0099-01-01T13:01:36.000Z"],
      ["Europe/Madrid", "0099-01-01T12:14:44.000Z"],
      ["Pacific/Kiritimati", "0099-01-01T22:29:20.000Z"],
      ["Pacific/Honolulu", "0099-01-01T22:31:26.000Z"],
      ["America/Havana", "0099-01-01T17:29:28.000Z"],
    ] as const;
    for (const [zone, iso] of historicalOffsets) {
      const timestamp = getZonedDateTimeTimestamp("0099-01-01", "12:00", zone);
      assert.equal(timestamp, Date.parse(iso));
      assert.notEqual(timestamp, null);
      const observed = new Intl.DateTimeFormat("en-GB", {
        timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
      }).formatToParts(new Date(timestamp!));
      /** Extrae un campo del resultado independiente de Intl para contrastar la vuelta local. */
      const part = (type: Intl.DateTimeFormatPartTypes) => Number(observed.find(entry => entry.type === type)?.value);
      assert.deepEqual([part("year"), part("month"), part("day"), part("hour"), part("minute"), part("second")], [99, 1, 1, 12, 0, 0]);
    }
  });

  it("resuelve el inicio del año 1 aunque el instante UTC pertenezca al año astronómico 0", () => {
    assert.equal(
      getZonedDateTimeTimestamp("0001-01-01", "00:00", "Asia/Kolkata"),
      Date.parse("0000-12-31T18:06:32.000Z"),
    );
  });

  it("mantiene el orden textual de claves admitidas en el cambio de siglo", () => {
    assert.equal(isDateBeforeToday("0099-12-31", "0100-01-01"), true);
    assert.equal(isDateBeforeToday("0100-01-01", "0099-12-31"), false);
  });
});

/** Conserva los rechazos estrictos y la política previa de horas locales no únicas. */
describe("regresión: límites de calendario y cambios estacionales", () => {
  it("acepta bisiestos gregorianos y rechaza días o formatos inexistentes", () => {
    for (const dateKey of ["0004-02-29", "0096-02-29", "2000-02-29", "2024-02-29"]) {
      assert.equal(isValidReservationDateKey(dateKey), true);
    }
    for (const dateKey of ["0000-01-01", "0001-02-29", "0099-02-29", "0100-02-29", "1900-02-29", "2026-04-31", "2026-13-01", "99-01-01"]) {
      assert.equal(isValidReservationDateKey(dateKey), false);
      assert.equal(getZonedDateTimeTimestamp(dateKey, "12:00", "UTC"), null);
      assert.throws(() => addCalendarDays(dateKey, 1), RangeError);
      assert.throws(() => formatReservationDate(dateKey, "UTC"), RangeError);
    }
  });

  it("rechaza huecos y horas repetidas de Canarias, Madrid y La Habana", () => {
    const unavailable = [
      ["2026-03-29", "01:30", "Atlantic/Canary"],
      ["2026-10-25", "01:30", "Atlantic/Canary"],
      ["2026-03-29", "02:30", "Europe/Madrid"],
      ["2026-10-25", "02:30", "Europe/Madrid"],
      ["2026-03-08", "00:30", "America/Havana"],
      ["2026-11-01", "00:30", "America/Havana"],
    ] as const;
    for (const [dateKey, time, zone] of unavailable) {
      assert.equal(getZonedDateTimeTimestamp(dateKey, time, zone), null);
    }
  });

  it("resuelve los instantes vecinos a cambios estacionales sin desplazar la hora", () => {
    const unique = [
      ["2026-03-29", "00:30", "Atlantic/Canary", "2026-03-29T00:30:00.000Z"],
      ["2026-03-29", "02:30", "Atlantic/Canary", "2026-03-29T01:30:00.000Z"],
      ["2026-03-29", "03:30", "Europe/Madrid", "2026-03-29T01:30:00.000Z"],
      ["2026-03-08", "01:30", "America/Havana", "2026-03-08T05:30:00.000Z"],
      ["2026-11-01", "01:30", "America/Havana", "2026-11-01T06:30:00.000Z"],
    ] as const;
    for (const [dateKey, time, zone, iso] of unique) {
      assert.equal(getZonedDateTimeTimestamp(dateKey, time, zone), Date.parse(iso));
    }
  });

  it("mantiene días de calendario completos alrededor de los cambios horarios", () => {
    assert.equal(addCalendarDays("2026-03-28", 1), "2026-03-29");
    assert.equal(addCalendarDays("2026-03-29", 1), "2026-03-30");
    assert.equal(addCalendarDays("2026-10-25", -1), "2026-10-24");
    assert.equal(getDateDifferenceInDays("2026-03-28", "2026-03-30"), 2);
    assert.equal(getDateDifferenceInDays("2026-10-24", "2026-10-26"), 2);
  });
});
