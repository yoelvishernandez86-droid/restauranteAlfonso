/** Llamada final a la acción para iniciar una reserva. */
import { useTranslation } from "react-i18next";
import ButtonLink from "../../../../components/Button/ButtonLink";
import { useScrollReveal } from "../../../../hooks/useScrollReveal";
import styles from "./Cierre.module.css";

/** Muestra el mensaje de cierre y el acceso al flujo de reservas. */
export default function Cierre() {
  const { t } = useTranslation();
  const { sectionRef, isVisible } = useScrollReveal();

  return (
    <section
      ref={sectionRef}
      data-visible={isVisible}
      className={`container ${styles.section}`}
      aria-labelledby="cierre-title"
    >
      <h2 id="cierre-title" className={styles.title}>
        {t("cierre.title")}
      </h2>

      <div className={styles.action}>
        <ButtonLink to="/reservas">{t("buttons.reserve")}</ButtonLink>
      </div>
    </section>
  );
}
