/** Sección dedicada a las hamburguesas inspiradas en las islas canarias. */
import { useTranslation } from "react-i18next";
import { useScrollReveal } from "../../../../hooks/useScrollReveal";

import Button from "../../../../components/Button/Button";

import desktopPhoto from "../../../../assets/islas/hamburguesas-desktop.png";
import mobilePhoto from "../../../../assets/islas/hamburguesas-mobile.png";

import styles from "./Islas.module.css";

/** Presenta texto, imagen adaptativa y la acción para descubrir la propuesta. */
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
