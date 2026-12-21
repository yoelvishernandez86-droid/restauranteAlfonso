import fotoEntrantes from "../../assets/entrantes.webp";
import fotoPan from "../../assets/pan.webp";
import fotoSopas from "../../assets/sopas-fondo-negro.webp";
import fotoEnsaladas from "../../assets/ensaladas.webp";
import fotoPapas from "../../assets/papas.png";
import fotoCarnes from "../../assets/carnes.webp";
import fotoSalsas from "../../assets/salsas.webp";
import fotoPescados from "../../assets/pescados.webp";
import fotoArroces from "../../assets/arroces.webp";
import fotoHamburguesas from "../../assets/islas/hamburguesas-desktop.png";
import fotoVegano from "../../assets/vegano.webp";
import fotoPostres from "../../assets/postres.webp";
import fotoBebidas from "../../assets/bebidas.webp";
import fotoCafes from "../../assets/cafes.webp";
import fotoPulpoCarta from "../../assets/Mural-de-pulpo.png";
import styles from "./Carta.module.css";
import fotoEntrantes2 from "../../assets/Mariscos fritos con salsas y guarnición-1.png";
import fotoEntrantes3 from "../../assets/Tartar de marisco en plato blanco-2.png";
import fotoCarnes2 from "../../assets/Pollo alla pizzaiola con patatas-3.png";
import fotoPostres2 from "../../assets/Crema catalana flambeada con caramelo crujiente-1.png";
import fotoBebidas2 from "../../assets/Mojito clásico en barra oscura-2.png";
import fotoBebidas3 from "../../assets/Botella Salmos Priorat y copa-3.png";

type Plato = {
  nombre: string;
  precio: string;
};

type Categoria = {
  id: string;
  nombre: string;
  imagen?: string;
  imagenesAdicionales?: string[];
  platos: Plato[];
};

const crearPlatos = (items: [string, string][]): Plato[] =>
  items.map(([nombre, precio]) => ({ nombre, precio }));

