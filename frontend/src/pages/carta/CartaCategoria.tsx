/** Presentación accesible de una categoría de platos de la carta. */
import styles from "./Carta.module.css";
import type { CategoriaCarta } from "./carta.types";

/** Categoría que se mostrará, incluidos platos y recursos gráficos opcionales. */
type CartaCategoriaProps = {
  categoria: CategoriaCarta;
};

/** Muestra los platos y, cuando existen, las imágenes de la categoría recibida. */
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
            {[categoria.imagen, ...(categoria.imagenesAdicionales ?? [])].map(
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
