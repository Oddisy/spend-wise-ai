// PostgreSQL Float values at or above 2^46 can collapse adjacent cents.
export function isSupportedAmount(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value < 2 ** 46 && Number(value.toFixed(2)) === value;
}