const categorias: Categoria[] = [
  {
    id: "entrantes",
    nombre: "Entrantes",
    imagen: fotoEntrantes,
    imagenesAdicionales: [fotoEntrantes2, fotoEntrantes3],
    platos: crearPlatos([
      ["Tortilla española", "7,90 €"],
      ["Queso fresco con mojo", "8,30 €"],
      ["Queso fresco con savia de palma", "8,50 €"],
      ["Queso asado con mojo rojo", "8,50 €"],
      ["Queso asado con savia de palma", "8,80 €"],
      ["Almogrote", "6,50 €"],
      ["Revuelto de setas", "10,90 €"],
      ["Albóndigas de ternera y cerdo", "8,90 €"],
      ["Morcilla canaria", "8,50 €"],
      ["Chistorras canarias", "8,90 €"],
      ["Jamón serrano", "15,00 €"],
      ["Nuggets de pollo", "9,50 €"],
      ["Garbanzas con carne", "9,90 €"],
      ["Huevos rotos con jamón serrano", "12,00 €"],
      ["Huevos al estampido con chorizo y sobrasada", "9,90 €"],
      ["Secreto ibérico (bichillo)", "14,00 €"],
      ["Bichillo encebollado flambeado con Armagnac", "16,00 €"],
      ["Tartar de atún con aguacate y mango", "18,90 €"],
      ["Calamares a la romana", "17,90 €"],
      ["Calamares a la plancha", "17,80 €"],
      ["Pulpo al ajillo flambeado con Armagnac", "18,90 €"],
      ["Pulpo guisado con guindilla verde", "17,00 €"],
      ["Pulpo a la plancha", "18,00 €"],
      ["Salpicón de pulpo", "14,00 €"],
      ["Croquetas de atún", "8,50 €"],
      ["Tollos (cazón)", "11,90 €"],
      ["Boquerones al ajillo con pesto de cilantro", "8,30 €"],
      ["Langostinos a la plancha", "13,30 €"],
      ["Langostinos al ajillo flambeados con Armagnac", "13,90 €"],
      ["Churros de pescado", "9,50 €"],
      ["Zamburiñas a la plancha (6 unidades)", "15,00 €"],
      ["Almejas al ajillo flambeadas con Jerez", "10,50 €"],
      ["Aguacate con langostinos y salsa cóctel", "13,90 €"],
      ["Mejillones a la marinera · tapa", "10,90 €"],
      ["Mejillones a la marinera · ½ kg", "18,00 €"],
      ["Mejillones a la marinera · 1 kg", "31,00 €"],
    ]),
  },
  {
    id: "pan",
    nombre: "Pan",
    imagen: fotoPan,
    platos: crearPlatos([
      ["Pan con margarina", "1,90 €"],
      ["Pan con ajo", "2,90 €"],
      ["Pan con alioli", "2,90 €"],
      ["Pan con ajo y queso", "3,60 €"],
      ["Pan con ajo, queso de cabra y tomate", "3,50 €"],
      ["Pan tumaca", "3,50 €"],
      ["Pan catalán", "4,50 €"],
      ["Pan con almogrote", "5,80 €"],
    ]),
  },
  {
    id: "sopas",
    nombre: "Sopas",
    imagen: fotoSopas,
    platos: crearPlatos([
      ["Gazpacho", "6,90 €"],
      ["Crema de pollo", "5,80 €"],
      ["Crema de marisco", "7,30 €"],
    ]),
  },
  {
    id: "ensaladas",
    nombre: "Ensaladas",
    imagen: fotoEnsaladas,
    platos: crearPlatos([
      ["Verduras a la plancha con pesto de cilantro", "9,90 €"],
      ["Verduras gratinadas", "10,90 €"],
      ["Ensalada de salmón, aguacate y frutos secos", "15,40 €"],
      ["Ensalada de tomate y cebolla", "7,90 €"],
      ["Ensalada de tomate con queso de cabra", "9,50 €"],
      ["Ensalada mixta", "9,50 €"],
      ["Ensalada mixta con jamón serrano y queso de cabra", "11,50 €"],
      ["Ensalada mixta templada con pollo frito", "12,00 €"],
      ["Ensalada mixta con atún", "12,00 €"],
      ["Ensalada mixta con frutos del mar", "14,60 €"],
      ["Ensalada de aguacate con langostinos", "14,50 €"],
    ]),
  },
  {
    id: "papas",
    nombre: "Papas",
    imagen: fotoPapas,
    platos: crearPlatos([
      ["Papas fritas", "5,50 €"],
      ["Papas locas", "7,50 €"],
      ["Papas arrugadas", "6,50 €"],
      ["Papas bravas", "7,70 €"],
      ["Papas Alfonso", "6,70 €"],
    ]),
  },
  {
    id: "carnes",
    nombre: "Carnes",
    imagen: fotoCarnes,
    imagenesAdicionales: [fotoCarnes2],
    platos: crearPlatos([
      ["Solomillo de ternera", "23,00 €"],
      ["Entrecot de ternera", "18,00 €"],
      ["Solomillo de cerdo", "15,50 €"],
      ["Chuleta de cerdo con costilla", "18,00 €"],
      ["Pechuga de pollo a la plancha", "11,90 €"],
      ["Pollo empanado", "13,30 €"],
      ["Pollo Pizzaiola", "15,50 €"],
      ["Pollo volcán", "14,00 €"],
      ["Cordon bleu Acantilado de Pollo", "13,90 €"],
      ["Carne cabra", "19,90 €"],
      ["Carne fiesta", "14,90 €"],
      ["Parrillada de carne (mín. 2 personas)", "19,00 €/persona"],
    ]),
  },
  {
    id: "salsas",
    nombre: "Salsas",
    imagen: fotoSalsas,
    platos: crearPlatos([
      ["Salsa Teide", "4,90 €"],
      ["Cebolla al ajillo flambeada con Jerez", "4,90 €"],
      ["Surtido de hongos con nata y vino", "4,90 €"],
      ["Salsa a la pimienta verde", "4,90 €"],
      ["Salsa barbacoa", "4,90 €"],
    ]),
  },
  {
    id: "pescados",
    nombre: "Pescados",
    imagen: fotoPescados,
    platos: crearPlatos([
      ["Pescado fresco del día con ensalada de col", "S/M"],
      ["Parrillada de pescado y marisco (mín. 2 personas)", "19,50 €/persona"],
      ["Dorada encebollada", "S/M"],
      ["Cherne encebollado con papas canarias", "17,00 €"],
      ["Fogonero a la plancha con ensalada de col", "15,00 €"],
      ["Atún al mojo canario con ensalada de col", "16,80 €"],
      ["Atún a la plancha con ensalada de col", "16,60 €"],
      ["Timbal de cherne con mojo canario", "18,70 €"],
    ]),
  },
  {
    id: "arroces",
    nombre: "Arroces",
    imagen: fotoArroces,
    platos: crearPlatos([
      ["Paella de pescado y marisco (mín. 2 personas)", "18,00 €/persona"],
      ["Paella de carne (mín. 2 personas)", "17,00 €/persona"],
      ["Paella mixta", "20,00 €"],
      ["Paella vegana (mín. 2 personas)", "16,60 €/persona"],
    ]),
  },
  {
    id: "hamburguesas",
    nombre: "Hamburguesas",
    imagen: fotoHamburguesas,
    platos: crearPlatos([
      ["Tenerife", "11,30 €"],
      ["Gran Canaria", "11,50 €"],
      ["Lanzarote", "12,00 €"],
      ["Fuerteventura", "13,20 €"],
      ["La Palma", "11,50 €"],
      ["La Gomera", "11,90 €"],
      ["El Hierro", "12,90 €"],
      ["Americana", "13,00 €"],
      ["Clásica", "10,50 €"],
      ["Del Corral", "10,50 €"],
      ["Vegetariana", "10,50 €"],
      ["Los Gigantes", "26,00 €"],
    ]),
  },
  {
    id: "vegano",
    nombre: "Vegano",
    imagen: fotoVegano,
    platos: crearPlatos([
      ["Papas arrugadas con mojo rojo y verde", "6,50 €"],
      ["Pimientos de Padrón", "7,90 €"],
      ["Parrillada de verduras mixtas", "9,80 €"],
      ["Setas al ajillo", "10,50 €"],
      ["Setas a la plancha", "10,00 €"],
      ["Calabacín y zucchini a la plancha con pesto de cilantro", "9,30 €"],
    ]),
  },
  {
    id: "postres",
    nombre: "Postres",
    imagenesAdicionales: [fotoPostres2],
    imagen: fotoPostres,
    platos: crearPlatos([
      ["Crema catalana", "6,00 €"],
      ["Tiramisú", "6,00 €"],
      ["Tarta de queso con frutos rojos", "6,50 €"],
      ["Copa de helado con nueces", "6,50 €"],
      ["Polvito uruguayo", "6,00 €"],
      ["Tarta tres chocolates", "6,00 €"],
      ["Copa de helado mixto", "6,00 €"],
      ["Banana split", "7,50 €"],
      ["Crema catalana flambeada", "9,50 €"],
      ["Tarta de queso flambeada con frutos del bosque", "12,00 €"],
      ["Bananas flambeadas", "12,00 €"],
      ["Copa de helado con Baileys", "9,50 €"],
      ["Copa de helado al licor 43 y café", "9,50 €"],
      ["Copa de helado de chocolate con licor de brownie", "9,50 €"],
      ["Copa de helado con amaretto", "9,50 €"],
    ]),
  },
  {
    id: "bebidas",
    nombre: "Bebidas",
    imagen: fotoBebidas,
    imagenesAdicionales: [fotoBebidas2, fotoBebidas3],
    platos: crearPlatos([
      ["Zumo de naranja natural", "3,90 €"],
      ["Granizado de lima", "4,50 €"],
      ["Granizado de granadina", "4,50 €"],

      ["Milkshake de fresa", "6,50 €"],
      ["Milkshake de chocolate", "6,50 €"],
      ["Milkshake de vainilla", "6,50 €"],
      ["Smoothie sin alcohol", "6,50 €"],

      ["7 Up", "3,00 €"],
      ["Sprite", "3,00 €"],
      ["Coca-Cola", "3,00 €"],
      ["Coca-Cola Zero", "3,00 €"],
      ["Fanta de naranja", "3,00 €"],
      ["Tónica", "3,00 €"],
      ["Nestea de mango y piña", "3,00 €"],
      ["Nestea de limón", "3,00 €"],
      ["Red Bull", "3,50 €"],

      ["Sidra Magners", "5,80 €"],
      ["Sidra Gaitero", "7,50 €"],

      ["Cerveza de barril · 0,25 l", "2,00 €"],
      ["Cerveza de barril · 0,33 l", "2,50 €"],
      ["Cerveza de barril · jarra de 400 ml", "3,50 €"],
      ["Cerveza de barril · jarra de 1 l", "6,50 €"],

      ["Corona", "3,00 €"],
      ["Alhambra Roja", "3,00 €"],
      ["Alhambra Verde", "3,00 €"],
      ["Dorada", "2,50 €"],
      ["Dorada Especial", "2,50 €"],
      ["Dorada Limón sin alcohol", "2,50 €"],
      ["Dorada sin alcohol", "2,50 €"],
    ]),
  },
  {
    id: "cafes",
    nombre: "Cafés",
    imagen: fotoCafes,
    platos: crearPlatos([
      ["Espresso", "1,60 €"],
      ["Cortado", "1,80 €"],
      ["Café con leche", "2,00 €"],
      ["Capuchino", "3,50 €"],
      ["Barraquito", "4,90 €"],
      ["Irish coffee", "8,50 €"],
      ["Latte de chocolate, vainilla, toffee o violeta", "4,50 €"],
      ["Coffee latte", "3,50 €"],
      ["Barraquito frappé", "5,50 €"],
      ["Frappé latte", "5,50 €"],
      ["Espresso frappé", "3,00 €"],
      ["Frappuccino", "5,50 €"],
      ["Kir Royal", "7,50 €"],
      ["Mimosa", "7,50 €"],
    ]),
  },
];

