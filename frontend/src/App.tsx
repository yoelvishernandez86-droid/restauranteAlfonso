import { useTranslation } from "react-i18next";

import Header from "./components/Header/Header";
import Button from "./components/Button/Button";

function App() {
  const { t } = useTranslation();

  return (
    <>
      <Header />

      <main className="container">
        <section className="section">
          <h1>Restaurante Alfonso</h1>

          <p className="subtitle">{t("hero.subtitle")}</p>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "var(--space-2)",
              marginTop: "var(--space-4)",
            }}
          >
            <Button>{t("buttons.reserve")}</Button>

            <Button variant="secondary">{t("buttons.viewMenu")}</Button>
          </div>
        </section>
      </main>
    </>
  );
}

export default App;
