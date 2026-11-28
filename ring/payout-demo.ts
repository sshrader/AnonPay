/**
 * AnonPay devnet prototype: move launch-fee SOL through a Helius Privacy Ring.
 *   deposit (public -> your private balance)  ->  private transfer to a second wallet  ->  withdraw (private -> public)
 *
 * NOT RUN YET. Written from Helius's docs (guides/deposit, transfer, withdraw). Helius marks the privacy product beta and says
 * names and endpoints may change. The helpers cliKeypair / sendAndConfirmFactory / setup come from Helius's example repo, so run
 * this inside a clone of it:
 *
 *   git clone https://github.com/helius-labs/zolana-examples
 *   cp <this file> zolana-examples/typescript-client/examples/anonpay-payout-demo.ts
 *   cd zolana-examples/typescript-client && pnpm install
 *   # .env: API_KEY=<your Helius key>  ZOLANA_PAYER_KEYPAIR=<path to a DEVNET key file with devnet SOL>
 *   pnpm tsx examples/anonpay-payout-demo.ts
 *
 * Then open each printed signature on an explorer and note what is visible. Per Helius, in the Default Ring a deposit shows asset,
 * amount, sender and recipient; a private transfer hides asset, amount and memo but shows sender and recipient; a withdrawal shows
 * asset, amount and recipient. Devnet only. Use a throwaway wallet.
 */
import { SOL_MINT, ShieldedKeypair, createSprClient } from '@heliuslabs/spr';
import { LocalKeys, atSlot } from '@heliuslabs/spr/client';
import { DepositAsset, TransactWithdrawal, WithdrawalTarget, depositInstruction, transactInstruction } from '@heliuslabs/spr/interface';
import { AssetRegistry, ConfidentialTransfer, ProofInputUtxo, decryptToBalances } from '@heliuslabs/spr/transaction';
import { cliKeypair, sendAndConfirmFactory, setup } from '../src/lib.js';

const DEPOSIT = 10_000_000n; // 0.01 SOL, in lamports
const TRANSFER = 3_000_000n;
const WITHDRAW = 2_000_000n;

const { clientConfig } = await setup();
const client = await createSprClient(clientConfig);
const assets = new AssetRegistry();

// "Launcher": the wallet that collected creator fees. Its Solana key also derives its shielded keypair.
const launcher = ShieldedKeypair.fromKeypair(await cliKeypair());
const launcherSigner = launcher.toSolanaSigner();
const launcherKeys = LocalKeys.fromKeypair(launcher, client.proofService);
const sendAsLauncher = sendAndConfirmFactory(client, launcherSigner);

// "Recipient": a fresh shielded wallet. In the real app this would be the payee's own published shielded address.
const recipient = ShieldedKeypair.generate();

async function balanceOf(kp: ShieldedKeypair, tx: { signature: string; slot: bigint | number }) {
  const resp = await client.getShieldedTransactionsBySignature(tx.signature, atSlot(tx.slot as never));
  return decryptToBalances({ keypair: kp, registry: assets, transactions: resp.transactions.map(({ transaction }) => transaction) });
}

// 1. Deposit. PUBLIC: amount, sender and recipient are visible.
const addr = launcher.shieldedAddress();
const dep = await sendAsLauncher([
  await depositInstruction({
    tree: client.tree,
    depositor: launcherSigner,
    deposits: [{ asset: DepositAsset.sol(), viewTag: addr.confidentialViewTag(), recipientOwnerHash: addr.ownerHash(), amount: DEPOSIT }]
  })
]);
console.log('1. deposit      ', dep.signature);

// 2. Private transfer to the recipient. Amount and memo hidden; sender and recipient still visible.
const bal1 = (await balanceOf(launcher, dep)).balance(SOL_MINT);
const xfer = new ConfidentialTransfer(addr, [ProofInputUtxo.fromKeypair(bal1.utxos[0]!, launcher)], launcherSigner.address);
xfer.send(recipient.shieldedAddress(), SOL_MINT, TRANSFER);
const xferData = await client.proveTransact(xfer.sign(launcher, assets), launcherKeys);
const xferTx = await sendAsLauncher([
  await transactInstruction({ payer: launcherSigner, ownerSigners: [launcherSigner], inputTree: client.tree, outputTree: client.tree, data: xferData })
]);
console.log('2. transfer     ', xferTx.signature);

// 3. Recipient reads their private balance (decrypted locally) and withdraws part of it to a public address.
const recipBal = (await balanceOf(recipient, xferTx)).balance(SOL_MINT);
console.log('   recipient private balance (lamports):', recipBal.amount.toString());
const recipSigner = recipient.toSolanaSigner();
const recipKeys = LocalKeys.fromKeypair(recipient, client.proofService);
const wd = new ConfidentialTransfer(recipient.shieldedAddress(), [ProofInputUtxo.fromKeypair(recipBal.utxos[0]!, recipient)], recipSigner.address);
wd.withdraw(SOL_MINT, WITHDRAW, WithdrawalTarget.sol({ recipient: recipSigner.address }));
const wdData = await client.proveTransact(wd.sign(recipient, assets), recipKeys);
// The recipient's Solana address has no SOL for fees yet. If this step fails for that reason, airdrop devnet SOL to it
// or have the launcher pay (see Helius's example for the gas-sponsor option).
const sendAsRecipient = sendAndConfirmFactory(client, recipSigner);
const wdTx = await sendAsRecipient([
  await transactInstruction({
    payer: recipSigner, inputTree: client.tree, outputTree: client.tree, withdrawal: TransactWithdrawal.sol({ recipient: recipSigner.address }), data: wdData
  })
]);
console.log('3. withdraw     ', wdTx.signature);
