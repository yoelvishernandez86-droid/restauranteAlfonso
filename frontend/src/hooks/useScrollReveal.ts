/** Implementación propia del frontend cubierta por esta documentación. */

import { useEffect, useRef, useState } from "react";

/**
 * Ejecuta la lógica de useScrollReveal en el flujo del frontend.
 */
export function useScrollReveal(threshold = 0.15) {
  const sectionRef = useRef<HTMLElement>(null);

  const [isVisible, setIsVisible] = useState(
    () => typeof window !== "undefined" && !("IntersectionObserver" in window),
  );

  useEffect(() => {
    const section = sectionRef.current;

    if (!section || isVisible) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && entry.intersectionRatio >= threshold) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { threshold },
    );

    observer.observe(section);

    return () => observer.disconnect();
  }, [threshold, isVisible]);

  return { sectionRef, isVisible };
}
