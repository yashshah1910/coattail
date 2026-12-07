"use client";

import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import Link from "next/link";
import { useEffect, useState } from "react";

import { CREATE_DEFAULTS, marketLabel } from "@/config";
import { createVaultIx, findTraderAccount, findVaultAddress } from "@/lib/coattail";
import { formatDuration } from "@/lib/format";
import { explainError, sendAndConfirm } from "@/lib/tx";
import { fetchAllVaults, mandateProblems, type Mandate, type PhoenixConfig } from "@/lib/vault";
import { TermSheetPreview } from "./TermSheetPreview";
import { Button, Field, Panel, TxNotice, inputClass, type TxState } from "./ui";

type Accounts = typeof CREATE_DEFAULTS;

const ACCOUNT_FIELDS: { key: keyof Accounts; label: string; hint?: string }[] = [
  { key: "usdcMint", label: "USDC mint", hint: "The collateral followers deposit." },
  { key: "market", label: "Market (orderbook)", hint: "The one Phoenix market this vault may trade." },
  { key: "spline", label: "Market spline collection" },
  { key: "assetId", label: "Phoenix asset id", hint: "A whole number." },
  { key: "perpAssetMap", label: "Perp asset map" },
  { key: "globalVault", label: "Phoenix global vault" },
  { key: "withdrawQueue", label: "Phoenix withdraw queue" },
  { key: "emberState", label: "Ember state" },
  { key: "emberVault", label: "Ember vault" },
  { key: "phusdMint", label: "PhUSD mint", hint: "Phoenix collateral mint." },
];

function toKey(s: string): PublicKey | null {
  try {
    return new PublicKey(s.trim());
  } catch {
    return null;
  }
}

