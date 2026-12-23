/** Sección promocional que enlaza a la carta completa. */
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useScrollReveal } from "../../../../hooks/useScrollReveal";

import parrillada from "../../../../assets/parrillada-pescado.png";
import buttonStyles from "../../../../components/Button/Button.module.css";
import styles from "./AdelantoCarta.module.css";

/** Presenta una cita, un enlace a la carta y una fotografía gastronómica. */
export default function AdelantoCarta() {
  const { t } = useTranslation();
  const { sectionRef, isVisible } = useScrollReveal();

  return (
    <section
      ref={sectionRef}
      data-visible={isVisible}
      className={`container ${styles.section}`}
      aria-label={t("nav.menu")}
    >
      <div className={styles.content}>
        <figure className={styles.figure}>
          <blockquote className={styles.quote}>
            <p>{t("adelantoCarta.quote")}</p>
          </blockquote>

          <figcaption className={styles.author}>
            — George Bernard Shaw
          </figcaption>
        </figure>

        <Link
          to="/carta"
          className={`${buttonStyles.button} ${buttonStyles.secondary} ${styles.link}`}
        >
          {t("buttons.viewMenu")}
        </Link>
      </div>

      <img
        className={styles.photo}
        src={parrillada}
        alt={t("adelantoCarta.photoAlt")}
        loading="lazy"
      />
    </section>
  );
}
