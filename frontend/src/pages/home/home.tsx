/** Composición de secciones que forman la página principal del restaurante. */
import Hero from "./sections/hero/Hero";
import Ambiente from "./sections/ambiente/Ambiente";
import AdelantoCarta from "./sections/adelanto-carta/AdelantoCarta";
import Islas from "./sections/islas/Islas";
import Bebidas from "./sections/bebidas/Bebidas";
import Cierre from "./sections/cierre/Cierre";
/** Ensambla las secciones de bienvenida, ambiente, carta y llamadas a la acción. */
export default function Home() {
  return (
    <main>
      <Hero />
      <Ambiente />
      <AdelantoCarta />
      <Islas />
      <Bebidas />
      <Cierre />
    </main>
  );
}
