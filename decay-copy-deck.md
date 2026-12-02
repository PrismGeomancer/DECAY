# DECAY — copy deck

Ticker: **$DECAY** (spelled exactly like this everywhere).
One-liner: **Snipers decay. Holders collect.**
Hook: **The snipers pay the holders.**
Comparison line: **Pump.fun taxes block 0 and keeps it. DECAY feeds it back to the coin.**

Every number below comes from `CONFIG` (see the Claude Code prompt). If a number changes in `CONFIG`, it changes everywhere. Numbers in `{braces}` are rendered from `CONFIG`.

---

## 1. Meta

- `<title>`: `DECAY — Snipers decay. Holders collect`
- `description`: `A Solana launchpad where the first 3 seconds of every coin cost 90%. What snipers pay breaks down into the coin: half buys back the dump, half is paid to real holders in SOL.`
- `og:title`: `DECAY — Snipers decay. Holders collect`
- `og:description`: `The snipers pay the holders.`
- Template comment block at the top of the file: replace the Myriad header with the DECAY map (keep the MAP / ADAPTING structure, update names).

## 2. Header (nav)

- Brand aria-label: `DECAY home`
- Brand word: `DECAY<sup>PAD</sup>`
- Launch button (`.launch`): `Launch a coin` → links to `#launch`

## 3. HUD (bottom-right of the visual)

Three stats per slot. Labels and units now come from each slot (see section 5). Template labels `Nodes / Sync / Latency` are replaced per slot; the elements stay.

## 4. Status bar

- Left (`.sb-online`): `<b>{snipersTaxed}</b> sniper wallets taxed` — live count from the ledger.
  - Before the first launch: `<b>0</b> sniper wallets taxed · the first toll opens at the first launch`
- Right: `<b>01</b> / 05` (unchanged)
- Arrow aria-labels: `Previous step` / `Next step`

## 5. The five slots (`AGENTS` array, same order, same fields)

Rendered fields: `name`, `role` / `topo` (brief header), `tagline`, `desc`, `stats` (+ new `statLabels`, `statUnits`), `abilities` (Q E C X, X = ULT).
Kept but unrendered fields: `cls`, `model` — fill them anyway.
Themes: **keep the template's five themes in the same order** (green, violet, amber, cyan, pink). Step 01 is acid lime, the DECAY brand colour (it replaces the template green).
CTA (`#deployLabel`): `Launch a coin` on every slot. Spec link: `Read the rules` → `#rules`.

### 01 · SNIPE (shape: icosahedron, theme lime)
- role: `Block 0` · topo: `First {window} seconds` · cls: `Toll` · model: `Fee · {toll}%`
- tagline: `The first three seconds cost 90%.`
- desc: `Every coin on DECAY opens with a toll. Any buy or sell in the first 3 seconds pays 90%, the creator's wallet included. No person clicks that fast. Bots do, and bots pay.`
- stats: `3 / 90 / 0` · labels: `Window / Toll / Exempt` · units: `s / % / —`
- Q `filter` **Toll Gate** — `Every trade in the first 3 seconds pays 90%, buy or sell.`
- E `target` **No Pass** — `The creator wallet pays the same toll. Nobody is exempt.`
- C `eye` **Bot Window** — `Three seconds: too fast for a person, just right for a bot.`
- X `bolt` **Block 0** (ULT) — `Pump.fun taxes block 0 and keeps it. DECAY feeds it back to the coin.`

### 02 · CLIFF (shape: sphere with rings, theme violet)
- role: `Cliff` · topo: `90% → 1% at 3 s` · cls: `Schedule` · model: `Fee · {baseFee}%`
- tagline: `Three seconds later, it is 1%.`
- desc: `The toll is one cliff, not a slope. At second 3 the fee drops from 90% to 1% and stays there. Anyone buying after the window pays what they would pay on any launchpad.`
- stats: `90 / 1 / 3` · labels: `Before / After / At` · units: `% / % / s`
- Q `pulse` **Drop** — `At second 3 the fee falls from 90% straight to 1%.`
- E `wave` **Base 1%** — `After the window every buy and sell pays 1%.`
- C `layers` **Clock** — `Every coin page shows its toll clock, live from launch.`
- X `loop` **Locked** (ULT) — `The schedule is set in the pool at launch. Nobody can change it.`

