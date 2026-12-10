import { Link } from "react-router-dom";
import logo from "../../assets/Logo-Tasca-Alfonso.png";
import styles from "./Logo.module.css";

function Logo() {
  return (
    <Link to="/" className={styles.logo}>
      <img
        src={logo}
        alt="Tasca Alfonso"
        className={styles.image}
        width={80}
        height={80}
      />
    </Link>
  );
}

export default Logo;
