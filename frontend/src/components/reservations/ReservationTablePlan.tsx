/**
 * Dibuja el plano SVG y permite señalar una mesa disponible con ratón o teclado.
 * ReservationTableStep recibe del servicio la disponibilidad de cada mesa para
 * el grupo completo; el plano no decide agrupaciones ni reserva recursos.
 * Las coordenadas de las mesas proceden de la configuración; paredes y recortes
 * del SVG representan la distribución actual mediante unidades del viewBox.
 * En pantallas de hasta 640 px se muestra una zona cada vez con pestañas locales.
 * El modo preview reutiliza el dibujo sin selección y recibe los recortes de
 * configuración del servidor; los números largos caben dentro del tablero.
 */

import type {
  ReservationZone,
  TableAvailability,
} from "../../types/reservation.type";
import { useEffect, useState } from "react";
import type { TablePlanGeometry } from "../../types/manager-configuration.type.ts";
import styles from "./ReservationTablePlan.module.css";

/**
 * tables combina inventario y viabilidad de asignación para la solicitud actual.
 * selectedTableId identifica la mesa de referencia, no toda su agrupación.
 * disabled bloquea selección y onSelect comunica el identificador elegido.
 */
type ReservationTablePlanProps = {
  tables: TableAvailability[];
  selectedTableId: number | null;
  disabled?: boolean;
  onSelect: (tableId: number) => void;
  preview?: boolean;
  viewports?: TablePlanGeometry["viewports"];
  invalidTableIds?: number[];
  physicalStates?: Record<number, "free" | "occupied" | "reserved" | "risk">;
  selectedTableIds?: number[];
};

/** Orden de las pestañas; no determina la prioridad del motor, que favorece terraza. */
const ZONES: { id: ReservationZone; label: string }[] = [
  { id: "interior", label: "Interior" },
  { id: "terraza", label: "Terraza" },
];

/**
 * Renderiza mesas controladas y mantiene localmente tamaño de pantalla y zona visible.
 * Una mesa específica debe ser viable como parte de una agrupación; available no
 * significa solamente que esté desocupada. El foco excluye mesas ocultas o bloqueadas.
 * @param props - Inventario disponible, selección, bloqueo opcional y notificación.
 * @returns Plano con leyenda y, en móvil, selector de interior o terraza.
 */