### 03 · VAULT (shape: trefoil knot, theme amber)
- role: `Split` · topo: `20 / 40 / 40` · cls: `Reserve` · model: `Creator · 0%`
- tagline: `The toll stays in the coin.`
- desc: `Pump.fun sends its block-0 fee to $PUMP. DECAY keeps every fee with the coin that paid it: 20% to Meteora, 40% to the coin's dump reserve and 40% to its holders.`
  - Note: `$PUMP` here is the pump.fun token, not our ticker. Keep the sentence exactly.
- stats: `20 / 40 / 40` · labels: `Meteora / Reserve / Holders` · units: `% / % / %`
- Q `cube` **Meteora 20%** — `Meteora's bonding-curve protocol takes 20% of every fee.`
- E `lock` **Reserve 40%** — `Half of the rest goes to the coin's own dump reserve.`
- C `merge` **Holders 40%** — `The other half is paid in SOL to the coin's real holders.`
- X `shield` **Zero Cut** (ULT) — `0% to the creator. 0% to DECAY. The fee does two jobs.`

### 04 · DUMP (shape: double helix, theme cyan)
- role: `Trigger` · topo: `30% under 24h high` · cls: `Buyback` · model: `Spend · {spend}%`
- tagline: `The sniper pays for his own dump.`
- desc: `Snipers buy in the window to sell into you. When a coin falls 30% under its 24h high, its reserve buys the dump through Jupiter and burns it, at most once an hour.`
- stats: `30 / 20 / 60` · labels: `Trigger / Spend / Cooldown` · units: `% / % / min`
- Q `radar` **Watch** — `DECAY reads every coin's price against its 24h high.`
- E `target` **Arm** — `30% under its high, a coin's reserve is armed.`
- C `scale` **Spend** — `Each buyback spends up to 20% of that coin's reserve.`
- X `spark` **Burn** (ULT) — `Bought and burned in one transaction, with a memo naming the coin.`

### 05 · PAYOUT (shape: crumbling cube, theme pink)
- role: `Payout` · topo: `Every 6 hours` · cls: `Holders` · model: `Paid in SOL`
- tagline: `The snipers pay the holders.`
- desc: `Every 6 hours the holder share is paid in SOL to wallets that bought after the window and still hold, by balance. Every toll, buyback and payout is one Solana transaction.`
- stats: `40 / 6 / 0` · labels: `Holders / Round / Creator` · units: `% / h / %`
- Q `fork` **Split** — `Every 6 hours the holder share is paid out in SOL.`
- E `filter` **Real Holders** — `Only wallets whose first buy came after the window count.`
- C `eye` **Sniper Wall** — `Every wallet that paid the toll is listed, with what it paid.`
- X `orbit` **Decay** (ULT) — `The snipers pay the holders. Every payout links to Solscan.`

## 6. Live bar (new, directly under the hero)

Five cells, mono labels, display-font values:
- `Newest coin` → `$TICKER · toll {open|closed}` (toll shows a live 3-second countdown when open)
- `In reserves` → `{n} SOL`
- `Paid to holders` → `{n} SOL`
- `Snipers paid` → `{n} SOL`
- `Next payout` → `{hh:mm:ss}`
- Pre-launch state for every cell: `—` and one line under the bar: `Nothing has launched yet. The first toll opens at the first launch.`

## 7. Block 0, two ways (new, `#compare`)

Heading: `Block 0, *two ways*.` (italic accent on "two ways")
Lede: `On December 4 pump.fun starts charging a fee on trades in the block a coin is created. Good idea. Look where the money goes.`

