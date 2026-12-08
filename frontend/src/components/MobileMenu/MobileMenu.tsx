import { useTranslation } from "react-i18next";

import Navbar from "../Navbar/Navbar";
import Button from "../Button/Button";

import styles from "./MobileMenu.module.css";

type MobileMenuProps = {
  isOpen: boolean;
  onClose: () => void;
};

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

        <Button className={styles.reserveButton}>{t("buttons.reserve")}</Button>
      </div>
    </div>
  );
}

export default MobileMenu;
