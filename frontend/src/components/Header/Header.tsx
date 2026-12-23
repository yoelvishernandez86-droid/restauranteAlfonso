/** Cabecera del sitio con navegación adaptable, selector de idioma y menú móvil. */
import { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import Logo from "../Logo/Logo";
import Navbar from "../Navbar/Navbar";
import ButtonLink from "../Button/ButtonLink";
import LanguageSelector from "../LanguageSelector/LanguageSelector";
import MobileMenu from "../MobileMenu/MobileMenu";

import styles from "./Header.module.css";

/**
 * Renderiza la navegación global y gestiona apertura, foco y comportamiento modal
 * del menú móvil.
 */
function Header() {
  const { t } = useTranslation();

  const [isOpen, setIsOpen] = useState(false);

  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLElement>(null);

  /** Alterna el estado visible del menú móvil. */
  function toggleMenu() {
    setIsOpen((previous) => !previous);
  }

  /** Cierra el menú y devuelve el foco al control que lo abrió cuando procede. */
  function closeMenu() {
    setIsOpen(false);
    if (isOpen) {
      menuButtonRef.current?.focus();
    }
  }

  useEffect(() => {
    if (!isOpen) return;

    /** Gestiona Escape y el recorrido cíclico del foco mientras el menú está abierto. */
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setIsOpen(false);
        menuButtonRef.current?.focus();
        return;
      }

      if (event.key !== "Tab") return;

      const focusableElements = Array.from(
        headerRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter(
        (element) => element.getClientRects().length > 0 && !element.closest("[inert]"),
      );

      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];

      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement?.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement?.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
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

    /** Cierra el menú cuando el viewport cambia al diseño de escritorio. */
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
    <header ref={headerRef} className={styles.header}>
      <div className={`container ${styles.content}`}>
        <Logo onNavigate={closeMenu} />

        <div className={styles.desktopNav}>
          <Navbar />
        </div>

        <div className={styles.actions}>
          <LanguageSelector />

          <div className={styles.desktopButton}>
            <ButtonLink to="/reservas">{t("buttons.reserve")}</ButtonLink>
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
