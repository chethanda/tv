/**
 * Normalize locality or area names for duplicate detection while preserving original display text.
 */
export function normalizeName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toUpperCase();
}

/**
 * Normalize VC numbers for case-insensitive global uniqueness checks.
 */
export function normalizeVc(raw?: string | null): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  return trimmed.toUpperCase();
}

/**
 * Normalize optional string fields (phone, network ID, pack name, etc.).
 */
export function cleanOptionalString(raw?: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  const str = String(raw).trim();
  return str.length > 0 ? str : null;
}

/**
 * Deduplicate non-empty VC numbers for a single customer.
 * If VC_NUMBER_1 and VC_NUMBER_2 are identical, returns a 1-element array.
 */
export function deduplicateCustomerVcs(vc1?: string | null, vc2?: string | null): string[] {
  const result = new Set<string>();
  const n1 = normalizeVc(vc1);
  const n2 = normalizeVc(vc2);
  if (n1) result.add(n1);
  if (n2) result.add(n2);
  return Array.from(result);
}
