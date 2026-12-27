/**
 * Compone la estructura compartida del sitio y las tres rutas implementadas.
 * Header y Footer permanecen visibles alrededor de Home, Carta y Reservas.
 * Comparte la configuración pública de PostgreSQL y el estado del flujo de reservas.
 * El BrowserRouter se crea en main.tsx; este módulo declara sus Routes.
 */

import { Route, Routes } from "react-router-dom";

import Header from "./components/Header/Header";
import Footer from "./components/Footer/Footer";
import Home from "./pages/home/home";
import Carta from "./pages/carta/Carta";
import Reservas from "./pages/reservations/Reservas";
import { useReservations } from "./hooks/useReservations.ts";

/**
 * Muestra la página correspondiente a la URL entre la cabecera y el pie comunes.
 * @returns Árbol de rutas de la aplicación; requiere un router en un ancestro.
 */
export default function App() {
  const { state, flow, wait } = useReservations();
  return (
    <>
      <Header />

      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/carta" element={<Carta />} />
        <Route
          path="/reservas"
          element={<Reservas />}
        />
      </Routes>

      <Footer configuration={state.configurationStatus === "ready" ? state.configuration : null} loading={state.configurationStatus === "idle" || state.configurationStatus === "loading"} retryDisabled={wait > 0 || flow.hasPending()} onRetry={() => { void flow.loadConfiguration(true); }} />
    </>
  );
}
