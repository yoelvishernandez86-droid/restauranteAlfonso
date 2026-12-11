import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import parrillada from "../../../../assets/parrillada-pescado.png";
import buttonStyles from "../../../../components/Button/Button.module.css";
import styles from "./AdelantoCarta.module.css";

export default function AdelantoCarta() {
  const { t } = useTranslation();
  const sectionRef = useRef<HTMLElement>(null);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;

    if (!("IntersectionObserver" in window)) {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.intersectionRatio >= 0.15) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.15 },
    );

    observer.observe(section);
    return () => observer.disconnect();
  }, []);
  return (
    <section
      ref={sectionRef}
      data-visible={isVisible}
      className={`container ${styles.section}`}
      aria-labelledby="adelanto-carta-title"
    >
      <h2 id="adelanto-carta-title" className={styles.title}>
        {t("adelantoCarta.title")}
      </h2>

      <img
        className={styles.photo}
        src={parrillada}
        alt={t("adelantoCarta.photoAlt")}
        loading="lazy"
      />

      <div className={styles.details}>
        <p className="subtitle">{t("adelantoCarta.dish")}</p>

        <Link
          to="/carta"
          className={`${buttonStyles.button} ${buttonStyles.secondary}`}
        >
          {t("buttons.viewMenu")}
        </Link>
      </div>
    </section>
  );
}