Two columns, same rows:

| Row | pump.fun Block0 fee | DECAY toll |
|---|---|---|
| When | `Trades in the creation block` | `The first 3 seconds` |
| Rate | `{PUMP_BLOCK0_RATE or "Set by pump.fun"}` | `90%` |
| Creator wallet | `Exempt` | `Pays the toll` |
| Where it goes | `Half to PUMP buybacks, half to pump.fun's products` | `40% to the coin's reserve, 40% to its holders, 20% to Meteora` |
| Back to the coin | `No` | `All of it except Meteora's 20%` |

Footnote (small, linked): `pump.fun figures from its December 4 announcement as reported. DECAY figures are the pool settings every coin launches with.` + source links in `CONFIG.sources`.

## 8. How it works (new, `#how`, three cards + timeline bar)

Heading: `Three seconds. *Then it decayes.*`
Timeline bar labels: `0 s` · `3 s` · `every hour` · `every 6 h`

1. **Launch** — `Name it, pick a ticker and an image, sign once. The coin goes live on Meteora's bonding curve with the toll written into the pool.`
2. **The window** — `For 3 seconds every buy and sell pays 90%. Then the fee is 1% for good. Your own first buy counts too, so skip it or wait the 3 seconds.`
3. **The decay** — `Every fee breaks down inside the coin that paid it. Half buys back the dump when the coin falls 30% under its high. Half is paid in SOL to real holders every 6 hours.`

## 9. Rules nobody can change (new, `#rules`, grid of big numbers)

Heading: `Rules *nobody* can change.`
Cards (big value / label / one line):
- `3 s` — `Toll window` — `Starts the second trading opens.`
- `90%` — `Toll` — `On every buy and sell in the window.`
- `1%` — `Fee after` — `For the rest of the curve.`
- `0` — `Exempt wallets` — `The creator pays like everyone else.`
- `0%` — `To the creator` — `No creator cut on any coin.`
- `0%` — `To DECAY` — `The platform takes nothing.`
- `30%` — `Buyback trigger` — `Under the coin's 24h high.`
- `20%` — `Per buyback` — `Of that coin's reserve, at most once an hour.`
- `6 h` — `Payout round` — `SOL to holders who came after the window.`
Black card: **No other button.** `Fees can only go to the coin's reserve or its holders. There is no transfer to the creator and no switch to turn the toll off.`

## 10. Coins (new, `#coins`)

Heading: `Coins on *DECAY*.`
Columns: `Coin` · `Market cap` · `Under 24h high` · `Reserve` · `Paid to holders` · `Toll` (`open 2.4 s` / `closed`) · `Status` (`armed` / `calm`)
Row link: coin page (`#coin/<mint>`).
Empty state: `No coins yet. Launch the first one and its toll opens the second it goes live.`
Loading: `Reading the chain…`
Error: `Couldn't reach the price feed. The ledger below is still on chain.`

### Coin page (`#coin/<mint>`)
- Header: `$TICKER` + name + copyable mint (`Copy`, toast `Mint copied`)
- Cells: `Toll paid` · `Reserve` · `Paid to holders` · `Bought back & burned` · `Under 24h high` · `Next payout`
- Chart caption: `24h high and the 30% trigger line. Dots mark buybacks.`
- Wall excerpt: `Who paid the toll on $TICKER`
- Buttons: `Trade on Jupiter` · `View on Solscan`

## 11. Launch (new, `#launch`)

