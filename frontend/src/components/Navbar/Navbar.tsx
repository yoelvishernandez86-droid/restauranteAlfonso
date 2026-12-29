/**
 * Define los enlaces comunes a la navegación de escritorio y del panel móvil.
 * Las etiquetas proceden de i18next y NavLink identifica la ruta activa.
 * La acción opcional onNavigate permite que Header cierre el menú tras un clic.
 * La lista incluye opiniones y contacto como destinos previstos, aunque App
 * actualmente solo registra las rutas de inicio, carta y reservas.
 */
import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";

import styles from "./Navbar.module.css";

/** Acción opcional que se ejecuta al elegir un destino. */
type NavbarProps = {
  /** Notificación de clic que Header utiliza al mostrar estos enlaces en el panel. */
  onNavigate?: () => void;
};

/** Destinos visibles y claves de traducción; las vistas de opiniones/contacto están pendientes. */
const navLinks = [
  { label: "nav.home", path: "/" },
  { label: "nav.menu", path: "/carta" },
  { label: "nav.reviews", path: "/opiniones" },
  { label: "nav.contact", path: "/contacto" },
  { label: "nav.account", path: "/mi-cuenta" },
];

/**
 * Presenta los destinos traducidos y deja a NavLink calcular cuál está activo.
 * @param props.onNavigate - Acción opcional invocada al elegir cualquiera de los enlaces.
 * @returns Navegación semántica compartida por los diseños de escritorio y móvil.
 */
function Navbar({ onNavigate }: NavbarProps) {
  const { t } = useTranslation();

  return (
    <nav aria-label={t("nav.label")}>
      <ul className={styles.list}>
        {navLinks.map(/** Relaciona un destino estable con su rótulo traducido. */ ({ label, path }) => (
          <li key={path}>
            <NavLink
              to={path}
              onClick={onNavigate}
              className={/** Añade el realce según la coincidencia calculada por NavLink. */ ({ isActive }) =>
                isActive ? `${styles.link} ${styles.active}` : styles.link
              }
            >
              {t(label)}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export default Navbar;
