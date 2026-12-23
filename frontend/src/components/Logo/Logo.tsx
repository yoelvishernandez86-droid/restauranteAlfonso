/** Marca enlazada a la página principal. */
import { Link } from "react-router-dom";
import logo from "../../assets/Logo-Tasca-Alfonso.png";
import styles from "./Logo.module.css";

/** Permite ejecutar una acción al seguir el enlace de inicio. */
type LogoProps = {
  onNavigate?: () => void;
};

/** Muestra el logotipo y notifica la navegación opcional al hacer clic. */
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
