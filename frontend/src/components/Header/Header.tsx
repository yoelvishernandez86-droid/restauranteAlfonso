import Logo from "../Logo/Logo";
import Navbar from "../Navbar/Navbar";
import Button from "../Button/Button";

import styles from "./Header.module.css";

function Header() {
  return (
    <header className={styles.header}>
      <div className={`container ${styles.content}`}>
        <Logo />

        <Navbar />

        <Button>Reservar mesa</Button>
      </div>
    </header>
  );
}

export default Header;
