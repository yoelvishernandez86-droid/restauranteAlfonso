import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";

import styles from "./Navbar.module.css";

type NavbarProps = {
  onNavigate?: () => void;
};

const navLinks = [
  { label: "nav.home", path: "/" },
  { label: "nav.menu", path: "/carta" },
  { label: "nav.team", path: "/equipo" },
  { label: "nav.reviews", path: "/opiniones" },
  { label: "nav.contact", path: "/contacto" },
];

function Navbar({ onNavigate }: NavbarProps) {
  const { t } = useTranslation();

  return (
    <nav aria-label={t("nav.label")}>
      <ul className={styles.list}>
        {navLinks.map(({ label, path }) => (
          <li key={path}>
            <NavLink
              to={path}
              onClick={onNavigate}
              className={({ isActive }) =>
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
