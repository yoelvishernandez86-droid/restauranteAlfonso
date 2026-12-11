import { useTranslation } from "react-i18next";
import ambientePhoto from "../../../../assets/ambiente-local.png";
import styles from "./Ambiente.module.css";
import { useEffect, useRef, useState } from "react";

export default function Ambiente() {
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
        if (entry.isIntersecting) {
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
