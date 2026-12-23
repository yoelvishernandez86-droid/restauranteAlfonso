/** Pie del sitio con marca, datos públicos y horario de apertura configurado. */
import Logo from "../Logo/Logo";
import type { RestaurantConfiguration } from "../../services/reservationConfig.ts";
import styles from "./Footer.module.css";

const address =
  "Calle La Hondura Local 106 CC Santiago, Santiago del Teide, Santa Cruz de Tenerife 38683, España";

const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

/**
 * Muestra los datos de contacto y el horario de la configuración del restaurante.
 * @param props.configuration Configuración cuya franja horaria se presenta.
 */
export default function Footer({
  configuration,
}: {
  configuration: RestaurantConfiguration;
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
            <p>
              {configuration.reservation.openingTime}-
              {configuration.reservation.closingTime}
            </p>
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
