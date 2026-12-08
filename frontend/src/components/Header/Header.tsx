import { useTranslation } from "react-i18next";

import Logo from "../Logo/Logo";
import Navbar from "../Navbar/Navbar";
import Button from "../Button/Button";
import LanguageSelector from "../LanguageSelector/LanguageSelector";

import styles from "./Header.module.css";

function Header() {
  const { t } = useTranslation();

  return (
    <header className={styles.header}>
      <div className={`container ${styles.content}`}>
        <Logo />

        <Navbar />

        <div className={styles.actions}>
          <LanguageSelector />

          <Button>{t("buttons.reserve")}</Button>
        </div>
      </div>
    </header>
  );
}

export default Header;
