export function formatCurrency(value: number | string | undefined | null): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return '₹0';
  return `₹${num.toLocaleString('en-IN', {
    maximumFractionDigits: 2,
  })}`;
}

export function pluralize(count: number, singular: string, plural?: string): string {
  return `${count} ${count === 1 ? singular : (plural ?? `${singular}s`)}`;
}
