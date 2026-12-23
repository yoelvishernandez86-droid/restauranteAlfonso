/** Implementación propia del frontend cubierta por esta documentación. */

import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import LanguageDetector from "i18next-browser-languagedetector";

import es from "../locales/es.json";
import en from "../locales/en.json";
import de from "../locales/de.json";
import fr from "../locales/fr.json";

const resources = {
  es: { translation: es },
  en: { translation: en },
  de: { translation: de },
  fr: { translation: fr },
};

i18n.on("languageChanged", (language) => {
  document.documentElement.lang = language;
});

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,

    fallbackLng: "es",

    supportedLngs: ["es", "en", "de", "fr"],

    load: "languageOnly",

    detection: {
      order: ["localStorage", "navigator"],
      caches: ["localStorage"],
      lookupLocalStorage: "alfonso-language",
    },

    interpolation: {
      escapeValue: false,
    },
  });

export default i18n;
