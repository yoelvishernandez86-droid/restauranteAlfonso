import { useTranslation } from "react-i18next";
import Button from "../../../../components/Button/Button";
import { useScrollReveal } from "../../../../hooks/useScrollReveal";
import styles from "./Cierre.module.css";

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
        <Button>{t("buttons.reserve")}</Button>
      </div>
    </section>
  );
}
