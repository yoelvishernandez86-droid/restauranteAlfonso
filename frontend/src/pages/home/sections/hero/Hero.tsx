/**
 * Presenta la portada de Home con la marca y la fotografía de Alfonso.
 * El subtítulo y los rótulos de las acciones se obtienen mediante i18next.
 * La fotografía prioritaria se importa localmente y Hero.module.css adapta su
 * composición a escritorio, tabletas y móviles.
 * El enlace de reserva funciona mediante ButtonLink; el botón de carta aún carece
 * de destino o manejador y solo aporta su presentación visual.
 */
import { useTranslation } from "react-i18next";
import Button from "../../../../components/Button/Button";
import ButtonLink from "../../../../components/Button/ButtonLink";
import alfonsoPhoto from "../../../../assets/alfonsophoto.png";
import styles from "./Hero.module.css";

/** Devuelve la portada traducida y el acceso a reservas; no recibe props ni conserva estado. */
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
