/**
 * Renderiza una categoría del catálogo recibido desde la página Carta.
 * Relaciona el ancla de navegación con un título accesible y una lista de platos.
 * Los importes ya llegan formateados y se muestran sin cálculos monetarios.
 * La galería solo aparece si existe imagen principal y añade las complementarias;
 * Carta.module.css decide su distribución y qué imágenes conservar en móvil.
 */
import styles from "./Carta.module.css";
import type { CategoriaCarta } from "./carta.types";

/** Categoría que se mostrará, incluidos platos y recursos gráficos opcionales. */
type CartaCategoriaProps = {
  /** Grupo completo que comparte identificador con la navegación de Carta. */
  categoria: CategoriaCarta;
};

/**
 * Renderiza los platos y la galería opcional de una categoría sin transformar sus datos.
 * @param props.categoria - Identificador, título, platos y recursos gráficos recibidos de Carta.
 * @returns Sección enlazable; sin imagen principal omite también la galería complementaria.
 */
export default function CartaCategoria({
  categoria,
}: CartaCategoriaProps) {
  return (
    <section
      id={categoria.id}
      className={styles.seccion}
      aria-labelledby={`${categoria.id}-titulo`}
    >
      <h2 id={`${categoria.id}-titulo`} className={styles.tituloCategoria}>
        <span
          className={`${styles.adorno} ${styles.adornoIzquierdo}`}
          aria-hidden="true"
        />
        <span>{categoria.nombre}</span>
        <span className={styles.adorno} aria-hidden="true" />
      </h2>

      <div className={styles.contenido}>
        <div className={styles.platos}>
          {categoria.platos.map(/** Muestra el nombre y el precio de texto sin reinterpretar su unidad. */ (plato) => (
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
            {[categoria.imagen, ...(categoria.imagenesAdicionales ?? [])].map(
              /** Numera las imágenes para sus textos alternativos dentro de la categoría. */
              (imagen, indice) => (
                <img
                  key={imagen}
                  className={styles.imagen}
                  src={imagen}
                  alt={`${categoria.nombre}: imagen ${indice + 1}`}
                  loading="lazy"
                />
              ),
            )}
          </div>
        )}
      </div>
    </section>
  );
}
