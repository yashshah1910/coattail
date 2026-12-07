/**
 * Checks that a public post on X or Telegram, made by the account in the caller's profile, contains
 * the vault's address. Only fixed public endpoints are fetched (X's oEmbed and Telegram's post
 * embed), built from a parsed handle and post id, never from a raw user-supplied URL.
 */

export type ProofCheck = { ok: true; proofUrl: string } | { ok: false; reason: string };

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { "user-agent": "Coattail-verifier" }, redirect: "follow" });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

/** https://x.com/<handle>/status/<id> (or twitter.com). */
export function parseXPost(url: string): { handle: string; id: string } | null {
  const m = url.trim().match(/^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\/(\d{5,25})(?:[/?#].*)?$/);
  return m ? { handle: m[1], id: m[2] } : null;
}

/** https://t.me/<channel>/<id>. */
export function parseTelegramPost(url: string): { channel: string; id: string } | null {
  const m = url.trim().match(/^https:\/\/t\.me\/([A-Za-z0-9_]{5,32})\/(\d{1,12})(?:[/?#].*)?$/);
  return m ? { channel: m[1], id: m[2] } : null;
}

export async function checkXProof(url: string, handle: string, vault: string): Promise<ProofCheck> {
  const post = parseXPost(url);
  if (!post) return { ok: false, reason: "Paste the link to a post, like https://x.com/yourname/status/123…" };
  if (post.handle.toLowerCase() !== handle.toLowerCase()) return { ok: false, reason: `That post is by @${post.handle}, not @${handle}.` };
  const canonical = `https://x.com/${post.handle}/status/${post.id}`;
  const body = await fetchText(`https://publish.twitter.com/oembed?omit_script=true&url=${encodeURIComponent(canonical)}`);
  if (!body) return { ok: false, reason: "Couldn't load that post from X. Check it's public and try again." };
  let data: { author_url?: string; html?: string };
  try {
    data = JSON.parse(body);
  } catch {
    return { ok: false, reason: "X returned something unexpected. Try again." };
  }
  const author = (data.author_url ?? "").split("/").pop()?.toLowerCase();
  if (author !== handle.toLowerCase()) return { ok: false, reason: `X says that post is by @${author ?? "someone else"}.` };
  if (!(data.html ?? "").includes(vault)) return { ok: false, reason: "The post doesn't contain this vault's address." };
  return { ok: true, proofUrl: canonical };
}

export async function checkTelegramProof(url: string, channel: string, vault: string): Promise<ProofCheck> {
  const post = parseTelegramPost(url);
  if (!post) return { ok: false, reason: "Paste the link to a channel post, like https://t.me/yourchannel/42" };
  if (post.channel.toLowerCase() !== channel.toLowerCase()) return { ok: false, reason: `That post is in @${post.channel}, not @${channel}.` };
  const canonical = `https://t.me/${post.channel}/${post.id}`;
  const html = await fetchText(`${canonical}?embed=1`);
  if (!html) return { ok: false, reason: "Couldn't load that post from Telegram. Check the channel is public." };
  if (!html.includes(vault)) return { ok: false, reason: "The post doesn't contain this vault's address." };
  return { ok: true, proofUrl: canonical };
}
