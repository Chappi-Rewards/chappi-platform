// Nigerian mobile numbers as shoppers type them (0806 551 4410, 806..., +234...) and as the
// API keeps them (+2348065514410).
export function internationalPhone(typed: string): string | null {
  const digits = typed.replace(/[^\d]/g, '');
  const local = digits.startsWith('234')
    ? digits.slice(3)
    : digits.startsWith('0')
      ? digits.slice(1)
      : digits;
  return /^[789][01]\d{8}$/.test(local) ? `+234${local}` : null;
}

// 0806 551 4410, the way the design writes a number.
export function displayPhone(phone: string): string {
  const full = internationalPhone(phone);
  if (!full) return phone;
  const local = `0${full.slice(4)}`;
  return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
}
