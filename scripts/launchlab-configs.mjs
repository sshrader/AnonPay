// Checks which LaunchLab curve configs exist on chain for SOL (curve type 0 = constant product, 1 = fixed price, 2 = linear).
// A coin is launched under one of these Raydium-owned configs, so a flat curve is only possible if the fixed-price one exists.
//   node --env-file=.env scripts/launchlab-configs.mjs            devnet (uses SOLANA_RPC_URL if set)
//   node --env-file=.env scripts/launchlab-configs.mjs --mainnet  mainnet
import { Connection, PublicKey, clusterApiUrl } from '@solana/web3.js';
import { DEVNET_PROGRAM_ID, LAUNCHPAD_PROGRAM, getPdaLaunchpadConfigId } from '@raydium-io/raydium-sdk-v2';
const NATIVE_MINT = new PublicKey('So11111111111111111111111111111111111111112');

const mainnet = process.argv.includes('--mainnet');
const url = process.env.SOLANA_RPC_URL || clusterApiUrl(mainnet ? 'mainnet-beta' : 'devnet');
const connection = new Connection(url, 'confirmed');
const programId = mainnet ? LAUNCHPAD_PROGRAM : DEVNET_PROGRAM_ID.LAUNCHPAD_PROGRAM;
const names = ['constant product', 'fixed price', 'linear price'];
console.log(`Network: ${mainnet ? 'mainnet' : 'devnet'}   Program: ${programId.toBase58()}\n`);
for (let type = 0; type < 3; type++) {
  for (let index = 0; index < 4; index++) {
    const id = getPdaLaunchpadConfigId(programId, NATIVE_MINT, type, index).publicKey;
    const info = await connection.getAccountInfo(id);
    if (info) console.log(`FOUND  curve ${type} (${names[type]}), index ${index}: ${id.toBase58()}  (${info.data.length} bytes)`);
    else if (index === 0) console.log(`none   curve ${type} (${names[type]}), index 0`);
  }
}
console.log('\nIf "fixed price" is FOUND, a flat-curve launch is possible. If not, the constant-product config is the only option.');
