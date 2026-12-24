/**
 * Compone la sección de bebidas de Home con tres imágenes de una copa.
 * El CSS las superpone y anima su entrada cuando useScrollReveal activa data-visible.
 * El contenedor ofrece una única descripción accesible para las tres imágenes
 * decorativas, y los textos proceden de i18next.
 * El botón de descubrimiento todavía no tiene manejador ni destino asociado.
 */
import { useTranslation } from "react-i18next";
import { useScrollReveal } from "../../../../hooks/useScrollReveal";

import Button from "../../../../components/Button/Button";

import copa01 from "../../../../assets/bebidas/copa-01.png";
import copa02 from "../../../../assets/bebidas/copa-02.png";
import copa03 from "../../../../assets/bebidas/copa-03.png";

import styles from "./Bebidas.module.css";

/** Devuelve la escena animada y sus textos; el control de descubrimiento aún no ejecuta una acción. */
export default function Bebidas() {
  const { t } = useTranslation();
  const { sectionRef, isVisible } = useScrollReveal();

  return (
    <section
      ref={sectionRef}
      data-visible={isVisible}
      className={`container ${styles.section}`}
      aria-labelledby="bebidas-title"
    >
      <div
        className={styles.animation}
        role="img"
        aria-label={t("bebidas.photoAlt")}
      >
        <img className={styles.frame} src={copa01} alt="" loading="lazy" />

        <img className={styles.frame} src={copa02} alt="" loading="lazy" />

        <img className={styles.frame} src={copa03} alt="" loading="lazy" />
      </div>

      <div className={styles.content}>
        <h2 id="bebidas-title" className={styles.title}>
          {t("bebidas.title")}
        </h2>

        <p className="subtitle">{t("bebidas.subtitle")}</p>

        <div className={styles.actions}>
          <Button>{t("bebidas.discover")}</Button>
        </div>
      </div>
    </section>
  );
}
