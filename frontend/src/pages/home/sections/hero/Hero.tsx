/** Sección principal con identidad del restaurante y accesos destacados. */
import { useTranslation } from "react-i18next";
import Button from "../../../../components/Button/Button";
import ButtonLink from "../../../../components/Button/ButtonLink";
import alfonsoPhoto from "../../../../assets/alfonsophoto.png";
import styles from "./Hero.module.css";

/** Presenta el mensaje inicial, las acciones destacadas y la imagen del restaurante. */
export default function Hero() {
  const { t } = useTranslation();

  return (
    <section
      className={`container ${styles.hero}`}
      aria-labelledby="hero-title"
    >
      <div className={styles.heroText}>
        <h1 id="hero-title">Restaurante Alfonso</h1>
        <p className="subtitle">{t("hero.subtitle")}</p>

        <div className={styles.actions}>
          <ButtonLink to="/reservas">{t("buttons.reserve")}</ButtonLink>
          <Button variant="secondary">{t("buttons.viewMenu")}</Button>
        </div>
      </div>

      <img
        className={styles.photo}
        src={alfonsoPhoto}
        alt="Alfonso"
        fetchPriority="high"
      />
    </section>
  );
}
