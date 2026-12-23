/** Selector de idioma sincronizado con la instancia de i18next. */
import { useTranslation } from "react-i18next";
import { Globe, ChevronDown } from "lucide-react";

import styles from "./LanguageSelector.module.css";

const languages = [
  { code: "es", name: "Español" },
  { code: "en", name: "English" },
  { code: "de", name: "Deutsch" },
  { code: "fr", name: "Français" },
];

/**
 * Presenta los idiomas disponibles y solicita a i18next el cambio seleccionado.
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
        onChange={(event) => {
          void i18n.changeLanguage(event.target.value);
        }}
      >
        {languages.map(({ code, name }) => (
          <option key={code} value={code} lang={code}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
}

export default LanguageSelector;
