/**
 * Introduce el ambiente del restaurante con una fotografía y texto traducido.
 * Forma parte de Home y obtiene su contenido editorial de los diccionarios i18n.
 * useScrollReveal observa la sección y entrega el estado reflejado en data-visible.
 * Ambiente.module.css usa esa señal para escalonar la aparición de foto y textos.
 * La fotografía se importa localmente y utiliza carga diferida del navegador.
 */
import { useTranslation } from "react-i18next";
import { useScrollReveal } from "../../../../hooks/useScrollReveal";

import ambientePhoto from "../../../../assets/ambiente-local.png";
import styles from "./Ambiente.module.css";

/** Devuelve foto y textos traducidos y conecta la sección a la observación de visibilidad. */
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
