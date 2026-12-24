/**
 * Ensambla la página principal que App presenta en la ruta de inicio.
 * Ordena Hero, Ambiente, AdelantoCarta, Islas, Bebidas y Cierre dentro de main.
 * Cada sección mantiene su composición, traducciones y estilos específicos.
 * Las apariciones al desplazarse se delegan a useScrollReveal en sus consumidoras.
 * La sección Welcome permanece como marcador y no forma parte de este árbol.
 */
import Hero from "./sections/hero/Hero";
import Ambiente from "./sections/ambiente/Ambiente";
import AdelantoCarta from "./sections/adelanto-carta/AdelantoCarta";
import Islas from "./sections/islas/Islas";
import Bebidas from "./sections/bebidas/Bebidas";
import Cierre from "./sections/cierre/Cierre";
/** Devuelve las seis secciones de inicio en su orden editorial; no recibe datos externos. */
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
