/**
 * Read-only differential oracle for the Python migration. Imports the original
 * TypeScript modules unchanged and exchanges JSON over stdin/stdout with unittest.
 * No npm packages, React, HTTP or database are needed: Node strips the types.
 */
import { readFileSync } from "node:fs";
import {
  createRestaurantConfiguration,
  DEFAULT_RESTAURANT_CONFIGURATION,
} from "../../../../frontend/src/services/reservationConfig.ts";
import { getTableAssignmentResult as physicalAssignment } from "../../../../frontend/src/services/tableAssignmentEngine.ts";
import {
  getTableAssignmentResult as reservationAssignment,
  getAvailableTimeSlots,
  getAvailableTables,
} from "../../../../frontend/src/services/reservation.service.ts";
import {
  getZonedDateTimeTimestamp,
  getCanaryDateKey,
  getCanaryMinuteOfDay,
} from "../../../../frontend/src/utils/reservationDate.ts";

const request = JSON.parse(readFileSync(0, "utf8"));

function evaluate(item) {
  const configuration = createRestaurantConfiguration(
    item.configuration ?? request.configurations?.[item.configurationIndex] ?? {},
  );
  if (item.operation === "physical") {
    return physicalAssignment({ ...item, configuration });
  }
  const options = {
    configuration,
    reference: new Date(item.reference),
    reservations: item.reservations ?? [],
  };
  if (item.operation === "slots") {
    return getAvailableTimeSlots(item.date, item.guestCount, options);
  }
  if (item.operation === "tables") {
    return getAvailableTables(item.date, item.time, item.guestCount, options);
  }
  return reservationAssignment(
    item.date, item.time, item.guestCount, item.preference, options,
  );
}

let response;
if (request.operation === "configuration") {
  response = DEFAULT_RESTAURANT_CONFIGURATION;
} else if (request.operation === "dates") {
  response = {
    runtime: {
      node: process.versions.node,
      icu: process.versions.icu,
      tz: process.versions.tz,
    },
    results: request.cases.map((item) => {
      if (item.reference !== undefined) {
        const reference = new Date(item.reference);
        return {
          dateKey: getCanaryDateKey(reference, item.timeZone),
          minuteOfDay: getCanaryMinuteOfDay(reference, item.timeZone),
        };
      }
      return getZonedDateTimeTimestamp(item.date, item.time, item.timeZone);
    }),
  };
} else if (request.operation === "matrix") {
  // Same matrix as reservation.service.test.ts, now comparing the complete
  // ordered assignment and rejection reason, rather than only feasibility.
  response = [];
  const configurations = [false, true].map((allowIndoorHeadSeatsAsLastResort) =>
    createRestaurantConfiguration({
      reservation: { allowIndoorHeadSeatsAsLastResort },
    }),
  );
  for (const mask of [0, 1, 2, 3, 7, 43, 173, 256, 512, 768, 1022, 1023]) {
    const terrace = Array.from({ length: 10 }, (_, index) => index + 1)
      .filter((id) => (mask & (1 << (id - 1))) !== 0);
    for (const interiorCount of [0, 1, 2, 3, 4, 6, 8, 10]) {
      const freeTableIds = [...terrace,
        ...Array.from({ length: interiorCount }, (_, index) => index + 11)];
      for (let guestCount = 1; guestCount <= 22; guestCount++) {
        for (let tableId = 0; tableId <= 21; tableId++) {
          const preference = tableId === 0
            ? { kind: "automatic" }
            : { kind: "specific", tableId };
          for (const configuration of configurations) {
            response.push(physicalAssignment({
              configuration, guestCount, preference, freeTableIds,
            }));
          }
        }
      }
    }
  }
} else {
  response = request.cases.map(evaluate);
}
process.stdout.write(JSON.stringify(response));
