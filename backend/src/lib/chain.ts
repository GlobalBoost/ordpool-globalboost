/** GlobalBoost consensus constants needed by the explorer. */

export type ChainName = 'main' | 'test' | 'signet' | 'regtest';

const HALVING_INTERVAL: Record<ChainName, number> = {
  main: 240_000,
  test: 210_000,
  signet: 240_000,
  regtest: 150,
};

export const COIN = 100_000_000;
export const DIFFICULTY_ADJUSTMENT_INTERVAL = 2016;
export const MAX_BLOCK_WEIGHT = 4_000_000;
export const COINBASE_MATURITY = 100;

export function halvingInterval(chain: ChainName): number {
  return HALVING_INTERVAL[chain] ?? HALVING_INTERVAL.main;
}

/**
 * Block subsidy in sats, mirroring GetBlockSubsidy() in GlobalBoost Core
 * (src/validation.cpp): 347 BSTY for heights below 17291, then 50 BSTY halved
 * every halving interval.
 */
export function blockSubsidy(height: number, chain: ChainName): number {
  const halvings = Math.floor(height / halvingInterval(chain));
  if (halvings >= 64) return 0;
  if (height < 17291) return 347 * COIN;
  return Math.floor((50 * COIN) / 2 ** halvings);
}

export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';

/** Ordinal rarity of a sat given the block it was mined in and its offset in that block's subsidy. */
export function rarity(sat: number, height: number, offset: number, chain: ChainName): Rarity {
  if (sat === 0) return 'mythic';
  if (offset !== 0) return 'common';
  const interval = halvingInterval(chain);
  if (height % (interval * 6) === 0) return 'legendary';
  if (height % interval === 0) return 'epic';
  if (height % DIFFICULTY_ADJUSTMENT_INTERVAL === 0) return 'rare';
  return 'uncommon';
}

/** Sats in the given output script types that cannot be spent (used for supply figures). */
export function isProvablyUnspendable(scriptHex: string): boolean {
  return scriptHex.startsWith('6a') || scriptHex.length > 20_000;
}
