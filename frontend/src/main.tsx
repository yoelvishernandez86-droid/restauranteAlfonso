/**
 * Punto de entrada del cliente web: prepara React y el enrutador del navegador.
 * Carga la internacionalización y los estilos globales antes de montar la app.
 * `StrictMode` ayuda a detectar usos problemáticos durante el desarrollo.
 * El contenedor `#root` se define en `frontend/index.html`.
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
