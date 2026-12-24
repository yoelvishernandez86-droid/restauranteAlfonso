/**
 * Proporciona el control de acción compartido por las secciones del sitio.
 * Combina atributos nativos de button con dos variantes de Button.module.css.
 * El tipo predeterminado es button para evitar envíos de formulario implícitos;
 * los consumidores pueden indicar submit cuando necesitan ese comportamiento.
 * La navegación interna con el mismo aspecto se ofrece en ButtonLink.tsx.
 */
import type { ComponentPropsWithoutRef } from "react";
import styles from "./Button.module.css";

/** Atributos nativos del control, su contenido y la variante visual opcional. */
type ButtonProps = ComponentPropsWithoutRef<"button"> & {
  /** Clave de estilo compartida; primary es la opción predeterminada. */
  variant?: "primary" | "secondary";
};

/**
 * Compone las clases comunes y propaga el contenido y los atributos al botón nativo.
 * @param props - Contenido, variante, tipo HTML, clases adicionales y atributos
 * como disabled, aria-* u onClick; type toma button si no se especifica.
 * @returns Botón cuya acción y estado dependen de las propiedades del consumidor.
 */
function Button({
  children,
  variant = "primary",
  type = "button",
  className = "",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`${styles.button} ${styles[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export default Button;
