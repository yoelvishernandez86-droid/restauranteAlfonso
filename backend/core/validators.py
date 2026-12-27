"""Contacto público con la semántica explícita de ECMAScript del formulario."""

import re


# String.trim y /\s/ de JavaScript no coinciden con str.strip/isspace de Python:
# incluyen BOM y excluyen NEL y los separadores de control U+001C–U+001F.
ECMASCRIPT_WHITESPACE = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
_PHONE_SEPARATORS = str.maketrans("", "", ECMASCRIPT_WHITESPACE + "().-")


def utf16_length(value):
    """Cuenta unidades UTF-16 como String.length, sin normalización NFC/NFKC."""
    return len(value.encode("utf-16-le", errors="surrogatepass")) // 2


def normalize_phone(value):
    """Retira solo los separadores admitidos; nunca presupone país o identidad."""
    return value.translate(_PHONE_SEPARATORS)


def public_contact_errors(name, phone, notes):
    """Valida sin alterar los originales que conservará el servicio de escritura."""
    errors = {}
    for field, value in (("name", name), ("phone", phone), ("notes", notes)):
        if "\x00" in value or any(0xD800 <= ord(char) <= 0xDFFF for char in value):
            errors[field] = "El texto contiene caracteres no representables."
    # Conserva también el rechazo técnico previo de nombres solo compuestos
    # por espacios/control según Python, aunque JS los cuente como caracteres.
    if not name.strip() or not 2 <= utf16_length(name.strip(ECMASCRIPT_WHITESPACE)) <= 80 or len(name) > 160:
        errors["name"] = "Escribe un nombre de entre 2 y 80 unidades UTF-16 tras recortar espacios (original hasta 160 caracteres)."
    if len(phone) > 80 or re.fullmatch(r"\+[1-9][0-9]{6,14}", normalize_phone(phone)) is None:
        errors["phone"] = "Escribe un teléfono con + y entre 7 y 15 dígitos ASCII, el primero distinto de cero (original hasta 80 caracteres)."
    if utf16_length(notes) > 500:
        errors["notes"] = "Las observaciones no pueden superar 500 unidades UTF-16."
    return errors
