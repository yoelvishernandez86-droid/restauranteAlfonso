/**
 * Gestiona la cabecera compartida y la navegación de escritorio y móvil.
 * Combina Logo, Navbar, LanguageSelector y el enlace al formulario de reservas.
 * Mientras el panel móvil está abierto, controla Escape, el recorrido del foco,
 * el bloqueo de desplazamiento y el estado inert del contenido principal.
 * Sus efectos restauran los cambios del DOM al cerrar y sincronizan el panel
 * con el punto de ruptura de escritorio definido en sus estilos.
 */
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
 * del menú móvil. No recibe propiedades; los textos proceden de i18next.
 * @returns Cabecera con enlaces de escritorio y panel móvil controlado localmente.
 */
function Header() {
  const { t } = useTranslation();

  // Una única apertura gobierna el panel, el icono y los efectos sobre el DOM.
  const [isOpen, setIsOpen] = useState(false);

  // El botón permite restaurar el foco; la cabecera delimita los controles del ciclo Tab.
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLElement>(null);

  /** Alterna la apertura desde el botón; React actualiza después el panel y sus efectos. */
  function toggleMenu() {
    setIsOpen(/** Invierte el estado previo para admitir actualizaciones consecutivas. */ (previous) => !previous);
  }

  /**
   * Solicita el cierre desde un enlace y devuelve el foco al botón si estaba abierto.
   * La restauración de overflow e inert ocurre después, en la limpieza de los efectos.
   */
  function closeMenu() {
    setIsOpen(false);
    if (isOpen) {
      menuButtonRef.current?.focus();
    }
  }

  // Solo escucha el teclado con el panel abierto; al cerrar elimina el listener.
  useEffect(() => {
    if (!isOpen) return;

    /**
     * Cierra con Escape o mantiene Tab entre los controles visibles de la cabecera.
     * @param event - Evento de teclado; se cancela cuando hace falta cerrar o envolver
     * el foco. Los elementos ocultos o incluidos en un ancestro inert se descartan.
     */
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
        // Descarta nodos sin caja visible o retirados de la interacción por inert.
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

    // Evita duplicar el listener en reaperturas y en las comprobaciones de StrictMode.
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  // Conserva los valores previos para devolver al documento su estado al cerrar.
  useEffect(() => {
    if (!isOpen) return;

    const main = document.querySelector("main");
    const previousOverflow = document.body.style.overflow;
    const previousInert = main?.inert ?? false;

    document.body.style.overflow = "hidden";

    if (main) {
      main.inert = true;
    }

    // Restaura exactamente overflow e inert, incluso si ya estaban modificados.
    return () => {
      document.body.style.overflow = previousOverflow;

      if (main) {
        main.inert = previousInert;
      }
    };
  }, [isOpen]);

  // El mismo umbral que el CSS impide conservar un panel abierto en escritorio.
  useEffect(() => {
    const mediaQuery = window.matchMedia("(min-width: 1025px)");

    /**
     * Solicita el cierre al entrar en escritorio, sin forzar un cambio de foco.
     * @param event - Cambio de media query; matches indica una anchura mínima de 1025 px.
     */
    function handleResize(event: MediaQueryListEvent) {
      if (event.matches) {
        setIsOpen(false);
      }
    }

    mediaQuery.addEventListener("change", handleResize);

    // La suscripción dura lo mismo que la cabecera y no se acumula al remontar.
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
