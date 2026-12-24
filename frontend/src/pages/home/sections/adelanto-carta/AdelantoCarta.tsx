/**
 * Presenta un adelanto visual de la carta mediante una cita y una fotografía.
 * Utiliza i18next para el texto de la cita, el enlace y la descripción de imagen.
 * El enlace conduce a /carta con los estilos compartidos de Button.module.css.
 * useScrollReveal activa data-visible para coordinar la entrada de sus elementos;
 * el CSS conserva contenido visible cuando se solicita movimiento reducido.
 */
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useScrollReveal } from "../../../../hooks/useScrollReveal";

import parrillada from "../../../../assets/parrillada-pescado.png";
import buttonStyles from "../../../../components/Button/Button.module.css";
import styles from "./AdelantoCarta.module.css";

/** Devuelve la cita y el enlace a /carta; su visibilidad se activa una vez al desplazarse. */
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