export function CreateVaultForm() {
  const { connection } = useConnection();
  const wallet = useWallet();
  const [leverage, setLeverage] = useState("3");
  const [band, setBand] = useState("1");
  const [stake, setStake] = useState("10");
  const [fee, setFee] = useState("20");
  const [noticeHours, setNoticeHours] = useState("24");
  const [vaultId, setVaultId] = useState("1");
  const [accounts, setAccounts] = useState<Accounts>(CREATE_DEFAULTS);
  const [copyNote, setCopyNote] = useState<string | null>(null);
  const [tx, setTx] = useState<TxState>({ kind: "idle" });
  const [created, setCreated] = useState<{ vault: PublicKey; trader: PublicKey } | null>(null);

  const mandate: Mandate = {
    maxLeverageBps: Math.round(Number(leverage) * 10_000),
    priceBandBps: Math.round(Number(band) * 100),
    minCallerStakeBps: Math.round(Number(stake) * 100),
    profitShareBps: Math.round(Number(fee) * 100),
    callerNoticeSecs: BigInt(Math.round(Number(noticeHours) * 3600) || 0),
  };
  const mandateErrors = mandateProblems(mandate);
  const badAccounts = ACCOUNT_FIELDS.filter((f) =>
    f.key === "assetId" ? !/^\d+$/.test(accounts.assetId.trim()) : !toKey(accounts[f.key]),
  );
  const idOk = /^\d+$/.test(vaultId.trim());
  const capacityX = mandate.minCallerStakeBps > 0 ? 10_000 / mandate.minCallerStakeBps : 0;

  async function copyFromExisting() {
    setCopyNote("Looking for an existing vault…");
    try {
      const vaults = await fetchAllVaults(connection);
      const v = vaults[0];
      if (!v) {
        setCopyNote("No vaults on this cluster to copy from. Fill the accounts in by hand.");
        return;
      }
      setAccounts({
        usdcMint: v.usdcMint.toBase58(),
        market: v.phoenix.market.toBase58(),
        spline: v.phoenix.spline.toBase58(),
        assetId: String(v.phoenix.assetId),
        perpAssetMap: v.phoenix.perpAssetMap.toBase58(),
        globalVault: v.phoenix.globalVault.toBase58(),
        withdrawQueue: v.phoenix.withdrawQueue.toBase58(),
        emberState: v.phoenix.emberState.toBase58(),
        emberVault: v.phoenix.emberVault.toBase58(),
        phusdMint: v.phoenix.phusdMint.toBase58(),
      });
      setCopyNote("Copied the Phoenix accounts from an existing vault. Check the market before creating.");
    } catch (e) {
      setCopyNote(explainError(e));
    }
  }

  async function pickFreeId() {
    if (!wallet.publicKey) return;
    for (let id = 1n; id < 64n; id++) {
      const info = await connection.getAccountInfo(findVaultAddress(wallet.publicKey, id));
      if (!info) {
        setVaultId(id.toString());
        return;
      }
    }
  }

  // Start from an id this wallet hasn't used, so a second vault doesn't fail on "already exists".
  const callerKey = wallet.publicKey?.toBase58();
  useEffect(() => {
    if (!callerKey) return;
    const owner = new PublicKey(callerKey);
    let alive = true;
    (async () => {
      for (let id = 1n; id < 64n && alive; id++) {
        let info;
        try {
          info = await connection.getAccountInfo(findVaultAddress(owner, id));
        } catch {
          return; // Can't tell which ids are free; leave the field as it is.
        }
        if (!info) {
          if (alive) setVaultId(id.toString());
          return;
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [callerKey, connection]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!wallet.publicKey || mandateErrors.length || badAccounts.length || !idOk) return;
    const a = accounts;
    const config: PhoenixConfig = {
      market: toKey(a.market)!,
      spline: toKey(a.spline)!,
      assetId: Number(a.assetId),
      perpAssetMap: toKey(a.perpAssetMap)!,
      globalVault: toKey(a.globalVault)!,
      withdrawQueue: toKey(a.withdrawQueue)!,
      emberState: toKey(a.emberState)!,
      emberVault: toKey(a.emberVault)!,
      phusdMint: toKey(a.phusdMint)!,
    };
    const id = BigInt(vaultId.trim());
    setTx({ kind: "pending", message: "Approve the transaction in your wallet." });
    try {
      const vault = findVaultAddress(wallet.publicKey, id);
      if (await connection.getAccountInfo(vault)) {
        setTx({ kind: "error", message: `You already have a vault with id ${id}. Pick another id.` });
        return;
      }
      const signature = await sendAndConfirm(connection, wallet, [
        createVaultIx({ caller: wallet.publicKey, vaultId: id, usdcMint: toKey(a.usdcMint)!, mandate, config }),
      ]);
      setCreated({ vault, trader: findTraderAccount(vault) });
      setTx({ kind: "done", message: "Vault created.", signature });
    } catch (err) {
      setTx({ kind: "error", message: explainError(err) });
    }
  }

  if (created) return <NextSteps vault={created.vault} trader={created.trader} tx={tx} />;

  return (
    <div className="pt-6 sm:pt-10">
      <h1 className="text-3xl font-semibold sm:text-4xl">Create a vault</h1>
      <p className="mt-3 max-w-[62ch] leading-relaxed text-ink-2">
        You set the rules once. After this transaction nobody can change them, including you. Followers will see every
        rule on the vault page before they deposit.
      </p>

      <form onSubmit={submit} className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="space-y-6">
          <Panel title="Mandate" description="The limits the program enforces on every trade and withdrawal.">
            <div className="grid gap-5 sm:grid-cols-2">
              <NumberField label="Max leverage" suffix="x" value={leverage} onChange={setLeverage} hint="Position value / vault equity. 1x to 10x." />
              <NumberField label="Price band" suffix="%" value={band} onChange={setBand} hint="Max distance of a limit price from the mark. Up to 1%." />
              <NumberField
                label="Minimum caller stake"
                suffix="%"
                value={stake}
                onChange={setStake}
                hint={capacityX ? `The vault can hold up to ${capacityX.toFixed(capacityX % 1 ? 1 : 0)}x your stake.` : "5% to 50%."}
              />
              <NumberField label="Profit share" suffix="%" value={fee} onChange={setFee} hint="Your cut of gains above the high-water mark. Up to 50%." />
              <NumberField
                label="Exit notice"
                suffix="hours"
                value={noticeHours}
                onChange={setNoticeHours}
                hint={Number(noticeHours) > 0 ? `${formatDuration(Number(noticeHours) * 3600)} between announcing an exit and withdrawing.` : "At least 24 hours."}
              />
              <Field
                label="Vault id"
                hint={
                  <>
                    Lets one caller run several vaults.{" "}
                    {wallet.publicKey ? (
                      <button type="button" className="font-medium text-accent-strong underline underline-offset-2" onClick={pickFreeId}>
                        Find a free id
                      </button>
                    ) : null}
                  </>
                }
                error={idOk ? null : "Use a whole number."}
              >
                {(id, d) => (
                  <input id={id} aria-describedby={d} inputMode="numeric" className={inputClass} value={vaultId} onChange={(e) => setVaultId(e.target.value)} />
                )}
              </Field>
            </div>
            {mandateErrors.length ? (
              <ul role="alert" className="mt-5 list-disc space-y-1 pl-5 text-sm text-loss">
                {mandateErrors.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            ) : null}
          </Panel>

          <Panel title="Market" description="The one market this vault may ever trade. Fixed forever, like the rules.">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-sunken px-4 py-3">
              <div>
                <p className="font-semibold">{marketLabel(toKey(accounts.market) ?? PublicKey.default)} on Phoenix</p>
                <p className="mt-0.5 text-sm text-ink-2">Perpetual futures, settled in USDC. Followers deposit USDC.</p>
              </div>
              {badAccounts.length ? (
                <span className="text-sm text-loss">Check the account addresses below</span>
              ) : (
                <span className="text-sm text-gain">Ready</span>
              )}
            </div>
            <details className="group mt-4" open={badAccounts.length > 0 || undefined}>
              <summary className="cursor-pointer text-sm font-medium text-ink-2 hover:text-ink">
                Phoenix account addresses{" "}
                <span className="font-normal">(filled in for this market; change only for a different deployment)</span>
              </summary>
              <div className="mt-4">
                <div className="mb-4">
                  <Button type="button" variant="secondary" onClick={copyFromExisting}>
                    Copy from an existing vault
                  </Button>
                </div>
            {copyNote ? (
              <p role="status" className="mb-4 rounded-md bg-sunken px-3 py-2 text-sm text-ink-2">
                {copyNote}
              </p>
            ) : null}
            <div className="grid gap-5 sm:grid-cols-2">
              {ACCOUNT_FIELDS.map((f) => {
                const v = accounts[f.key];
                const bad = v.trim() !== "" && badAccounts.includes(f);
                return (
                  <Field key={f.key} label={f.label} hint={f.hint} error={bad ? (f.key === "assetId" ? "Use a whole number." : "Not a valid address.") : null}>
                    {(id, d) => (
                      <input
                        id={id}
                        aria-describedby={d}
                        aria-invalid={bad || undefined}
                        autoComplete="off"
                        spellCheck={false}
                        className={`${inputClass} text-sm`}
                        value={v}
                        onChange={(e) => setAccounts({ ...accounts, [f.key]: e.target.value })}
                      />
                    )}
                  </Field>
                );
              })}
            </div>
              </div>
            </details>
          </Panel>
        </div>

        <aside className="space-y-6 lg:sticky lg:top-20">
          <TermSheetPreview mandate={mandate} market={marketLabel(toKey(accounts.market) ?? PublicKey.default)} />
          <Panel title="Before you create">
            <ol className="space-y-3 text-sm leading-relaxed text-ink-2">
              <li>
                <span className="font-medium text-ink">1. Create the vault.</span> This transaction sets the rules and
                makes the vault&rsquo;s share mint and token accounts.
              </li>
              <li>
                <span className="font-medium text-ink">2. Onboard with Phoenix.</span> The vault trades from its own
                Phoenix trader account, which Phoenix has to register and enable. The vault never signs there, so
                onboarding gives nobody control of its funds.
              </li>
              <li>
                <span className="font-medium text-ink">3. Add your stake.</span> Followers can deposit only after you
                do, up to the capacity your stake allows.
              </li>
            </ol>
            {wallet.publicKey ? (
              <Button
                type="submit"
                size="lg"
                className="mt-5 w-full"
                busy={tx.kind === "pending"}
                disabled={mandateErrors.length > 0 || badAccounts.length > 0 || !idOk}
              >
                Create vault
              </Button>
            ) : (
              <p className="mt-5 rounded-md bg-sunken px-3 py-2.5 text-sm text-ink-2">Connect the wallet you will trade from.</p>
            )}
            {badAccounts.length && wallet.publicKey ? (
              <p className="mt-3 text-sm text-ink-2">Fill in all Phoenix accounts to continue.</p>
            ) : null}
            <TxNotice state={tx} />
          </Panel>
        </aside>
      </form>
    </div>
  );
}

function NumberField({
  label,
  suffix,
  value,
  onChange,
  hint,
}: {
  label: string;
  suffix: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
}) {
  return (
    <Field label={label} hint={hint} suffix={suffix}>
      {(id, d) => (
        <input
          id={id}
          aria-describedby={d}
          inputMode="decimal"
          autoComplete="off"
          className={`${inputClass} pr-16`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

function NextSteps({ vault, trader, tx }: { vault: PublicKey; trader: PublicKey; tx: TxState }) {
  return (
    <div className="max-w-2xl pt-6 sm:pt-10">
      <h1 className="text-3xl font-semibold sm:text-4xl">Vault created</h1>
      <TxNotice state={tx} />
      <ol className="mt-8 space-y-6">
        <li className="rounded-lg border border-line bg-surface p-5">
          <p className="font-semibold">Onboard the vault&rsquo;s trader account with Phoenix</p>
          <p className="mt-1 text-sm leading-relaxed text-ink-2">
            Ask Phoenix to register and enable this trader account. Its authority is the vault program address, so no
            person can sign for it.
          </p>
          <p className="mt-3 break-all rounded-md bg-sunken px-3 py-2 text-sm tabular">{trader.toBase58()}</p>
        </li>
        <li className="rounded-lg border border-line bg-surface p-5">
          <p className="font-semibold">Add your stake</p>
          <p className="mt-1 text-sm leading-relaxed text-ink-2">
            Once onboarding is done, deposit your own USDC from the caller console. That opens the vault to followers.
          </p>
          <Link
            href={`/vault/${vault.toBase58()}/caller`}
            className="mt-3 inline-flex h-10 items-center rounded-md bg-accent-fill px-4 text-sm font-medium text-on-accent hover:bg-accent-fill-hover"
          >
            Open the caller console
          </Link>
        </li>
      </ol>
      <p className="mt-6 text-sm text-ink-2">
        Vault address <span className="break-all tabular text-ink">{vault.toBase58()}</span>.{" "}
        <Link className="underline underline-offset-2" href={`/vault/${vault.toBase58()}`}>
          View the vault page
        </Link>
      </p>
    </div>
  );
}