Heading: `Launch a coin. *The toll comes with it.*`
Fields: `Name` · `Ticker` (placeholder `DECAY` — no `$`, uppercase, 2–10 chars) · `Image` (upload or URL) · `Description (optional)` · `First buy in SOL (optional)`
Warning under first buy (always visible): `Your first buy is inside the window and pays the 90% toll. Leave it at 0 and buy after 3 seconds if you want to pay 1%.`
Fixed rows (read-only, from CONFIG): `Toll: 90% for 3 s` · `Then: 1%` · `Split: 20% Meteora · 40% reserve · 40% holders` · `Creator cut: 0%`
Cost line: `Costs network fees and rent, about {launchCostSol} SOL, plus any first buy. No launch fee.`
Button: `Connect wallet` → `Sign & launch`
States:
- signing: `Waiting for your wallet…`
- sent: `Launching $TICKER…`
- done: `$TICKER is live. Its toll closes in 3 seconds.` + `Open coin page`
- rejected: `Signature cancelled. Nothing was sent.`
- error: `Launch failed: {message}. Nothing was charged except network fees, if any.`
- not configured (no partner config in CONFIG): button disabled, text `Launches open soon.`

## 12. Sniper wall (new, `#wall`)

Heading: `The *sniper* wall.`
Lede: `Every wallet that traded in a toll window, what it paid, and the coin it paid into. All of it is on chain.`
Columns: `Wallet` (short, links Solscan) · `Coin` · `Toll paid` · `When` (`0.8 s after launch`) · `Tx`
Totals box: `Wallets taxed` · `Toll paid` · `Biggest single toll`
Empty: `The wall is empty. It fills the first time a bot tries.`
Share button per row: `Share` → copies `This wallet paid {n} SOL to snipe ${TICKER} on DECAY. The holders got it. {url}`

## 13. Decay ledger (new, `#ledger`)

Heading: `The *ledger*.`
Entry types and labels: `Toll` · `Buyback & burn` · `Payout` · `Claim`
Row: `{type} · $TICKER · {amount} SOL · {time ago} · Solscan ↗`
Memo format shown under heading (mono): `decay:buy:<mint>:<lamports>:<drawdown> · decay:pay:<mint>:<round>`
Totals box: `In reserves now` · `Paid to holders` · `Bought back & burned` · `Snipers paid`
Proof line: `Reserves add up to {sum} SOL. The reserve wallet holds {balance} SOL plus {unclaimed} SOL of unclaimed pool fees.` (live)
Empty: `No entries yet. The first one is written at the first launch.`

## 14. FAQ (new, `#faq`)

- **Does this stop sniping?** `No. Nothing stops it. Pump.fun says the same about its own fee. DECAY makes snipers pay 90% for the window, and what they pay breaks down inside the coin.`
- **Why 3 seconds?** `It is too short for a person to click and confirm, and long enough to cover the first blocks where bots and bundles buy.`
- **Do I pay the toll if I launch?** `Only if you buy in the first 3 seconds. Your first buy in the launch transaction is inside the window.`
- **Who counts as a holder?** `A wallet whose first buy came after the window and that still holds at least {minHold} tokens when the round runs.`
- **Who pays the network fees for payouts?** `They come out of the holder share of that round.`
- **What if nobody qualifies in a round?** `The holder share waits for the next round.`
- **What happens at graduation?** `The coin moves to a Meteora pool. Its fees keep feeding the same reserve and holder share.`
- **Where does DECAY make money?** `It doesn't, from fees. 0% of every fee goes to DECAY.`
- **Is $DECAY launched with the same rules?** `{TOKEN_STATUS}` (config text; empty → question hidden)

## 15. Footer

- Giant wordmark: `DECAY`
- Line: `Snipers decay. Holders collect.`
- Links (config, hidden when empty): `X` · `Telegram` · `Contract` · `Repo`
- Risk line: `Not financial advice. Meme coins can lose all their value. Verify the contract on the official X before you buy.`
- Small print: `Fees, splits and timings are set in each coin's pool at launch and read from chain. pump.fun is a separate platform; its Block0 fee details are as publicly announced.`

## 16. Toasts

- `Mint copied` · `Link copied` · `Wallet connected` · `Wallet disconnected` · `Ledger updated` · `Toll closed on $TICKER`
