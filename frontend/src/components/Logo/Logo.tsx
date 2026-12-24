/**
 * Muestra la imagen de marca como enlace interno a la página de inicio.
 * Se comparte entre Header y Footer y toma su tamaño de Logo.module.css.
 * Admite una notificación opcional de navegación que Header usa para cerrar
 * el menú móvil antes de continuar con la interacción normal de React Router.
 * La imagen se importa como recurso local procesado por Vite.
 */
import { Link } from "react-router-dom";
import logo from "../../assets/Logo-Tasca-Alfonso.png";
import styles from "./Logo.module.css";

/** Notificación opcional de navegación para consumidores como el menú de Header. */
type LogoProps = {
  /** Se invoca al hacer clic en el enlace; no cambia su destino de inicio. */
  onNavigate?: () => void;
};

/**
 * Muestra el logotipo enlazado a / y propaga la notificación de clic al consumidor.
 * @param props.onNavigate - Acción opcional, utilizada por Header para cerrar su panel.
 * @returns Enlace de React Router con imagen local y texto alternativo de marca.
 */
function Logo({ onNavigate }: LogoProps) {
  return (
    <Link to="/" className={styles.logo} onClick={onNavigate}>
      <img
        src={logo}
        alt="Tasca Alfonso"
        className={styles.image}
        width={80}
        height={80}
      />
    </Link>
  );
}

export default Logo;
