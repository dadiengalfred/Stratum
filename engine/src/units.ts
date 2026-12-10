const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Decodes base58; returns null on any character outside the alphabet. */
function base58Decode(input: string): Uint8Array | null {
  let value = 0n;
  for (const char of input) {
    const digit = BASE58.indexOf(char);
    if (digit < 0) return null;
    value = value * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  while (value > 0n) {
    bytes.unshift(Number(value & 0xffn));
    value >>= 8n;
  }
  for (const char of input) {
    if (char !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

/** A Solana public key is 32 bytes in base58. Typed addresses only authorize reading. */
export function isSolanaAddress(input: string): boolean {
  if (input.length < 32 || input.length > 44) return false;
  return base58Decode(input)?.length === 32;
}

/** Exact decimal string for a raw integer amount; no floating point involved. */
export function formatUnits(raw: bigint, decimals: number): string {
  const negative = raw < 0n;
  const abs = negative ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const fraction = (abs % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

/**
 * USD value of a raw amount. The one deliberate conversion to `number`: display values only,
 * never fed back into balances or ledgers.
 */
export function usdValue(raw: bigint, decimals: number, priceUsd: string): number {
  return Number(formatUnits(raw, decimals)) * Number(priceUsd);
}
