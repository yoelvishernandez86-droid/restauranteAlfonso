/** Botón reutilizable con variantes visuales y propiedades nativas de botón. */
import type { ComponentPropsWithoutRef } from "react";
import styles from "./Button.module.css";

/** Propiedades del botón: atributos HTML estándar y variante de presentación. */
type ButtonProps = ComponentPropsWithoutRef<"button"> & {
  variant?: "primary" | "secondary";
};

/** Renderiza un botón con estilo compartido y conserva los atributos recibidos. */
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
