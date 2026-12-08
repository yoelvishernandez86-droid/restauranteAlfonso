import { Link } from "react-router-dom";
import styles from "./Logo.module.css";

function Logo() {
  return (
    <Link to="/" className={styles.logo}>
      <span className={styles.subtitle}>Restaurante</span>
      <span className={styles.name}>Alfonso</span>
    </Link>
  );
}

export default Logo;
