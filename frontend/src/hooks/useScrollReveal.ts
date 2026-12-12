import { useEffect, useRef, useState } from "react";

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
