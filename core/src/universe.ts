/**
 * The research universe: liquid Solana tokens fixed before any outcome was looked at, so case
 * selection and validation never depend on which tokens happened to fall. Eight is the engine's
 * per-snapshot cap.
 */
export interface UniverseToken {
  mint: string;
  symbol: string;
  decimals: number;
}

export const DEFAULT_UNIVERSE: readonly UniverseToken[] = [
  { mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", symbol: "JUP", decimals: 6 },
  { mint: "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL", symbol: "JTO", decimals: 9 },
  { mint: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", symbol: "PYTH", decimals: 6 },
  { mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", symbol: "RAY", decimals: 6 },
  { mint: "rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof", symbol: "RENDER", decimals: 8 },
  { mint: "METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL", symbol: "MET", decimals: 6 },
  { mint: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump", symbol: "Fartcoin", decimals: 6 },
  { mint: "Dz9mQ9NzkBcCsuGPFJ3r1bS4wgqKMHBPiVuniW8Mbonk", symbol: "USELESS", decimals: 6 },
];

/**
 * Stratum measures the market, not a wallet. The engine still reports a portfolio value, so the
 * snapshot carries a reference basket: this many USD in each token. It never trades, so it does
 * not move any price; its value change is an equal-weight summary of the whole universe.
 */
export const REFERENCE_USD = 1_000;
export const REFERENCE_OWNER = "stratum-reference-basket";
