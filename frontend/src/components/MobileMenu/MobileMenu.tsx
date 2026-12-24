/**
 * Presenta el panel de navegación que Header controla en pantallas compactas.
 * Recibe su apertura desde el padre y comunica el cierre al seguir un enlace.
 * El atributo inert retira los controles de la interacción cuando está cerrado;
 * MobileMenu.module.css resuelve la visibilidad y la transición correspondientes.
 * Header se encarga del foco, Escape y el bloqueo de la página mientras se abre.
 */
import { useTranslation } from "react-i18next";

import Navbar from "../Navbar/Navbar";
import ButtonLink from "../Button/ButtonLink";

import styles from "./MobileMenu.module.css";

/** Estado de apertura del panel y acción que cierra la navegación. */
type MobileMenuProps = {
  /** Apertura controlada por Header; también determina el atributo inert. */
  isOpen: boolean;
  /** Notifica una elección de enlace para que el padre cierre y restaure el foco. */
  onClose: () => void;
};

/**
 * Muestra Navbar y el acceso a reservas con la apertura recibida, sin estado propio.
 * @param props - Estado isOpen y notificación onClose para todos los enlaces del panel.
 * @returns Panel cuyo cierre impide interactuar con sus controles mediante inert.
 */
function MobileMenu({ isOpen, onClose }: MobileMenuProps) {
  const { t } = useTranslation();

  return (
    <div
      id="mobile-menu"
      className={`${styles.menu} ${isOpen ? styles.open : ""}`}
      inert={!isOpen}
    >
      <div className={styles.content}>
        <Navbar onNavigate={onClose} />

        <ButtonLink
          to="/reservas"
          className={styles.reserveButton}
          onClick={onClose}
        >
          {t("buttons.reserve")}
        </ButtonLink>
      </div>
    </div>
  );
}

export default MobileMenu;
