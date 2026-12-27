/** Mensajes públicos por código; nunca presenta SQL, códigos técnicos o errores de fetch. */
import { ReservationAPIError } from "../services/api.ts";
import type { ReservationFormErrors } from "../types/reservation.type.ts";
export function reservationErrorMessage(error: ReservationAPIError): string {
  if (error.kind === "connection") return "No hemos podido conectar. Comprueba tu conexión e inténtalo de nuevo.";
  if (error.kind === "protocol") return "No hemos podido leer la respuesta del servicio. Inténtalo de nuevo.";
  const messages: Record<string, string> = {
    SLOT_FULL: "Se ha agotado el cupo de llegadas para esa hora. Elige otra hora.",
    INSUFFICIENT_CHAIRS: "No quedan sillas suficientes para todo el grupo en ese horario.",
    REQUESTED_TABLE_UNAVAILABLE: "La mesa elegida ya no está disponible. Revisa las otras mesas.",
    INDOOR_EXCEPTION_NOT_ALLOWED: "Esa agrupación no está disponible. Revisa las otras mesas o la asignación automática.",
    NO_VALID_COMBINATION: "No hay una agrupación disponible para todo el grupo.",
    NO_AVAILABLE_TABLES: "No quedan mesas disponibles para ese horario.",
    CONFIGURATION_CHANGED: "Las condiciones del restaurante han cambiado. Revisa la hora, la duración y las mesas antes de confirmar.",
    IDEMPOTENCY_KEY_REUSED: "No hemos podido identificar este intento con seguridad. Contacta con el restaurante antes de hacer otra reserva.",
    CSRF_FAILED: "La sesión de seguridad necesita actualizarse. Revisa la sesión antes de volver a confirmar.",
    SESSION_REQUIRED: "La sesión ha caducado. Actualízala antes de volver a confirmar.",
    PERMISSION_DENIED: "No podemos continuar con esta sesión. Contacta con el restaurante.",
    RATE_LIMITED: "Has realizado varias solicitudes seguidas. Espera al plazo indicado antes de reintentar.",
    RESTAURANT_NOT_INITIALIZED: "El servicio de reservas todavía no está disponible. Puedes contactar con el restaurante.",
    INFRASTRUCTURE_UNAVAILABLE: "El servicio de reservas no está disponible temporalmente. Inténtalo más tarde.",
    INVALID_DATE: "Revisa la fecha de tu reserva.", INVALID_TIME: "Esa hora ya no está disponible. Revisa las horas.",
    INVALID_GUEST_COUNT: "Revisa el número de comensales.", RESERVATION_INTERVAL_OUT_OF_RANGE: "Ese horario no se puede reservar. Elige otra fecha u hora.",
    STALE_RESPONSE: "La disponibilidad está cambiando. Consulta de nuevo antes de continuar.",
  };
  return messages[error.code] ?? (error.status >= 500 ? "El servicio de reservas no está disponible temporalmente." : "Revisa los datos de la reserva antes de volver a intentarlo.");
}
export function serverFormErrors(error: ReservationAPIError): ReservationFormErrors {
  const result: ReservationFormErrors = { reservation: reservationErrorMessage(error) };
  for (const [source, target] of [["name", "name"], ["phone", "phone"], ["notes", "observations"]] as const) {
    const issues = error.fields[source];
    if (Array.isArray(issues) && issues[0]) result[target] = issues[0].message;
  }
  return result;
}
export function validateContact(draft: { name: string; phone: string; observations: string }): ReservationFormErrors {
  const errors: ReservationFormErrors = {};
  if (draft.name.trim().length < 2 || draft.name.trim().length > 80) errors.name = "Escribe un nombre de entre 2 y 80 caracteres.";
  if (!/^\+[1-9][0-9]{6,14}$/.test(draft.phone.replace(/[\s().-]/g, ""))) errors.phone = "Escribe el teléfono con prefijo internacional, por ejemplo +34 600 000 000.";
  if (draft.observations.length > 500) errors.observations = "Las observaciones no pueden superar 500 caracteres.";
  return errors;
}
