import { NavLink } from "react-router-dom";
import styles from "./Navbar.module.css";

const navLinks = [
  { label: "Inicio", path: "/" },
  { label: "La carta", path: "/carta" },
  { label: "Nuestro equipo", path: "/equipo" },
  { label: "Opiniones", path: "/opiniones" },
  { label: "Contacto", path: "/contacto" },
];

function Navbar() {
  return (
    <nav aria-label="Navegación principal">
      <ul className={styles.list}>
        {navLinks.map(({ label, path }) => (
          <li key={path}>
            <NavLink
              to={path}
              className={({ isActive }) =>
                isActive ? `${styles.link} ${styles.active}` : styles.link
              }
            >
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export default Navbar;
