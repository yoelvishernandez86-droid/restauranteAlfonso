export type PlatoCarta = {
  nombre: string;
  precio: string;
};

export type CategoriaCarta = {
  id: string;
  nombre: string;
  imagen?: string;
  imagenesAdicionales?: string[];
  platos: PlatoCarta[];
};