export default function ReservationTablePlan({
  tables,
  selectedTableId,
  disabled = false,
  onSelect,
  preview = false,
  viewports,
  invalidTableIds = [],
  physicalStates,
  selectedTableIds,
}: ReservationTablePlanProps) {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(max-width: 640px)").matches
      : false,
  );
  // La zona inicial sigue la selección al montar; si no existe, abre la terraza.
  const [activeZone, setActiveZone] = useState<ReservationZone>(() => {
    const selected = tables.find((table) => table.id === selectedTableId);
    return selected?.zone ?? "terraza";
  });

  // Mantiene el recorte SVG sincronizado con el mismo umbral de su CSS Module.
  // Retira el listener al desmontar para no acumular suscripciones entre pasos.
  useEffect(() => {
    const query = window.matchMedia("(max-width: 640px)");
    /** Copia el resultado actual de la media query al estado de presentación. */
    const update = () => setIsMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  /** Cambia solo la zona visible en móvil; zone es interior o terraza. */
  const selectZone = (zone: ReservationZone) => setActiveZone(zone);
  const viewport = viewports?.[isMobile ? activeZone : "desktop"];

  return (
    <div className={`${styles.plan} ${preview ? styles.previewPlan : ""}`}>
      {physicalStates ? <div className={styles.legend} aria-label="Ocupación de las mesas">{([['free', 'Libre'], ['occupied', 'Ocupada'], ['reserved', 'Libre con reserva próxima'], ['risk', 'Ocupada con reserva en riesgo']] as const).map(([state, label]) => <span key={state}><i className={styles[`${state}Key`]} aria-hidden />{label}</span>)}</div> : preview ? <p className={styles.legend}>Distribución propuesta · {tables.length} mesas. Revisa ambas zonas.</p> : <div className={styles.legend} aria-label="Estados de las mesas">
        <span>
          <i className={styles.availableKey} aria-hidden="true" />
          Disponible
        </span>
        <span>
          <i className={styles.selectedKey} aria-hidden="true">
            ✓
          </i>
          Seleccionada
        </span>
        <span>
          <i className={styles.unavailableKey} aria-hidden="true">
            ×
          </i>
          No disponible
        </span>
      </div>}

      {isMobile && (
        <nav className={styles.zoneTabs} aria-label="Zona del plano">
          {ZONES.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={activeZone === id}
              onClick={
                /** Cambia la pestaña móvil sin alterar la mesa elegida. */
                () => selectZone(id)}
            >
              {label}
            </button>
          ))}
        </nav>
      )}

      <svg
        className={styles.floorPlan}
        xmlns="http://www.w3.org/2000/svg"
        viewBox={
          viewport ? `${viewport.left} ${viewport.top} ${viewport.right - viewport.left} ${viewport.bottom - viewport.top}` : isMobile
            ? activeZone === "terraza"
              ? "472 80 528 560"
              : "0 0 448 592"
            : "0 0 1000 656"
        }
        role="group"
        aria-label={physicalStates ? "Plano de ocupación real" : preview ? "Previsualización estática del restaurante" : "Plano interactivo del restaurante"}
      >
        <style>{`
          .roomLabel { font: 32px Georgia, serif; fill: #f8f6f1; text-anchor: middle; }
          .label { font-size: 15px; letter-spacing: 3px; fill: #c4c0bb; text-anchor: middle; }
        `}</style>
        <rect width="100%" height="100%" fill="#060606" />
        <path d="M424 408V16H24V576H424V504H488V576H624H712H896V96H488V408H424" fill="#141413" stroke="#83817d" strokeWidth="3" strokeLinejoin="round" />
        <path d="M624 576h88" stroke="#141413" strokeWidth="5" />
        <path d="M624 576v48h192v-48M712 576v48m20-48v48m20-48v48m20-48v48m20-48v48" stroke="#898883" strokeWidth="2" fill="none" />
        <path d="M668 600v-43m-10 10 10-10 10 10" stroke="#ff850c" strokeWidth="3" fill="none" />
        <text x="552" y="616" className="label">ENTRADA</text>
        <path d="M928 0V656M992 0V656" stroke="#545454" />
        <path d="M960 0V216M960 376V656" stroke="#787878" strokeWidth="2" strokeDasharray="16 16" />
        <text transform="translate(966 296) rotate(90)" className="label">CALLE</text>
        <text x="224" y="302" className="roomLabel">Interior</text>
        <text x="680" y="140" className="roomLabel">Terraza</text>
        <path d="M200 320h48M656 152h48" stroke="#ff850c" strokeWidth="2" />
        <path d="M432 456h48m-8-8 8 8-8 8m-32-16-8 8 8 8" stroke="#aaa" strokeWidth="2" fill="none" />

        {tables.map(
        /** Dibuja una mesa en sus coordenadas y aplica visibilidad, foco y disponibilidad. */
        (table) => {
          if (preview && (!Number.isFinite(table.x) || !Number.isFinite(table.y))) return null;
          const selected = !preview && (selectedTableIds?.includes(table.id) ?? table.id === selectedTableId);
          const unavailable = !preview && (disabled || !table.available);
          const invalid = preview && invalidTableIds.includes(table.id);
          const hidden = isMobile && table.zone !== activeZone;
          const physical = physicalStates?.[table.id];
          const state = physical ? { free: "libre", occupied: "ocupada", reserved: "libre con reserva próxima", risk: "ocupada con reserva próxima en riesgo" }[physical] : preview ? invalid ? "posición no válida" : "propuesta" : selected
            ? "seleccionada"
            : unavailable
              ? "no disponible"
              : "disponible";

          return (
            <g
              key={table.id}
              transform={`translate(${table.x} ${table.y})`}
              className={[
                styles.tableGroup,
                selected ? physical ? styles.physicalSelected : styles.selected : "",
                physical ? styles[`physical_${physical}`] : "",
                preview ? styles.staticTable : physical ? unavailable ? styles.physicalDisabled : styles.available : unavailable ? styles.unavailable : styles.available,
                invalid ? styles.invalid : "",
              ].join(" ")}
              style={{ display: hidden ? "none" : undefined }}
              role={preview ? "img" : "button"}
              tabIndex={preview ? undefined : hidden || unavailable ? -1 : 0}
              aria-disabled={preview ? undefined : unavailable}
              aria-pressed={preview ? undefined : selected}
              aria-label={`Mesa ${table.number}, ${table.zone === "terraza" ? "terraza" : "interior"}, ${state}`}
              onClick={
              /** Notifica la mesa solo si el plano y la asignación permiten elegirla. */
              preview ? undefined : () => {
                if (!unavailable) onSelect(table.id);
              }}
              onKeyDown={
              /** Equivale al clic con Enter o espacio e impide el desplazamiento por espacio. */
              preview ? undefined : (event) => {
                if (
                  !unavailable &&
                  (event.key === "Enter" || event.key === " ")
                ) {
                  event.preventDefault();
                  onSelect(table.id);
                }
              }}
            >
              <rect x="-44" y="-48" width="88" height="96" fill="transparent" />
              {table.normalChairCount === 3 && (
                <rect className={styles.chair} x="-46" y="-20" width="9" height="40" rx="4" />
              )}
              <rect className={styles.chair} x="-20" y="-44" width="40" height="9" rx="4" />
              <rect className={styles.chair} x="-20" y="35" width="40" height="9" rx="4" />
              <rect className={styles.tableTop} x="-32" y="-30" width="64" height="60" rx="10" />
              {selected && <path className={styles.selectionMark} d="M-24 20l8 8 16-18" />}
              {unavailable && <path className={styles.unavailableMark} d="M-12-12l24 24m0-24l-24 24" />}
              <text className={styles.tableNumber} y="8" textLength={String(table.number).length > 3 ? 48 : undefined} lengthAdjust="spacingAndGlyphs">{table.number}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
