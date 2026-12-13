# Clue Board

A quiz-show game with a host console, a TV board and buzzers on players' phones. Players just open a web link. No app and no account needed.

## Put it online (free, about 10 minutes)

You need a free **GitHub** account and a free **Render** account (render.com; you can sign up with GitHub).

1. **Upload the code to GitHub**
   - Go to github.com → **New repository** → name it `clue-board` → **Create repository**.
   - Click **uploading an existing file**, drag in the five files (`index.html`, `server.js`, `package.json`, `render.yaml`, `README.md`), then **Commit changes**.
2. **Deploy on Render**
   - In Render, click **New → Blueprint**, pick your `clue-board` repository, and click **Apply**.
   - It asks for `ANTHROPIC_API_KEY`. Leave it blank unless you want theme boards (see below).
   - After a couple of minutes you'll get an address like `https://clue-board-xxxx.onrender.com`. That's your game link.

## Playing

- **Host:** open the link on a laptop → *Start a new game*. You get a 4-letter code, and the panel shows a **Copy join link** button.
- **Players:** open the join link on their phone (it fills in the code), type their name, and tap *Join*.
- **TV (optional):** open the link on a second screen → enter the code → *Open as the TV board*. It shows the board without the answers.
- Pick a clue, read it aloud, then press **Open buzzers** (or Space). The first player to buzz is shown on every screen. **C** = correct, **W** = wrong, **Enter** = back to board.

**Tip:** Render's free plan puts the server to sleep after 15 minutes of no use, and the first visit afterwards takes about a minute to wake it. Open the link yourself a few minutes before the game.

## Theme boards (optional)

To have Claude write a whole board from a loose theme ("90s nostalgia", "our office"):

1. Get an API key at console.anthropic.com (a full board costs a few cents).
2. In Render → your service → **Environment**, add `ANTHROPIC_API_KEY` with your key and save.

A theme box then appears on the host card and in **Edit clues**. Without a key, you can still type your own clues in **Edit clues**, or paste a board you exported from somewhere else under *Import or export*. The server limits how many boards can be written, so a stranger with your link can't run up your bill.

## Run it on your own computer instead

With Node 18+ installed: `npm install`, then `npm start`. It runs at http://localhost:3000. Players on the same Wi-Fi can join at `http://<your computer's local IP>:3000`.
