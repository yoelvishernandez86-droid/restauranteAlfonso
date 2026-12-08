import Header from "./components/Header/Header";
import Button from "./components/Button/Button";

function App() {
  return (
    <>
      <Header />

      <main className="container">
        <section className="section">
          <h1>Restaurante Alfonso</h1>

          <p className="subtitle">Donde cada detalle lleva nuestra firma.</p>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "var(--space-2)",
              marginTop: "var(--space-4)",
            }}
          >
            <Button>Reservar mesa</Button>

            <Button variant="secondary">Ver la carta</Button>
          </div>
        </section>
      </main>
    </>
  );
}

export default App;
