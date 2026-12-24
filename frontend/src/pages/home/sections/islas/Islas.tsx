/**
 * Presenta las hamburguesas inspiradas en las islas dentro de Home.
 * Utiliza picture para seleccionar una fotografía alternativa hasta 768 px.
 * El contenido traducido y el estado de useScrollReveal alimentan el marcado;
 * Islas.module.css aplica las transiciones solo cuando se permite movimiento.
 * El botón de descubrimiento es un control visual sin acción conectada todavía.
 */
import { useTranslation } from "react-i18next";
import { useScrollReveal } from "../../../../hooks/useScrollReveal";

import Button from "../../../../components/Button/Button";

import desktopPhoto from "../../../../assets/islas/hamburguesas-desktop.png";
import mobilePhoto from "../../../../assets/islas/hamburguesas-mobile.png";

import styles from "./Islas.module.css";

/** Devuelve textos e imagen adaptativa con aparición progresiva; el botón aún no tiene acción. */
export default function Islas() {
  const { t } = useTranslation();
  const { sectionRef, isVisible } = useScrollReveal();

  return (
    <section
      ref={sectionRef}
      data-visible={isVisible}
      className={`container ${styles.section}`}
      aria-labelledby="islas-title"
    >
      <div className={styles.heading}>
        <h2 id="islas-title" className={styles.title}>
          {t("islas.title")}
        </h2>

        <p className="subtitle">{t("islas.subtitle")}</p>
      </div>
      <div className={styles.actions}>
        <Button>{t("islas.discover")}</Button>
      </div>
      <picture className={styles.picture}>
        <source media="(max-width: 768px)" srcSet={mobilePhoto} />

        <img
          className={styles.photo}
          src={desktopPhoto}
          alt={t("islas.photoAlt")}
          loading="lazy"
        />
      </picture>
    </section>
  );
}
