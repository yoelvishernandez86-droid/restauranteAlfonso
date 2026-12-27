/** Coherencia del recibo y presentación histórica. No conoce reglas IANA ni disponibilidad. */
import type { ConfirmationConditions, ConfirmationDTO, ConfirmedReservation, ConfirmedTable, CreateReservationDTO, PublicConfiguration } from "../types/reservation-api.type.ts";
import type { ReservationZone } from "../types/reservation.type.ts";
import { createUtcCalendarDate, isCivilDate } from "./publicReservationDate.ts";

const SECOND = 1_000_000n;
const MIN_UTC = -62_135_596_800_000_000n;
const MAX_UTC = 253_402_300_799_999_999n;
function invalid(): never { throw new Error("Confirmación incoherente."); }
function civilMicroseconds(date: string, time: string): bigint {
  if (!isCivilDate(date) || !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)) return invalid();
  const [year, month, day] = date.split("-").map(Number), [hour, minute] = time.split(":").map(Number);
  return BigInt(createUtcCalendarDate(year, month - 1, day).getTime()) * 1000n + BigInt(hour * 3600 + minute * 60) * SECOND;
}
export function instantMicroseconds(value: string): bigint {
  const match = /^(\d{4}-\d{2}-\d{2})T((?:[01]\d|2[0-3]):[0-5]\d):([0-5]\d)(?:\.(\d{1,6}))?(Z|([+-])([01]\d|2[0-3]):([0-5]\d))$/.exec(value);
  if (!match) return invalid();
  const offset = match[5] === "Z" ? 0 : (match[6] === "-" ? -1 : 1) * (Number(match[7]) * 3600 + Number(match[8]) * 60);
  const result = civilMicroseconds(match[1], match[2]) + BigInt(match[3]) * SECOND + BigInt((match[4] ?? "").padEnd(6, "0")) - BigInt(offset) * SECOND;
  if (result < MIN_UTC || result > MAX_UTC) return invalid();
  return result;
}
export function utcOffsetSeconds(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || Math.abs(value) >= 86400) return invalid();
  return value;
}
function localEndpoint(instant: bigint, offset: number) {
  const civil = instant + BigInt(utcOffsetSeconds(offset)) * SECOND;
  if (civil < MIN_UTC || civil > MAX_UTC) return invalid();
  // Date solo se usa como calendario UTC, sin consultar la zona del navegador.
  const remainder = ((civil % 1000n) + 1000n) % 1000n;
  const iso = new Date(Number((civil - remainder) / 1000n)).toISOString();
  const fraction = `${iso.slice(20, 23)}${String(remainder).padStart(3, "0")}`.replace(/0+$/, "");
  const seconds = iso.slice(17, 19);
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) + (seconds !== "00" || fraction ? `:${seconds}${fraction ? `.${fraction}` : ""}` : "") };
}
export function captureConfirmationConditions(configuration: PublicConfiguration): ConfirmationConditions {
  return Object.freeze({ configurationId: configuration.configurationId, timeZone: configuration.timeZone, durationMinutes: configuration.durationMinutes, tables: Object.freeze(configuration.tables.map(t => Object.freeze({ id: t.id, number: t.number, zone: t.zone }))) });
}
export function resolveAssignedTables(ids: readonly number[], inventory: readonly ConfirmedTable[], zone: ReservationZone): readonly ConfirmedTable[] | null {
  const result: ConfirmedTable[] = [];
  for (const id of ids) {
    const table = inventory.find(t => t.id === id && t.zone === zone);
    if (!table) return null;
    result.push(Object.freeze({ id: table.id, number: table.number, zone: table.zone }));
  }
  return Object.freeze(result);
}
export function confirmedReservation(dto: ConfirmationDTO, sent: CreateReservationDTO, original: ConfirmationConditions): ConfirmedReservation {
  if (dto.local_date !== sent.date || dto.local_time !== sent.time || dto.time_zone !== original.timeZone || dto.guest_count !== sent.guest_count || dto.configuration_id !== sent.expected_configuration_id || dto.configuration_id !== original.configurationId || dto.duration_minutes !== original.durationMinutes || (sent.preference.kind === "specific" && !dto.table_ids.includes(sent.preference.table_id))) return invalid();
  const start = instantMicroseconds(dto.starts_at), end = instantMicroseconds(dto.ends_at);
  if (end - start !== BigInt(original.durationMinutes) * 60n * SECOND || start + BigInt(utcOffsetSeconds(dto.start_utc_offset_seconds)) * SECOND !== civilMicroseconds(dto.local_date, dto.local_time)) return invalid();
  const localEnd = localEndpoint(end, dto.end_utc_offset_seconds);
  const tables = resolveAssignedTables(dto.table_ids, original.tables, dto.zone);
  if (!tables?.length) return invalid();
  return Object.freeze({ id: dto.id, confirmationCode: dto.confirmation_code, status: dto.status, guestCount: dto.guest_count, startsAt: dto.starts_at, endsAt: dto.ends_at, durationMinutes: dto.duration_minutes, tableIds: Object.freeze([...dto.table_ids]), tables, zone: dto.zone, configurationId: dto.configuration_id, revision: dto.revision, timeZone: dto.time_zone, localDate: dto.local_date, localTime: dto.local_time, endLocalDate: localEnd.date, endLocalTime: localEnd.time, startUtcOffsetSeconds: dto.start_utc_offset_seconds, endUtcOffsetSeconds: dto.end_utc_offset_seconds });
}
export function formatConfirmedCivilDate(date: string, time: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return `${new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", dateStyle: "long" }).format(createUtcCalendarDate(year, month - 1, day))} a las ${time}`;
}
