"use client";

import { useConnection } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { IS_MAINNET } from "@/config";
import { reportNewEvents } from "@/lib/alertsClient";
import { fetchVaultEvents, type EventRecord } from "@/lib/events";
import { fetchLiveState, type LiveState } from "@/lib/phoenix";
import { loadMarket } from "@/lib/markets";
import { serverNowSeconds } from "@/lib/clock";
import { sandboxChainTime } from "@/lib/sandboxClient";
import { SNAPSHOT } from "@/lib/snapshot";
import { fetchVault, type Vault } from "@/lib/vault";

export type VaultData = {
  address: PublicKey | null;
  vault: Vault | null;
  live: LiveState | null;
  events: EventRecord[];
  loading: boolean;
  error: string | null;
  eventsError: string | null;
  /** True once the first event fetch has finished, so empty history isn't shown while it loads. */
  eventsLoaded: boolean;
  refresh: () => void;
};

export function parseAddress(s: string): PublicKey | null {
  try {
    return new PublicKey(s);
  } catch {
    return null;
  }
}

/** Vault account, live Phoenix-derived NAV, and recent events for one vault. */
export function useVaultData(addressStr: string, opts: { events?: boolean } = {}): VaultData {
  const { connection } = useConnection();
  const address = useMemo(() => parseAddress(addressStr), [addressStr]);
  const wantEvents = opts.events !== false;
  const [vault, setVault] = useState<Vault | null>(null);
  const [live, setLive] = useState<LiveState | null>(null);
  const [events, setEvents] = useState<EventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [eventsLoaded, setEventsLoaded] = useState(false);
  const [tick, setTick] = useState(0);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let cancelled = false;
    if (!address) return;
    (async () => {
      try {
        const v = await fetchVault(connection, address);
        if (v) await loadMarket(connection, v.phoenix.market);
        if (cancelled) return;
        if (!v) {
          // Don't keep showing a previous vault when the address changes to one that isn't a vault.
          setVault(null);
          setLive(null);
          setError("No Coattail vault exists at this address on the connected cluster.");
          setLoading(false);
          return;
        }
        setVault(v);
        setError(null);
        const l = await fetchLiveState(connection, v);
        if (!cancelled) setLive(l);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
      if (!wantEvents) return;
      try {
        const ev = await fetchVaultEvents(connection, address);
        if (!cancelled) {
          if (IS_MAINNET) reportNewEvents(address.toBase58(), ev);
          setEvents(ev);
          setEventsError(null);
        }
      } catch (e) {
        if (!cancelled) setEventsError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setEventsLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connection, address, tick, wantEvents]);

  // Light polling keeps NAV and status current without a websocket. In the hosted sandbox, a
  // transaction sent from another tab (the caller's, say) refreshes this one right away.
  useEffect(() => {
    const id = setInterval(refresh, 30_000);
    window.addEventListener("coattail-sandbox", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      clearInterval(id);
      window.removeEventListener("coattail-sandbox", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [refresh]);

  if (!address) {
    return { address, vault: null, live: null, events: [], loading: false, error: "That is not a valid vault address.", eventsError: null, eventsLoaded: true, refresh };
  }
  return { address, vault, live, events, loading, error, eventsError, eventsLoaded, refresh };
}

/** Current unix time in seconds, updated every second. In the hosted sandbox, its chain clock. */
const readNow = () => (SNAPSHOT ? sandboxChainTime() : Math.floor(Date.now() / 1000));

const subscribeNow = (tick: () => void) => {
  const id = setInterval(tick, 1000);
  return () => clearInterval(id);
};

/** Hydrates with the time the server rendered, then follows the browser's clock (or sandbox session). */
export function useNow(): number {
  return useSyncExternalStore(subscribeNow, readNow, serverNowSeconds);
}
