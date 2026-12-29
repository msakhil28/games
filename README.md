# Card Room

An installable (PWA) app with 15 games to play alone against the computer or online with friends, each on their own phone.
Plain HTML/CSS/JS — no build step. Works offline once loaded (online rooms need a connection).
**Play it:** https://msakhil28.github.io/games/

| Game | Players online | On your own |
|---|---|---|
| Poker (Texas Hold'em) | 2–8 | 1–6 computers |
| Blackjack | 1–8 | against the dealer |
| Ludo | 2–4 (Teams with 2, two colours each, or with 4, 2 vs 2) | 1–3 computers, or 2–4 people on one phone |
| Mega Ludo | 2–8 | 1–7 computers |
| Business | 2–6 | 1–5 computers |
| Settlers | 2–6 | 1–5 computers |
| Tambola | 2–20 | 1–19 computers |
| Indian Rummy | 2–6 | 1–5 computers |
| Carrom | 2 or 4 | 1 or 3 computers |
| Sequence | 2, 3, 4 or 6 | 1, 2, 3 or 5 computers |
| Air Hockey | 2 or 4 | computer, or two on one screen |
| Foosball | 2 or 4 | computer, or two on one phone |
| Last Card | 2–8 | 1–7 computers |
| 8-Ball Pool | 2 or 4 | computer, or two on one phone |
| Mafia | 5–12 | 4–11 computers, or pass one phone round |

Online, computer players can fill empty seats in every game except Blackjack. The limits live in `GAME_LIMITS` in `mp-host.js`.

The look is warm and tactile: a cream or dark menu (Light / Dark / Auto), chunky buttons and a colour per game; the tables
themselves are always dark. Sounds are synthesized, and animations respect the system "reduce motion" setting.
Fonts are bundled in `fonts/` (Nunito, Inter and Cinzel, SIL OFL, plus the app's own computer-player icon).

## During a game
Everything sits in the header:
- **Pause or ☰:** one button for the whole game menu. It is a pause sign in solo Air Hockey, Foosball, Mafia and Tambola and ☰ elsewhere.
  (Poker and Blackjack played alone don't need one.) Alone it leads back to the setup screen, where a saved game can be resumed; online it has the room, voice chat, pause (host) and leaving.
- **Pausing a room:** the host has a pause button next to the voice button. Every game stops at once, turn clocks and computer players too, and everyone sees that it is paused; Poker and Blackjack stop after the hand or round.
  It stays paused until the host resumes, even if the host's phone reloads the app.
- **💬 Messages** (rooms, in the lobby too): short texts between everyone in the room, watchers included. While it is closed, a new message shows for a few seconds where the room code is, and the button counts the unread ones.
  Everyone in the room can read them, including people who join later. They go from phone to phone through the host, who keeps the last 60 until the room closes; no other service sees them.
  In Mafia nobody can write at night, and players who are out or watching can't until the game ends. Someone whose app is older plays on without messages.
- **Game log, Rules, sound and ⚙ settings.** On narrow phones the sound switch moves into the game menu, and in a room's game so do the settings.
- **Your balance** (Poker and Blackjack played alone): tap the amount to add money, set or reset it. In Poker the same sheet sets how many computers play, their chips and what they re-buy with. The other games don't use this money, so they don't show it.
- **$ Buy-ins** (Poker and Blackjack rooms): who put in what, and where everyone stands. The host can give or take chips there.

## Run locally
    python3 -m http.server 8000   # then open http://localhost:8000

## Switching apps during an online game
Phones freeze a page while another app is in front. Coming back reconnects straight away and shows the current table; your seat is kept.
Someone whose connection drops gets 30 seconds to return before a move is made for them (8 seconds a turn if they stay away).
The host's phone runs the game: while the host is in another app everyone waits, and a turn that ran out meanwhile starts over.

## Install on your phone/desktop
The site deploys to GitHub Pages automatically on every push to `main` (`.github/workflows/pages.yml`).
One-time setup: repo **Settings → Pages → Source: GitHub Actions**. The app is then at
`https://<user>.github.io/<repo>/` — open it on your phone and use **Install app** / **Add to Home Screen**.

## Poker
Texas Hold'em. Alone you play 1–6 computers with $10 / $20 blinds and a bankroll that is kept between visits. In a room the host sets
the starting chips, the blinds and the pause between hands.

## Blackjack
Six-deck shoe, the dealer stands on all 17s and blackjack pays 3:2. Double, or split up to four hands.
Playing alone there are two side bets: **Perfect Pairs** and **21+3**.

## Ludo
Play online with friends (each on their own phone, via Play with friends → pick Ludo) or against computers.
Online, the board is turned on every phone so that your own house is nearest to you: at the bottom left here, at the bottom in Mega Ludo. With two colours in Teams, it is the first of them.
Seats can be left empty for 2–3 player games (with 2 players you sit diagonally opposite, red vs yellow). Ludo King-style rules: a 6 brings a token
out; 6, a capture or reaching home rolls again; three 6s in a row lose the turn; start and ★ squares are safe;
exact roll to finish; and (toggle) you must
capture at least once before your tokens may enter the home column. Games are saved and can be resumed.

**Teams** is red and yellow against green and blue, for two or four players. With two, each person has two colours; with four it is 2 vs 2 and
partners sit opposite each other (in a room, the 1st and 3rd in the player list against the 2nd and 4th). Choose it at the top of the setup
screen, where a computer is your partner in 2 vs 2, or under Format in the room settings (with 3 players the setting is ignored). Partner
colours never capture each other, and with "capture first" on, one capture unlocks home for both. Whoever is all home rolls for the partner
colour; the first side with all 8 tokens home wins.

**Pass & play** (on the setup screen) is for 2–4 people on one phone: type the names, choose who is a person, a computer or an empty seat, and play
1 colour each, 2 colours each or 2 vs 2. The board stays put and the game says whose turn it is. These games are saved and can be resumed too.

## Mega Ludo
Ludo for 2–8 players on a many-sided board with one full Ludo arm per player (the classic square board for up to four players). The rules are the same as Ludo's,
including the optional "capture before you go home". Choose 2, 3 or 4 tokens each: fewer makes a quicker game with a full table.

**Teams** is for 2, 4, 6 or 8 players: pick it under Format on the setup screen or in the room settings (with an odd number it is ignored). Partners sit
opposite each other (in a room, the first half of the player list faces the second half); two players have two colours each. Partners never capture each other, one capture unlocks home for both, and whoever is all home
rolls for their partner. The first side with all its tokens home wins; the others are placed by tokens home.

## Business
The Indian property-trading game for 2–6 players — online with friends (each on their own phone, via Play with
friends → pick Business) or against 1–5 computers. 36-square board of Indian
cities in 8 colour groups, plus Railways/Airways/Waterways/Roadways, Electric Co. and Water Works, Chance and
Community Chest, Income and Wealth Tax, and the Start, Jail, Club and Rest House corners. Buy property, collect rent,
build houses evenly and then a hotel on full colour sets, mortgage when short of cash.
**Player details:** tap any player card to see their cash, net worth, standing, status, position, sets, buildings and every property they own (with rent and mortgage state).

**Trading:** on your own turn (before or after your roll) tap 🤝 Trade, pick a player and offer property and/or cash for theirs.
The other player accepts or declines (computer players accept only fair deals; unanswered offers lapse after 45 s online).
Only bare property can be traded — sell any houses/hotels in that colour group first — and nobody can lend or borrow cash.
A mortgaged property can be traded; its new owner pays the bank 10% of the mortgage straight away and can lift the mortgage later.
These follow the standard property-trading rules of the Monopoly family; they are not checked against a published Indian Business rulebook. Doubles roll again (three
doubles = jail). Play until one player is left, or set a round limit and the richest player wins. Games are saved.

## Settlers (Catan-style)
Base-game rules on a random 19-tile island (6s and 8s never touch) with 9 harbours: snake-order setup, dice
production, robber on 7 (discard half above 7 cards, move robber, steal), roads/settlements/cities with the
distance rule and piece limits, development cards (Knight, Victory Point, Road Building, Year of Plenty,
Monopoly), Largest Army and Longest Road, bank 4:1 / harbour 3:1 and 2:1 trades and trade offers to other
players. 2–6 players. First to 10 points wins. Online with friends (hands stay private on each phone) or vs 1–5 computers.

**5–6 players (the 5-6 player extension):** with five or six players the game switches automatically to the larger
30-tile island (6 forest, 6 pasture, 6 fields, 5 hills, 5 mountains, 2 deserts; 28 number tokens; 11 harbours — 6 at
3:1 and one 2:1 per resource; 6s and 8s still never touch). Six colours, the same pieces per player (5 settlements,
4 cities, 15 roads), and the development deck grows to 34 cards (20 Knights, 5 Victory Points, 3 each of Road
Building, Year of Plenty and Monopoly). After every turn comes the **Special Building Phase**: every other player in
turn order may build roads, settlements and cities or buy a development card (no trading, no playing cards) and
taps **Skip** when done; players who cannot afford anything are passed over, computers build sensibly, and in online
rooms the turn timer applies. Rooms take up to 6 Settlers players (people and computers).
Deviations from the printed rules: the bank is never short of cards (resource supply is unlimited for every player
count, as in the 2–4 player game), the Special Building Phase is the standard version (not the paired-player turns),
a player who reaches 10 points during a Special Building Phase wins immediately, and the extension board's harbours
and terrain are laid out by the app (random terrain and tokens on a fixed 3-4-5-6-5-4-3 island), not the printed
frame pieces.

## Tambola (Housie)
Tickets of 3 rows × 9 columns with 15 numbers; the numbers 1–90 are called one at a time (optional spoken announcements).
Tap a number when it is called, or switch on auto-mark. Claim **Early Five**, the **Top / Middle / Bottom line** and the
**Full House** the moment your ticket qualifies — a wrong claim knocks you out of that prize, and claims made before the next
number is called share the prize. 1–3 tickets each, calling speed adjustable. Online (the host calls the numbers, each phone
holds its own tickets) with up to 20 players, or against 1–19 computers.

## Indian Rummy
13-card points rummy for 2–6 players with two decks and printed jokers plus a wild-joker rank cut at the start of each deal.
Draw from the stock or the open pile, then discard. **Declare** with two sequences (at least one pure, with no joker) and the rest
in sequences or sets. Select cards and **Group** them, or use **Auto-arrange**; the Declare button only lights up when your hand
really is a valid finish. Losers score their unmatched cards (max 80), a wrong declaration costs 80, dropping costs 20 / 40.
Play 1, 2, 3 or 5 deals — lowest total wins. Hands stay private on each phone online.

## Carrom
A full physics board: drag back from anywhere like a slingshot and let go to flick the striker, with an aim line and power meter,
and slide the striker along your baseline first. 2 players, or 4 as two partnerships. Pocket your own colour to keep your turn,
the queen (3 points) must be covered on the same or the next shot, a pocketed striker is a foul, and you clear all 9 coins
(queen settled first) to win. The computer tries many simulated shots (easy / medium / hard). Online, the host simulates each
shot and sends the recorded animation to every phone.

## Sequence
The board-and-card game: a 10×10 board shows every card except the Jacks twice, with four free ★ corners that count for everyone.
Play a card and put a chip of your colour on one of its two spaces, then draw. **Two-eyed Jacks** (♦ ♣) are wild — any empty space;
**one-eyed Jacks** (♠ ♥) remove an opponent chip that is not part of a finished sequence. A card whose two spaces are both taken is
*dead* and can be swapped (once per turn). Five in a row — across, down or diagonally — is a sequence; two sequences may share one chip.
2, 3, 4 or 6 players: 1 vs 1, three-way, 2 vs 2, 3 vs 3 or three pairs (partners sit alternately). Two teams need 2 sequences, three teams need 1.
Hand sizes follow the standard rules (7 / 6 / 6 / 5 cards). Tap a card to light up where it can go, then tap the space.
The computer players finish their own lines, block fours and use Jacks sparingly. Online, each phone only receives its own hand.

## Air Hockey
Real-time air hockey with touch, mouse or keyboard. Play the computer (easy / medium / hard), share one screen with a friend (each at your
own end; on a keyboard Red is W A S D and Blue the arrow keys), or play 2 v 2 with partners guarding the left and right halves.
First to 3, 5, 7 or 10 goals. The side that concedes gets the puck, and a puck kept at one end for 7 seconds goes to the other.
Online with 2 or 4 players (computers can fill seats, extra friends watch). The host's phone runs the table at 120 steps a second and sends
30 snapshots a second. Each guest's phone runs the same physics and predicts ahead, so your own mallet and hits respond at once.
A game starts when everyone has touched the table; if someone drops out, a computer minds their mallet until they return.

## Foosball
Table football in real time with the standard 1-2-5-3 rods. Drag to slide your players, tap or flick forward to kick with the row nearest
the ball (mouse and arrow keys / Space work too). **Use joystick** switches to a thumb stick on one side and a Kick button on the other
(either way round, remembered on each phone; not with two players on one phone): up and down in landscape, left and right in portrait. Play the computer (easy / medium / hard), share one phone — each player uses their own
half of the table — or play online: 1 v 1, or 2 v 2 with one partner on goalkeeper + defence and the other on midfield + attack.
First to 3, 5, 7 or 10 goals. A ball that stays with one row for 10 seconds is dropped in again. Online, the match starts once everyone has
touched the table; the host runs it at a fixed 120 steps a second and sends about 30 snapshots a second, and each phone shows its own moves
at once and corrects itself from those snapshots. The computer plays for anyone who disconnects until they are back. The host can pause.

## Last Card
An Uno-style card game with its own artwork, for 2–8 players: against 1–7 computer players (Easy, Medium or Hard) or online with friends.
- **Rules:** 108 cards, 7 each. Match the colour, number or symbol; Skip, Reverse (a Skip with two players), Draw Two, Wild, and Wild Draw Four, which the next player can challenge. Draw one card and play it at once if it fits.
- **“Last card!”:** tap it when you go down to one card. If somebody taps **Catch** before the next player moves, you draw two.
- **Length:** one round, or first to 200 or 500 points.
- **House rules (off by default):** stack Draw cards, and draw until you can play.
- Every colour also has its own shape (triangle, circle, square, diamond). Online, the host never sends anyone another player's cards. The solo game is saved, so you can resume it.

## 8-Ball Pool
Casual 8-ball rules: solids or stripes, then the 8; no pockets to call; a foul gives the other side the white ball in hand anywhere.
Drag to aim (with a fine-aim strip), pull the power bar back and let go; the spin picker gives follow, draw and side. Play the computer
(easy / medium / hard), share one phone, or play online: 1 v 1, or two pairs taking turns, with computers filling seats. Games are saved.
The physics (`pool.js`) runs at a fixed 600 steps a second with sliding, rolling and side spin, angled pocket jaws and cushion grip. It only
uses arithmetic every phone does identically, so online the host sends just the balls and the push of each shot and every phone rolls out
the same result. While someone aims, the others see their cue move.

## Mafia
A secret-role game for 5–12 players in which the phones are the narrator. Roles: Mafia (suggested number by group size, or 1–4), Detective,
Doctor, Villagers and an optional Jester who wins by being voted out. Play online (each on their own phone), pass one phone round, or play
alone with 4–11 computer players. Night, discussion and voting run on timers; the host can continue, extend or pause.
- **Private by design:** `MafiaGame.viewFor()` is the only thing that leaves the host, and it holds only what that player may know: their own
  role, their partners if they are Mafia, their own checks. The host's screen gets the same filtered view. (The host's phone does hold the full
  game, as in every host-run game here.) Roles show only while the card is held.
- **Nothing leaks from the timing:** everyone taps a player at night, Villagers too; nobody sees who has finished, only how many; a night lasts at least 6 seconds; the
  Detective's answer comes in the morning.
- **Out of the game:** you see only what the town sees, not the roles. In voice chat, microphones go off at night and for players who are out.
- **Defaults:** a Mafia that doesn't choose in time gets a random victim; no choice from the Doctor or Detective means nothing happens; a tied
  vote, or as many skips as votes, means nobody goes. A dropped phone is not waited for; someone who leaves is replaced by a computer with the same role.
- Computer players decide from the same filtered view a person would get.

## Play with friends (multiplayer)
Tap **Play with friends** → **Create a room**. Friends open the same site on their phones and either scan the
QR code, open the shared invite link, or type the 5-letter room code.

- **Lobby:** the host picks the game (any of the 15) and its options: number of computer players, turn timer, starting chips, blinds, Blackjack
  minimum bet, house rules, and an optional *tournament mode* for Poker where blinds double every 10 hands. A room holds 8 people, or more when the game takes more (Mafia, Tambola).
- **In game:** turn timers (auto check/fold or stand), emoji reactions, live chip leaderboard (☰ in the header → Room and players). Late arrivals watch until the next game or hand.
- **Host powers:** give/take chips from anyone, friends or computer players (the **$** button in the header, or ☰ → Room and players), pause, remove players,
  return to the lobby and switch games — chips carry over between games in the same room.
- **After a game:** friends tap Ready, and the host starts a rematch or picks another game.
- **Dropped connection?** Phones reconnect automatically and keep their seat and chips. If you close the app, you can rejoin with one tap for 6 hours.
- **Host reloads or updates?** The room comes back with the game in progress. It waits up to 30 seconds for everyone to reconnect, then carries on.
  Only a Poker or Blackjack hand is cancelled, with its bets returned.

How it works: peer-to-peer WebRTC via [PeerJS](https://peerjs.com) (vendored in `vendor/`). The host's phone runs
the game; the free public PeerJS server is only used to introduce the phones to each other. No backend needed.
Keep the host's screen on (the app requests a screen wake lock).

**When phones can't connect directly** (VPN, office or hotel Wi-Fi, some mobile networks) the traffic needs a relay (TURN).
Without any set-up the app tries PeerJS's shared public relays, which are best effort. For a relay you can rely on, put its
address in `RELAY_URL` at the top of `Ice` in `net.js`; the app fetches the relay list from it whenever a room is made or joined:

- **Metered:** `https://YOUR-APP.metered.live/api/v1/turn/credentials?apiKey=YOUR-TURN-KEY`. Use the TURN credential's API key,
  which is meant for web pages, never the account's secret key.
- **Cloudflare:** needs a small Worker that keeps the secret and returns the answer of `generate-ice-servers`.

If joining fails, the message says whether the code is wrong, the host's phone isn't answering, or the networks block the
connection, with a *Details* line (address types each phone offered: `host`, `srflx` = found through STUN, `relay`). The same is
in the browser console, marked `[room]`, along with the route a successful connection took.

Testing on one computer: open `index.html?transport=local#mp` in several tabs of the same browser.

### Voice chat
Everyone in a room can talk while they play — in the lobby and in every game. It is **opt-in**: tap **Join voice**
(lobby card, the 🎧 button above the game, or ☰ in the header → Room and players → Voice chat). The panel explains what happens first; the browser
only asks for the microphone after that tap, and nobody's microphone is ever opened otherwise. No mic, or permission
blocked? Choose **Listen only** to hear the others without a microphone.
- Big mute button (also in the game's top bar), **Sound on/off** to silence everyone, and per-person mute + volume
  (volume sliders are ignored by iOS Safari; per-person mute works everywhere).
- A green ring around a player's avatar (lobby list, voice panel, poker/blackjack seats) shows who is speaking;
  🎙 / 🔇 / 🎧 next to names show who is in voice, muted or listening. Joins and leaves are announced to screen readers.
- Up to 8 people (a full mesh: every pair of phones has its own audio-only, mono connection with echo cancellation,
  noise suppression and auto gain). Two phones in the same room? Use headphones to avoid echo.
- Voice ends automatically when you leave or are removed from the room, the host closes it, or you leave the
  multiplayer screen; dropped connections rejoin voice by themselves after reconnecting.

How it works (`voice.js`): the host keeps the voice roster and relays WebRTC offers/answers/ICE candidates over the
existing room connections (guests are only connected to the host); the player with the lower id always places the call,
so two phones never call each other at once. Audio uses the same STUN/TURN list as the rooms. **Limitation:** on some strict mobile/corporate networks a direct connection can't be made; voice
then shows "Can't connect" for that person (the same networks also block the game connection itself).

### Game night
In the lobby, the host taps **Game night** and picks 2 to 8 games in order. The room then plays them one after another; every
game gives the same points as the scoreboard (below), and at the end the person with the most points is crowned. Level points are
decided by games won, and if that is level too the crown is shared.

- Computer players join or leave by themselves so each game has the right number. They never win the night.
- Poker and Blackjack last a set number of hands (5, 10, 15 or 20). Everyone starts them with the same chips and is placed by what
  they won in that game; what they had won or bought before is still kept in the Buy-ins list.
- Between games the host can carry on, skip a game or end the night early. A board game stopped halfway does not count.
- The plan and the points survive a reload of the host's phone.

### Scoreboard and win history
The **scoreboard** gives placement points for every finished game: 3 for first, 2 for second, 1 for third (3 and 1 with two sides). A Poker or Blackjack
session counts once, by chips, when the host ends it. It is
kept by name on the host's phone, so it carries over from room to room until the host resets it. Computers are never listed.

Every room keeps a **Wins** list — a per-player tally plus the latest results (who won, which game, e.g. "won $240 with Two pair"). Poker and Blackjack log each hand/round; the other games log each finished game (team wins credit every teammate). Open it from **☰ in the header → Room and players** during a game, or in the lobby. The host keeps it, so it survives reloads and reconnects, and it resets when the room closes.

## Settings (⚙, available anywhere)
- Light / Dark / Auto, sound effects, the name you use online, and the app version with a **Check** / **Update** button.

Money is not here: tap your balance at the top of Poker or Blackjack. Everything is saved in the browser (localStorage).

## Updates
Each deploy stamps a new cache `VERSION` in `sw.js`, and the app reloads itself once when the new version is ready. In a room it never does that by itself;
it shows an **Update** button instead.

## Development
    node --test tests/*.test.js     # rules, physics, rooms, recovery and voice
    node tools/check-site.js .      # every file the app needs is there and in the offline cache
    npm install --no-save playwright && npx playwright install chromium webkit
    node tools/browser-smoke.cjs    # opens the app in Chromium and WebKit at several screen sizes
    node tools/fit-check.cjs        # every game on 14 screen shapes: nothing cut off, the board fills the space

GitHub runs all three on every pull request and on `main`.

| Files | What they hold |
|---|---|
| `app.js`, `ui.js`, `store.js`, `sfx.js`, `gamelog.js` | screens and header, shared UI, saved data, sounds, game log |
| `poker.js`, `ludo.js`, `catan.js` (Settlers) and so on | one file per game: rules, drawing and the solo screen |
| `mp.js`, `mp-host.js`, `net.js` | online rooms: screens, the host's side, connections |
| `mp-games.js`, `mp-poker.js` and the other `mp-*.js` | how each game runs in a room |
| `voice.js`, `messages.js`, `scoreboard.js` | voice chat, room messages, points |
| `tactile.css` | the current look, on top of `styles.css`, `newgames.css` and `glass.css`; some games have their own file |
| `fit.css` | how every game fills the screen, upright, sideways, folded and unfolded; loaded last |

Animate tokens, dice and pawns through the `--pc-*` properties in `styles.css`, not `transform`, `opacity` or `filter` directly: on iPhone
and iPad directly animated pieces could disappear. `tests/pieces-css.test.js` checks this.
