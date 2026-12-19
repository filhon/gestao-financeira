/**
 * CNPJ Validation Utility
 * Implements the official Brazilian CNPJ algorithm (modulo 11 with weights).
 */

const stripNonDigits = (value: string): string => value.replace(/\D/g, "");

/** Letras maiúsculas e números, sem pontuação. */
const alphanumeric = (value: string): string =>
  value.toUpperCase().replace(/[^0-9A-Z]/g, "");

/**
 * CPF ou CNPJ como é gravado. O CNPJ alfanumérico (IN RFB 2.229/2024) mantém as
 * letras; qualquer outro texto fica só com os dígitos.
 */
export function cleanDocument(value: string): string {
  // Colado com o rótulo: "CPF 529.982.247-25".
  const v = alphanumeric(value.replace(/^\s*(CPF|CNPJ)[^0-9A-Z]+/i, ""));
  return /^[0-9A-Z]{12}\d{2}$/.test(v) ? v : stripNonDigits(value);
}

/**
 * Validate a CNPJ string using the official digit-checking algorithm.
 * Accepts formatted (00.000.000/0000-00), raw (14 digits) and alphanumeric
 * (12 letters or digits + 2 check digits) CNPJs. Each character is worth its
 * ASCII code − 48, so digits keep the value they always had.
 *
 * @param cnpj - The CNPJ string to validate
 * @returns true if the CNPJ is valid
 */
export function validateCnpj(cnpj: string): boolean {
  const digits = cleanDocument(cnpj);
  const value = (i: number) => digits.charCodeAt(i) - 48;

  // Must be exactly 14 characters
  if (digits.length !== 14) return false;

  // Reject known invalid patterns (all same digits)
  if (/^(\d)\1{13}$/.test(digits)) return false;

  // Calculate first check digit
  const weights1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += value(i) * weights1[i];
  }
  let remainder = sum % 11;
  const checkDigit1 = remainder < 2 ? 0 : 11 - remainder;

  if (parseInt(digits[12]) !== checkDigit1) return false;

  // Calculate second check digit
  const weights2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  sum = 0;
  for (let i = 0; i < 13; i++) {
    sum += value(i) * weights2[i];
  }
  remainder = sum % 11;
  const checkDigit2 = remainder < 2 ? 0 : 11 - remainder;

  if (parseInt(digits[13]) !== checkDigit2) return false;

  return true;
}

/** CPF pelo algoritmo oficial (dois dígitos verificadores, módulo 11). */
export function validateCpf(cpf: string): boolean {
  const d = stripNonDigits(cpf);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const check = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += parseInt(d[i]) * (len + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return check(9) === parseInt(d[9]) && check(10) === parseInt(d[10]);
}

/** Máscara enquanto digita: até 11 dígitos é CPF; com mais, ou com letra, é CNPJ. */
export function maskCpfCnpj(value: string): string {
  const d = alphanumeric(value).slice(0, 14);
  if (d.length > 11 || /[A-Z]/.test(d)) return formatCnpj(d);
  return d
    .replace(/^(\d{3})(\d)/, "$1.$2")
    .replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d{1,2})$/, ".$1-$2");
}

/** CPF (11 dígitos) ou CNPJ (14) com máscara; outro tamanho volta como veio. */
export function formatCpfCnpj(value: string): string {
  const d = cleanDocument(value);
  if (d.length === 11)
    return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  return d.length === 14 ? formatCnpj(d) : value;
}

export function formatCnpj(value: string): string {
  const digits = alphanumeric(value);

  if (digits.length <= 2) return digits;
  if (digits.length <= 5) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  if (digits.length <= 8)
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5)}`;
  if (digits.length <= 12)
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8)}`;

  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
}
