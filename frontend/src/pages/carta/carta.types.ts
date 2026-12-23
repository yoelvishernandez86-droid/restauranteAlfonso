/** Datos visibles de un plato de la carta, incluido su precio formateado. */
export type PlatoCarta = {
  nombre: string;
  precio: string;
};

/** Categoría de carta con identificador de ancla y contenido gráfico opcional. */
export type CategoriaCarta = {
  id: string;
  nombre: string;
  imagen?: string;
  imagenesAdicionales?: string[];
  platos: PlatoCarta[];
};
