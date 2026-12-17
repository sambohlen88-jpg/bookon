/** Australian phone numbers, as entered on event and match play entries. */

/** "0491 570 156" or "+61 491 570 156" as "+61491570156", or null if it isn't an Australian number. */
export function normaliseAuPhone(input: string): string | null {
  const digits = input.replace(/[\s()-]/g, "");
  if (/^\+61[2-478]\d{8}$/.test(digits)) return digits;
  if (/^0[2-478]\d{8}$/.test(digits)) return `+61${digits.slice(1)}`;
  return null;
}

/** "+61491570156" as "0491 570 156". */
export function formatAuPhone(e164: string): string {
  const local = e164.startsWith("+61") ? `0${e164.slice(3)}` : e164;
  return /^04\d{8}$/.test(local)
    ? `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`
    : /^0\d{9}$/.test(local)
      ? `(${local.slice(0, 2)}) ${local.slice(2, 6)} ${local.slice(6)}`
      : local;
}
