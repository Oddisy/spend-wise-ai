// Existing database values are Float. Above 2^46, adjacent cents can collapse
// to the same double. Reject ambiguous inputs and fractional cents, never round them away.
export function isSupportedAmount(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value < 2 ** 46 && Number(value.toFixed(2)) === value;
}

export function toMinor(value: number): number {
  if (!isSupportedAmount(value)) {
    throw new RangeError('Invalid or unsafe monetary amount');
  }
  return Number(value.toFixed(2).replace('.', ''));
}

export function addMinor(left: number, right: number): number {
  const total = left + right;
  if (!Number.isSafeInteger(total)) throw new RangeError('Expense total overflow');
  return total;
}

// Inputs are non-negative safe integers. BigInt keeps scaled intermediates exact.
// Round once, half up. A zero denominator means the statistic is undefined.
export function roundedRatio(numerator: number, denominator: number, scale = 1): number | null {
  if (denominator === 0) return null;
  const divisor = BigInt(denominator);
  const scaled = BigInt(numerator) * BigInt(scale);
  const result = Number((scaled + divisor / BigInt(2)) / divisor);
  if (!Number.isSafeInteger(result)) throw new RangeError('Ratio overflow');
  return result;
}

export function formatMinor(amount: number): string {
  const digits = String(amount).padStart(3, '0');
  return `$${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
