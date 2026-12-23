/** Implementación propia del frontend cubierta por esta documentación. */

import { Route, Routes } from "react-router-dom";

import Header from "./components/Header/Header";
import Footer from "./components/Footer/Footer";
import Home from "./pages/home/home";
import Carta from "./pages/carta/Carta";
import Reservas from "./pages/reservations/Reservas";
import { DEFAULT_RESTAURANT_CONFIGURATION } from "./services/reservationConfig.ts";
import type { RestaurantConfiguration } from "./services/reservationConfig.ts";

/**
 * Ejecuta la lógica de App en el flujo del frontend.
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
