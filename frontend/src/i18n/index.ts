/**
 * Inicializa la instancia compartida de i18next antes del montaje de React.
 * Registra los diccionarios JSON de español, inglés, alemán y francés y conecta
 * react-i18next para que los componentes obtengan textos con useTranslation.
 * Detecta primero la elección guardada y después el idioma del navegador;
 * la clave alfonso-language conserva las selecciones en localStorage.
 * Los cambios también actualizan el idioma declarado en el elemento html.
 */

import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import LanguageDetector from "i18next-browser-languagedetector";

import es from "../locales/es.json";
import en from "../locales/en.json";
import de from "../locales/de.json";
import fr from "../locales/fr.json";

/** Un namespace translation por idioma; los JSON mantienen las mismas secciones editoriales. */
const resources = {
  es: { translation: es },
  en: { translation: en },
  de: { translation: de },
  fr: { translation: fr },
};

// Sincroniza el idioma de la página para lectores de pantalla y herramientas del navegador.
i18n.on("languageChanged", /** Recibe el código que i18next acaba de activar. */ (language) => {
  document.documentElement.lang = language;
});

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,

    fallbackLng: "es",

    supportedLngs: ["es", "en", "de", "fr"],

    // Las variantes regionales se resuelven con sus diccionarios de idioma base.
    load: "languageOnly",

    detection: {
      order: ["localStorage", "navigator"],
      caches: ["localStorage"],
      // Separa la elección de esta aplicación de la clave genérica del detector.
      lookupLocalStorage: "alfonso-language",
    },

    interpolation: {
      // React escapa el contenido de texto interpolado al renderizarlo.
      escapeValue: false,
    },
  });

export default i18n;
