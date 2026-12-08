import { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import Logo from "../Logo/Logo";
import Navbar from "../Navbar/Navbar";
import Button from "../Button/Button";
import LanguageSelector from "../LanguageSelector/LanguageSelector";
import MobileMenu from "../MobileMenu/MobileMenu";

import styles from "./Header.module.css";

function Header() {
  const { t } = useTranslation();

  const [isOpen, setIsOpen] = useState(false);

  const menuButtonRef = useRef<HTMLButtonElement>(null);

  function toggleMenu() {
    setIsOpen((previous) => !previous);
  }

  function closeMenu() {
    setIsOpen(false);
  }

  useEffect(() => {
    if (!isOpen) return;

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
        menuButtonRef.current?.focus();
      }
    }

    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("keydown", handleEscape);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const main = document.querySelector("main");
    const previousOverflow = document.body.style.overflow;
    const previousInert = main?.inert ?? false;

    document.body.style.overflow = "hidden";

    if (main) {
      main.inert = true;
    }

    return () => {
      document.body.style.overflow = previousOverflow;

      if (main) {
        main.inert = previousInert;
      }
    };
  }, [isOpen]);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(min-width: 1025px)");

    function handleResize(event: MediaQueryListEvent) {
      if (event.matches) {
        setIsOpen(false);
      }
    }

    mediaQuery.addEventListener("change", handleResize);

    return () => {
      mediaQuery.removeEventListener("change", handleResize);
    };
  }, []);

  return (
    <header className={styles.header}>
      <div className={`container ${styles.content}`}>
        <Logo />

        <div className={styles.desktopNav}>
          <Navbar />
        </div>

        <div className={styles.actions}>
          <LanguageSelector />

          <div className={styles.desktopButton}>
            <Button>{t("buttons.reserve")}</Button>
          </div>

          <button
            ref={menuButtonRef}
            type="button"
            className={`${styles.menuButton} ${isOpen ? styles.active : ""}`}
            onClick={toggleMenu}
            aria-expanded={isOpen}
            aria-controls="mobile-menu"
            aria-label={isOpen ? t("nav.closeMenu") : t("nav.openMenu")}
          >
            <span aria-hidden="true"></span>
            <span aria-hidden="true"></span>
            <span aria-hidden="true"></span>
          </button>
        </div>
      </div>

      <MobileMenu isOpen={isOpen} onClose={closeMenu} />
    </header>
  );
}

export default Header;