export default function Carta() {
  return (
    <main className={styles.carta}>
      <header className={styles.introduccion}>
        <img
          className={styles.imagenPortada}
          src={fotoPulpoCarta}
          alt=""
          aria-hidden="true"
        />
        <div className={`container ${styles.textoPortada}`}>
          <h1>La carta</h1>
          <p>Sabores para disfrutar sin prisas.</p>
        </div>
      </header>

      <nav className={styles.navegacion} aria-label="Categorías de la carta">
        <div className={`container ${styles.categorias}`}>
          <div className={styles.fila}>
            {categorias.slice(0, 8).map((categoria) => (
              <a key={categoria.id} href={`#${categoria.id}`}>
                {categoria.nombre}
              </a>
            ))}
          </div>

          <div className={styles.fila}>
            {categorias.slice(8).map((categoria) => (
              <a key={categoria.id} href={`#${categoria.id}`}>
                {categoria.nombre}
              </a>
            ))}
          </div>
        </div>
      </nav>

      <div className="container">
        {categorias.map((categoria) => (
          <section
            key={categoria.id}
            id={categoria.id}
            className={styles.seccion}
            aria-labelledby={`${categoria.id}-titulo`}
          >
            <h2
              id={`${categoria.id}-titulo`}
              className={styles.tituloCategoria}
            >
              <span
                className={`${styles.adorno} ${styles.adornoIzquierdo}`}
                aria-hidden="true"
              />
              <span>{categoria.nombre}</span>
              <span className={styles.adorno} aria-hidden="true" />
            </h2>

            <div className={styles.contenido}>
              <div className={styles.platos}>
                {categoria.platos.map((plato) => (
                  <article key={plato.nombre} className={styles.plato}>
                    <div className={styles.platoCabecera}>
                      <h3>{plato.nombre}</h3>
                      <span>{plato.precio}</span>
                    </div>
                  </article>
                ))}
              </div>

              {categoria.imagen && (
                <div className={styles.galeria}>
                  {[
                    categoria.imagen,
                    ...(categoria.imagenesAdicionales ?? []),
                  ].map((imagen, indice) => (
                    <img
                      key={imagen}
                      className={styles.imagen}
                      src={imagen}
                      alt={`${categoria.nombre}: imagen ${indice + 1}`}
                      loading="lazy"
                    />
                  ))}
                </div>
              )}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
