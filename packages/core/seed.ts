const MAX_SEED = 2 ** 31 - 1;

/**
 * A random seed for deterministic Rough.js rendering: an integer from 1 to
 * 2^31 − 1. Never 0, which Rough.js takes as "no seed" and redraws randomly
 * every render.
 */
export function generateSeed(): number {
  return 1 + Math.floor(Math.random() * MAX_SEED);
}
