import Hero from "./sections/hero/Hero";
import Ambiente from "./sections/ambiente/Ambiente";
import AdelantoCarta from "./sections/adelanto-carta/AdelantoCarta";
import Islas from "./sections/islas/Islas";

export default function Home() {
  return (
    <main>
      <Hero />
      <Ambiente />
      <AdelantoCarta />
      <Islas />
    </main>
  );
}
