/**
 * Where callers already are: a group chat. A Coattail vault link unfurls into a Solana Action card
 * with deposit buttons (see /api/actions/follow). This is a generic chat mock, not any one app.
 */
export function FollowLinkPreview() {
  return (
    <section aria-labelledby="follow-title" className="mt-24 grid gap-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-center lg:gap-16">
      <div>
        <h2 id="follow-title" className="text-3xl font-semibold sm:text-4xl">
          Followers join from the group chat.
        </h2>
        <p className="mt-4 text-[1.0625rem] leading-relaxed text-ink-2">
          Every vault has a follow link. Post it in Telegram, Discord or X, and wallets that support Solana Blinks
          show it as a card with the vault&rsquo;s rules and deposit buttons. One tap, one signature, and the follower
          is in the same position as the caller.
        </p>
        <ul className="mt-6 space-y-2 text-sm text-ink-2">
          <li className="flex gap-2">
            <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-accent" />
            The card shows the rules before anyone deposits.
          </li>
          <li className="flex gap-2">
            <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-accent" />
            The transaction is built for the follower&rsquo;s wallet; the program still enforces every rule.
          </li>
          <li className="flex gap-2">
            <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-accent" />
            Works with Phantom, Solflare and other wallets that support Blinks.
          </li>
        </ul>
      </div>

      <div className="rounded-lg border border-line bg-sunken p-4 sm:p-6" aria-label="Example of a follow link in a group chat">
        <div className="flex items-center justify-between border-b border-line pb-3 text-sm">
          <span className="font-medium text-ink">SOL swing calls</span>
          <span className="text-ink-3">1,284 members</span>
        </div>
        <div className="mt-4 space-y-4">
          <Message who="Rahul" role="caller" text="Moving the group to a Coattail vault. Same trades, but you get my exact fill and I can't touch your deposit." />
          <div className="ml-11 max-w-[24rem] overflow-hidden rounded-lg border border-line-strong bg-surface">
            <div className="relative flex h-28 items-center justify-center border-b border-line bg-paper">
              <svg aria-hidden viewBox="0 0 220 90" className="h-20 w-auto">
                <path d="M10 45h60" stroke="var(--accent)" strokeWidth="4" strokeLinecap="round" />
                <path d="M70 45c40 0 45-30 90-30" fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
                <path d="M70 45h90" fill="none" stroke="var(--accent)" strokeWidth="3.5" strokeLinecap="round" />
                <path d="M70 45c40 0 45 30 90 30" fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" />
                <text x="168" y="19" fontSize="10" fill="var(--ink-2)">Caller</text>
                <text x="168" y="49" fontSize="10" fill="var(--ink-2)">You</text>
                <text x="168" y="79" fontSize="10" fill="var(--ink-2)">Others</text>
              </svg>
            </div>
            <div className="p-4">
              <p className="text-xs text-ink-3">coattail.app</p>
              <p className="mt-1 font-semibold">Follow a SOL-PERP vault on Coattail</p>
              <p className="mt-1 text-sm leading-relaxed text-ink-2">
                Same fill as the caller. Max 3x leverage, ±1% price band, caller keeps at least 10%, 20% of gains
                above the high-water mark, 24 hours exit notice. Withdraw any time.
              </p>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {["50", "100", "250"].map((a) => (
                  <span key={a} className="rounded-md bg-accent py-2 text-center text-sm font-medium text-on-accent">
                    {a} USDC
                  </span>
                ))}
              </div>
              <div className="mt-2 flex gap-2">
                <span className="flex-1 rounded-md border border-line-strong bg-sunken px-3 py-2 text-sm text-ink-3">USDC amount</span>
                <span className="rounded-md border border-line-strong px-3 py-2 text-sm font-medium text-ink">Deposit</span>
              </div>
            </div>
          </div>
          <Message who="Mei" text="Deposited 100. Nice that the rules are right there." />
        </div>
      </div>
    </section>
  );
}

function Message({ who, role, text }: { who: string; role?: string; text: string }) {
  return (
    <div className="flex gap-3">
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-raised text-sm font-medium text-ink-2">
        {who[0]}
      </span>
      <div className="min-w-0">
        <p className="text-sm">
          <span className="font-medium text-ink">{who}</span>
          {role ? <span className="ml-2 text-xs text-accent-strong">{role}</span> : null}
        </p>
        <p className="mt-0.5 text-sm leading-relaxed text-ink-2">{text}</p>
      </div>
    </div>
  );
}
