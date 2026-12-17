import fotoPescados from "../../assets/parrillada-pescado.png";
import styles from "./Carta.module.css";

type Plato = {
  nombre: string;
  precio: string;
};

type Categoria = {
  id: string;
  nombre: string;
  imagen?: string;
  platos: Plato[];
};

const categorias: Categoria[] = [
  {
    id: "entrantes",
    nombre: "Entrantes",
    platos: [
      { nombre: "Tortilla española", precio: "7,90 €" },
      { nombre: "Queso fresco con mojo", precio: "8,30 €" },
      { nombre: "Queso fresco con savia de palma", precio: "8,50 €" },
      { nombre: "Queso asado con mojo rojo", precio: "8,50 €" },
      { nombre: "Queso asado con savia de palma", precio: "8,80 €" },
      { nombre: "Almogrote", precio: "6,50 €" },
      { nombre: "Revuelto de setas", precio: "10,90 €" },
    ],
  },

  {
    id: "pan",
    nombre: "Pan",
    platos: [
      { nombre: "Pan con margarina", precio: "1,90 €" },
      { nombre: "Pan con ajo", precio: "2,90 €" },
      { nombre: "Pan con alioli", precio: "2,90 €" },
      { nombre: "Pan con ajo y queso", precio: "3,60 €" },
      {
        nombre: "Pan con ajo, queso de cabra y tomate",
        precio: "3,50 €",
      },
      { nombre: "Pan tumaca", precio: "3,50 €" },
      { nombre: "Pan catalán", precio: "4,50 €" },
      { nombre: "Pan con almogrote", precio: "5,80 €" },
    ],
  },

  {
    id: "sopas",
    nombre: "Sopas",
    platos: [
      { nombre: "Gazpacho", precio: "6,90 €" },
      { nombre: "Crema de pollo", precio: "5,80 €" },
      { nombre: "Crema de marisco", precio: "7,30 €" },
    ],
  },
  {
    id: "ensaladas",
    nombre: "Ensaladas",
    platos: [
      {
        nombre: "Verduras a la plancha con pesto de cilantro",
        precio: "9,90 €",
      },
      { nombre: "Verduras gratinadas", precio: "10,90 €" },
      {
        nombre: "Ensalada de salmón, aguacate y frutos secos",
        precio: "15,40 €",
      },
      {
        nombre: "Ensalada de tomate y cebolla",
        precio: "7,90 €",
      },
      {
        nombre: "Ensalada de tomate con queso de cabra",
        precio: "9,50 €",
      },
      {
        nombre: "Ensalada mixta",
        precio: "9,50 €",
      },
      {
        nombre: "Ensalada mixta con jamón serrano y queso de cabra",
        precio: "11,50 €",
      },
      {
        nombre: "Ensalada mixta templada con pollo frito",
        precio: "12,00 €",
      },
      {
        nombre: "Ensalada mixta con atún",
        precio: "12,00 €",
      },
      {
        nombre: "Ensalada mixta con frutos del mar",
        precio: "14,60 €",
      },
      {
        nombre: "Ensalada de aguacate con langostinos",
        precio: "14,50 €",
      },
    ],
  },
  {
    id: "papas",
    nombre: "Papas",
    platos: [
      { nombre: "Papas fritas", precio: "5,50 €" },
      { nombre: "Papas locas", precio: "7,50 €" },
      { nombre: "Papas arrugadas", precio: "6,50 €" },
      { nombre: "Papas bravas", precio: "7,70 €" },
      { nombre: "Papas Alfonso", precio: "6,70 €" },
    ],
  },
  {
    id: "carnes",
    nombre: "Carnes",
    platos: [
      { nombre: "Solomillo de ternera", precio: "23,00 €" },
      { nombre: "Entrecot de ternera", precio: "18,00 €" },
      { nombre: "Solomillo de cerdo", precio: "15,50 €" },
      {
        nombre: "Chuleta de cerdo con costilla",
        precio: "18,00 €",
      },
      {
        nombre: "Pechuga de pollo a la plancha",
        precio: "11,90 €",
      },
      { nombre: "Pollo empanado", precio: "13,30 €" },
      { nombre: "Pollo Pizzaiola", precio: "15,50 €" },
      { nombre: "Pollo volcán", precio: "14,00 €" },
      {
        nombre: "Cordon bleu Acantilado de Pollo",
        precio: "13,90 €",
      },
      { nombre: "Carne cabra", precio: "19,90 €" },
      { nombre: "Carne fiesta", precio: "14,90 €" },
      {
        nombre: "Parrillada de carne (mín. 2 personas)",
        precio: "19,00 €/persona",
      },
    ],
  },
  {
    id: "salsas",
    nombre: "Salsas",
    platos: [
      { nombre: "Salsa Teide", precio: "4,90 €" },
      {
        nombre: "Cebolla al ajillo flambeada con Jerez",
        precio: "4,90 €",
      },
      {
        nombre: "Surtido de hongos con nata y vino",
        precio: "4,90 €",
      },
      {
        nombre: "Salsa a la pimienta verde",
        precio: "4,90 €",
      },
      { nombre: "Salsa barbacoa", precio: "4,90 €" },
    ],
  },

  {
    id: "pescados",
    nombre: "Pescados",
    imagen: fotoPescados,
    platos: [
      {
        nombre: "Pescado fresco del día con ensalada de col",
        precio: "Depende del tamaño",
      },
      {
        nombre: "Parrillada de pescado y marisco (mín. 4 personas)",
        precio: "19,50 €",
      },
      { nombre: "Dorada encebollada", precio: "22.00 €" },
      {
        nombre: "Cherne encebollado con papas canarias",
        precio: "17,00 €",
      },
      {
        nombre: "Fogonero a la plancha con ensalada de col",
        precio: "15,00 €",
      },
      {
        nombre: "Atún al mojo canario con ensalada de col",
        precio: "16,80 €",
      },
      {
        nombre: "Atún a la plancha con ensalada de col",
        precio: "16,60 €",
      },
      {
        nombre: "Timbal de cherne con mojo canario",
        precio: "18,70 €",
      },
    ],
  },

  {
    id: "arroces",
    nombre: "Arroces",
    platos: [
      {
        nombre: "Paella de pescado y marisco (mín. 2 personas)",
        precio: "18,00 €/persona",
      },
      {
        nombre: "Paella de carne (mín. 2 personas)",
        precio: "17,00 €/persona",
      },
      { nombre: "Paella mixta (mín. 2 personas)", precio: "20,00€/persona" },
      {
        nombre: "Paella vegana (mín. 2 personas)",
        precio: "16,60 €/persona",
      },
    ],
  },
  {
    id: "hamburguesas",
    nombre: "Hamburguesas",
    platos: [
      { nombre: "Tenerife", precio: "11,30 €" },
      { nombre: "Gran Canaria", precio: "11,50 €" },
      { nombre: "Lanzarote", precio: "12,00 €" },
      { nombre: "Fuerteventura", precio: "13,20 €" },
      { nombre: "La Palma", precio: "11,50 €" },
      { nombre: "La Gomera", precio: "11,90 €" },
      { nombre: "El Hierro", precio: "12,90 €" },
      { nombre: "Americana", precio: "13,00 €" },
      { nombre: "Clásica", precio: "10,50 €" },
      { nombre: "Del Corral", precio: "10,50 €" },
      { nombre: "Vegetariana", precio: "10,50 €" },
      { nombre: "Los Gigantes", precio: "26,00 €" },
    ],
  },
  {
    id: "vegano",
    nombre: "Vegano",
    platos: [
      { nombre: "Setas al ajillo", precio: "10,50 €" },
      { nombre: "Setas a la plancha", precio: "10,00 €" },
      {
        nombre: "Calabaza y zucchini a la plancha con pesto de cilantro",
        precio: "9,30 €",
      },
    ],
  },
  { id: "postres", nombre: "Postres", platos: [] },
  { id: "bebidas", nombre: "Bebidas", platos: [] },
  { id: "cafes", nombre: "Cafés", platos: [] },
];

export default function Carta() {
  return (
    <main className={styles.carta}>
      <div className={`container ${styles.introduccion}`}>
        <h1>La carta</h1>
        <p>Sabores para disfrutar sin prisas.</p>
      </div>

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
            <h2 id={`${categoria.id}-titulo`}>{categoria.nombre}</h2>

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
                <img
                  className={styles.imagen}
                  src={categoria.imagen}
                  alt={`Platos de la categoría ${categoria.nombre}`}
                  loading="lazy"
                />
              )}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
