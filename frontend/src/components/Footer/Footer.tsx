/**
 * Presenta la marca, el horario, el teléfono y la dirección del restaurante.
 * App le entrega la misma configuración utilizada por el flujo de reservas;
 * las horas mostradas corresponden a apertura y cierre, no a la última reserva.
 * El enlace al mapa se construye a partir de la dirección incluida en este módulo.
 * Los datos de contacto y los rótulos son estáticos y no pasan por i18next.
 */
import Logo from "../Logo/Logo";
import type { PublicConfiguration } from "../../types/reservation-api.type.ts";
import styles from "./Footer.module.css";

/** Dirección pública usada como consulta del mapa; no procede de configuration. */
const address =
  "Calle La Hondura Local 106 CC Santiago, Santiago del Teide, Santa Cruz de Tenerife 38683, España";

/** URL de búsqueda cuyo texto se codifica para conservar espacios y acentos. */
const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

/**
 * Muestra los datos de contacto y el horario de la configuración del restaurante.
 * @param props.configuration - Configuración cuya apertura y cierre se presentan.
 * @returns Pie con enlaces de teléfono/mapa y el año actual del reloj del navegador.
 */
export default function Footer({
  configuration, loading, retryDisabled, onRetry,
}: {
  configuration: PublicConfiguration | null;
  loading: boolean;
  retryDisabled: boolean;
  onRetry: () => void;
}) {
  return (
    <footer className={styles.footer}>
      <div className={`container ${styles.content}`}>
        <div className={styles.brand}>
          <Logo />
          <span>Restaurante Alfonso</span>
        </div>

        <div className={styles.details}>
          <div>
            <h2>Horario</h2>
            <p>{configuration ? `${configuration.openingTime}-${configuration.closingTime}` : loading ? "Consultando horario…" : "Horario no disponible"}</p>
            {!configuration && !loading && <button type="button" disabled={retryDisabled} onClick={onRetry}>Reintentar horario</button>}
          </div>

          <div>
            <h2>Teléfono</h2>
            <a href="tel:+34922860249">+34 922 860 249</a>
          </div>

          <div>
            <h2>Dirección</h2>
            <a href={mapUrl} target="_blank" rel="noopener noreferrer">
              Calle La Hondura, Local 106, CC Santiago
              <br />
              38683 Santiago del Teide, Santa Cruz de Tenerife
            </a>
          </div>
        </div>
      </div>
      <div className={`container ${styles.bottom}`}>
        <small>
          © {new Date().getFullYear()} Restaurante Alfonso. Todos los derechos
          reservados.
        </small>
      </div>
    </footer>
  );
}
