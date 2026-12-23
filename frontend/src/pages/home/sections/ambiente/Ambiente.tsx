/** Sección editorial que presenta el ambiente del restaurante. */
import { useTranslation } from "react-i18next";
import { useScrollReveal } from "../../../../hooks/useScrollReveal";

import ambientePhoto from "../../../../assets/ambiente-local.png";
import styles from "./Ambiente.module.css";

/** Revela la imagen y el texto al entrar en el área visible de la página. */
export default function Ambiente() {
  const { t } = useTranslation();
  const { sectionRef, isVisible } = useScrollReveal();

  return (
    <section
      ref={sectionRef}
      className={`container ${styles.ambiente}`}
      data-visible={isVisible}
      aria-labelledby="ambiente-title"
    >
      <img
        className={styles.photo}
        src={ambientePhoto}
        alt={t("ambiente.photoAlt")}
        loading="lazy"
      />

      <div className={styles.text}>
        <h2 id="ambiente-title">{t("ambiente.title")}</h2>
        <p className="subtitle">{t("ambiente.subtitle")}</p>
      </div>
    </section>
  );
}
