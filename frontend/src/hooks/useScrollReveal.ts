/**
 * Observa una sección de la página para activar su aparición una sola vez.
 * Las secciones de inicio reciben sectionRef e isVisible y trasladan ese estado
 * al atributo data-visible que sus CSS Modules usan en las animaciones.
 * IntersectionObserver evita consultar la posición en cada evento de scroll.
 * Si el navegador no ofrece esa API, el estado inicial mantiene el contenido visible;
 * la preferencia de movimiento reducido se atiende en las hojas de estilos.
 */

import { useEffect, useRef, useState } from "react";

/**
 * Activa la visibilidad al alcanzar la proporción observada y deja de observar después.
 * @param threshold - Fracción visible requerida, entre 0 y 1; por defecto 0.15 (15 %).
 * Se transmite sin normalizar a IntersectionObserver, que rechaza umbrales inválidos.
 * @returns Ref para el elemento section y un booleano que, una vez true, permanece activo.
 * El efecto desconecta el observador al revelar la sección o desmontar el consumidor.
 * @throws {RangeError} Si el efecto crea un observador con threshold fuera de [0, 1].
 */
export function useScrollReveal(threshold = 0.15) {
  const sectionRef = useRef<HTMLElement>(null);

  // La evaluación diferida consulta el soporte del navegador solo al crear el estado.
  const [isVisible, setIsVisible] = useState(
    /** Mantiene visible el contenido cuando no existe la API de observación. */
    () => typeof window !== "undefined" && !("IntersectionObserver" in window),
  );

  // Una sección revelada ya no necesita observador; los cambios de umbral limpian el anterior.
  useEffect(() => {
    const section = sectionRef.current;

    if (!section || isVisible) return;

    const observer = new IntersectionObserver(
      /** Usa la primera entrada del único elemento observado y revela al superar el umbral. */
      ([entry]) => {
        if (entry.isIntersecting && entry.intersectionRatio >= threshold) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { threshold },
    );

    observer.observe(section);

    // Cancela observación pendiente al desmontar o al cambiar las dependencias.
    return () => observer.disconnect();
  }, [threshold, isVisible]);

  return { sectionRef, isVisible };
}
