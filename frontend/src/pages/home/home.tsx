import Hero from "./sections/hero/Hero";
import Ambiente from "./sections/ambiente/Ambiente";
import Adelantocarta from "./sections/adelanto-carta/AdelantoCarta";

export default function Home() {
  return (
    <main>
      <Hero />
      <Ambiente />
      <Adelantocarta />
    </main>
  );
}
