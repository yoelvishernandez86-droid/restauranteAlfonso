/**
 * Permite cambiar entre los cuatro idiomas registrados en i18n/index.ts.
 * Lee el idioma resuelto de i18next y actualiza esa misma instancia al seleccionar.
 * Un select nativo transparente cubre la presentación de iconos y código del idioma,
 * conservando la interacción de teclado y la etiqueta accesible traducida.
 * La detección inicial y la persistencia de la elección pertenecen a i18n/index.ts.
 */
import { useTranslation } from "react-i18next";
import { Globe, ChevronDown } from "lucide-react";

import styles from "./LanguageSelector.module.css";

/** Códigos admitidos por i18n/index.ts y nombres que conserva cada idioma. */
const languages = [
  { code: "es", name: "Español" },
  { code: "en", name: "English" },
  { code: "de", name: "Deutsch" },
  { code: "fr", name: "Français" },
];

/**
 * Presenta los idiomas disponibles y solicita a i18next el cambio seleccionado.
 * @returns Selector controlado por resolvedLanguage, con español como respaldo visual.
 * El cambio actualiza los consumidores de i18next y su caché configurada de idioma.
 */
function LanguageSelector() {
  const { t, i18n } = useTranslation();

  const currentLanguage = i18n.resolvedLanguage ?? "es";

  return (
    <div className={styles.selector}>
      <Globe size={20} aria-hidden="true" />

      <span aria-hidden="true">{currentLanguage.toUpperCase()}</span>

      <ChevronDown size={16} aria-hidden="true" />

      <select
        className={styles.select}
        value={currentLanguage}
        aria-label={t("language.select")}
        onChange={/** Solicita el código elegido; la promesa no bloquea la interacción. */ (event) => {
          void i18n.changeLanguage(event.target.value);
        }}
      >
        {languages.map(/** Cada opción conserva su nombre y código de idioma. */ ({ code, name }) => (
          <option key={code} value={code} lang={code}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
}

export default LanguageSelector;
