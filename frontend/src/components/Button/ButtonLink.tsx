/**
 * Adapta Link de React Router al aspecto común de los botones del sitio.
 * Reutiliza las variantes de Button.module.css y admite las propiedades de Link,
 * incluido el destino to y los manejadores que facilitan cerrar el menú móvil.
 * Se utiliza para acceder a las reservas desde la cabecera y la página de inicio.
 * Las acciones sin destino se representan con el componente Button.
 */
import type { ComponentPropsWithoutRef } from "react";
import { Link } from "react-router-dom";

import styles from "./Button.module.css";

/** Contrato de Link, con destino obligatorio y una variante de aspecto opcional. */
type ButtonLinkProps = ComponentPropsWithoutRef<typeof Link> & {
  /** Reutiliza la misma clave de estilo que Button; por defecto, primary. */
  variant?: "primary" | "secondary";
};

/**
 * Construye un Link con las clases de botón y conserva sus propiedades de navegación.
 * @param props - Destino to, contenido, variante, clases adicionales y atributos
 * admitidos por Link, incluido el manejador opcional onClick.
 * @returns Enlace que necesita un contexto de React Router para resolver su destino.
 */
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
