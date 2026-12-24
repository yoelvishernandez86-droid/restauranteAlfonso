/**
 * Punto de entrada del cliente web: prepara React y el enrutador del navegador.
 * Carga la internacionalización y los estilos globales antes de montar la app.
 * StrictMode activa comprobaciones adicionales de React durante el desarrollo.
 * BrowserRouter permite que los enlaces de navegación cambien la vista de App.
 * El contenedor #root se define en frontend/index.html y debe existir al montar.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import "./i18n";
import "./styles/global.css";

import App from "./App.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
