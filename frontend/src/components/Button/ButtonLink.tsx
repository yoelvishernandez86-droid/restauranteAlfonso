/** Enlace de navegación con apariencia de botón y variantes visuales. */
import type { ComponentPropsWithoutRef } from "react";
import { Link } from "react-router-dom";

import styles from "./Button.module.css";

/** Propiedades del enlace de React Router y su variante de presentación. */
type ButtonLinkProps = ComponentPropsWithoutRef<typeof Link> & {
  variant?: "primary" | "secondary";
};

/** Renderiza un enlace interno con los estilos y atributos configurados. */
export default function ButtonLink({
  children,
  variant = "primary",
  className = "",
  ...props
}: ButtonLinkProps) {
  return (
    <Link
      className={`${styles.button} ${styles[variant]} ${className}`}
      {...props}
    >
      {children}
    </Link>
  );
}
