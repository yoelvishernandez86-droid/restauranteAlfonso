/**
 * Separa el panel privado /personal de la estructura compartida del sitio.
 * Header y Footer rodean Home, Carta y Reservas; el personal usa su cabecera propia.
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
import StaffPanel, { StaffOperationGuard } from "./pages/staff/StaffPanel.tsx";
import Account from "./pages/account/Account.tsx";
import IdentityOperationGuard from "./pages/account/IdentityOperationGuard.tsx";
import ReviewForm from "./pages/reviews/ReviewForm.tsx";

/**
 * Muestra la página correspondiente a la URL entre la cabecera y el pie comunes.
 * @returns Árbol de rutas de la aplicación; requiere un router en un ancestro.
 */
function PublicSite() {
  const { state, flow, wait } = useReservations();
  return (
    <>
      <Header />

      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/carta" element={<Carta />} />
        <Route path="/mi-cuenta/*" element={<Account />} />
        <Route
          path="/reservas"
          element={<Reservas />}
        />
      </Routes>

      <Footer configuration={state.configurationStatus === "ready" ? state.configuration : null} loading={state.configurationStatus === "idle" || state.configurationStatus === "loading"} retryDisabled={wait > 0 || flow.hasPending()} onRetry={() => { void flow.loadConfiguration(true); }} />
    </>
  );
}

export default function App() {
  return <IdentityOperationGuard><StaffOperationGuard><Routes><Route path="/personal" element={<StaffPanel />} /><Route path="/encargado" element={<StaffPanel manager />} /><Route path="/comentarios" element={<ReviewForm />} /><Route path="*" element={<PublicSite />} /></Routes></StaffOperationGuard></IdentityOperationGuard>;
}
