import 'dotenv/config';
import { Connection, PublicKey } from '@solana/web3.js';
import DLMM from '@meteora-ag/dlmm';

async function main(): Promise<void> {
  const pool = process.argv[2];
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error('HELIUS_API_KEY is missing from .env');
  if (!pool) throw new Error('Usage: npx tsx scripts/check-setup.ts <pool address>');

  const connection = new Connection(`https://mainnet.helius-rpc.com/?api-key=${key}`, 'confirmed');
  const dlmm = await DLMM.create(connection, new PublicKey(pool));
  const active = await dlmm.getActiveBin();

  console.log('Setup works.');
  console.log('Pool:', pool);
  console.log('Bin step:', dlmm.lbPair.binStep);
  console.log('Active bin:', active.binId, 'price:', dlmm.fromPricePerLamport(Number(active.price)));
}

main().catch((error) => {
  console.error('Setup check failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
