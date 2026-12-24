/**
 * Compone la estructura compartida del sitio y las tres rutas implementadas.
 * Header y Footer permanecen visibles alrededor de Home, Carta y Reservas.
 * Recibe una configuración de restaurante que entrega tanto al formulario de
 * reservas como al horario del pie, evitando fuentes distintas para esos datos.
 * El BrowserRouter se crea en main.tsx; este módulo declara sus Routes.
 */

import { Route, Routes } from "react-router-dom";

import Header from "./components/Header/Header";
import Footer from "./components/Footer/Footer";
import Home from "./pages/home/home";
import Carta from "./pages/carta/Carta";
import Reservas from "./pages/reservations/Reservas";
import { DEFAULT_RESTAURANT_CONFIGURATION } from "./services/reservationConfig.ts";
import type { RestaurantConfiguration } from "./services/reservationConfig.ts";

/**
 * Muestra la página correspondiente a la URL entre la cabecera y el pie comunes.
 * @param props.configuration - Reglas y recursos compartidos por Reservas y Footer;
 * se usa DEFAULT_RESTAURANT_CONFIGURATION cuando no se proporciona un objeto.
 * @returns Árbol de rutas de la aplicación; requiere un router en un ancestro.
 */
export default function App({
  configuration = DEFAULT_RESTAURANT_CONFIGURATION,
}: {
  configuration?: RestaurantConfiguration;
}) {
  return (
    <>
      <Header />

      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/carta" element={<Carta />} />
        <Route
          path="/reservas"
          element={<Reservas configuration={configuration} />}
        />
      </Routes>

      <Footer configuration={configuration} />
    </>
  );
}
