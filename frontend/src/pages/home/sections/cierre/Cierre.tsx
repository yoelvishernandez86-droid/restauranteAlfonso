/**
 * Cierra la página de inicio con una invitación a realizar una reserva.
 * Obtiene el mensaje y el texto del enlace desde la instancia de i18next.
 * ButtonLink conduce al formulario /reservas sin recargar la aplicación.
 * El estado de useScrollReveal controla mediante data-visible la aparición del
 * mensaje y la acción; Cierre.module.css contiene su adaptación y animación.
 */
import { useTranslation } from "react-i18next";
import ButtonLink from "../../../../components/Button/ButtonLink";
import { useScrollReveal } from "../../../../hooks/useScrollReveal";
import styles from "./Cierre.module.css";

/** Devuelve el mensaje final traducido y el enlace que inicia el flujo de reservas. */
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
