/**
 * Define los contratos de presentación del catálogo estático de Carta.tsx.
 * PlatoCarta conserva nombre y precio como textos listos para mostrar.
 * CategoriaCarta agrega el identificador de ancla, los platos y las imágenes
 * que CartaCategoria utiliza para construir su listado y galería opcional.
 * Estos tipos no describen modelos persistidos ni respuestas de una API.
 */
/** Datos visibles de un plato de la carta, incluido su precio formateado. */
export type PlatoCarta = {
  nombre: string;
  /** Precio de presentación, incluidas variantes como S/M o importes por persona. */
  precio: string;
};

/** Categoría de carta con identificador de ancla y contenido gráfico opcional. */
export type CategoriaCarta = {
  /** Identificador compartido entre el href de navegación y el id de la sección. */
  id: string;
  nombre: string;
  /** URL principal; su ausencia hace que CartaCategoria omita toda la galería. */
  imagen?: string;
  /** URLs complementarias que se muestran tras la principal en el diseño amplio. */
  imagenesAdicionales?: string[];
  platos: PlatoCarta[];
};
