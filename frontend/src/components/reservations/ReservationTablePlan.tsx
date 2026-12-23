/** Implementación propia del frontend cubierta por esta documentación. */

import type {
  ReservationZone,
  TableAvailability,
} from "../../types/reservation.type";
import { useEffect, useState } from "react";
import styles from "./ReservationTablePlan.module.css";

/**
 * Describe el tipo o contrato ReservationTablePlanProps utilizado por el frontend.
 */
type ReservationTablePlanProps = {
  tables: TableAvailability[];
  selectedTableId: number | null;
  disabled?: boolean;
  onSelect: (tableId: number) => void;
};

const ZONES: { id: ReservationZone; label: string }[] = [
  { id: "interior", label: "Interior" },
  { id: "terraza", label: "Terraza" },
];

/**
 * Ejecuta la lógica de ReservationTablePlan en el flujo del frontend.
 */
export default function ReservationTablePlan({
  tables,
  selectedTableId,
  disabled = false,
  onSelect,
}: ReservationTablePlanProps) {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(max-width: 640px)").matches
      : false,
  );
  const [activeZone, setActiveZone] = useState<ReservationZone>(() => {
    const selected = tables.find((table) => table.id === selectedTableId);
    return selected?.zone ?? "terraza";
  });

  useEffect(() => {
    const query = window.matchMedia("(max-width: 640px)");
    const update = () => setIsMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const selectZone = (zone: ReservationZone) => setActiveZone(zone);

  return (
    <div className={styles.plan}>
      <div className={styles.legend} aria-label="Estados de las mesas">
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
      </div>

      {isMobile && (
        <nav className={styles.zoneTabs} aria-label="Zona del plano">
          {ZONES.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={activeZone === id}
              onClick={() => selectZone(id)}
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
          isMobile
            ? activeZone === "terraza"
              ? "472 80 528 560"
              : "0 0 448 592"
            : "0 0 1000 656"
        }
        role="group"
        aria-label="Plano interactivo del restaurante"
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

        {tables.map((table) => {
          const selected = table.id === selectedTableId;
          const unavailable = disabled || !table.available;
          const hidden = isMobile && table.zone !== activeZone;
          const state = selected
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
                selected ? styles.selected : "",
                unavailable ? styles.unavailable : styles.available,
              ].join(" ")}
              style={{ display: hidden ? "none" : undefined }}
              role="button"
              tabIndex={hidden || unavailable ? -1 : 0}
              aria-disabled={unavailable}
              aria-pressed={selected}
              aria-label={`Mesa ${table.number}, ${table.zone === "terraza" ? "terraza" : "interior"}, ${state}`}
              onClick={() => {
                if (!unavailable) onSelect(table.id);
              }}
              onKeyDown={(event) => {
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
              <text className={styles.tableNumber} y="8">{table.number}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
