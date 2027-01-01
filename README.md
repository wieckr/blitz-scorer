# Blitz Scorer

A voice scorekeeper for Dutch Blitz. When a round ends, everyone shouts a name and a score ("Lindsey six", "Rob negative seven blitz") and the page fills in a tile per player, keeps the running totals, and shows the standings.

Live page: https://wieckr.github.io/blitz-scorer/

## Using it

1. Add the players and the score to play to (75 by default).
2. When a round ends, tap **Score round** and allow the microphone.
3. Everyone shouts their name and score. Say "blitz" after the number if you blitzed.
4. Check the tiles. Shout again to change a score, or tap a tile to type it.
   To skip voice, tap **Enter scores by hand** for a list with a score box per player.
5. Tap **Show standings**.

If someone leaves mid-game, tap their tile and choose **Left the game**, or use **Leave game** under Menu > Players and target. Their score stays in the standings, and the app stops waiting on them. They can rejoin from the same screen.

## How it listens

The page records the table and runs a speech model (Whisper, base English) in the browser itself, so the audio never leaves the device.

- The first visit downloads the model, about 170 to 210 MB, and the browser keeps it for later visits. The standings screen shows the download progress.
- The recording is cut into short clips at pauses, and quiet voices are boosted before each clip is transcribed, so people far from the microphone are heard as well as people next to it.
- With a graphics card (most recent laptops and phones) a clip takes under a second. Without one it takes a few seconds.
- Two people speaking at the same instant will still lose one of them.

Menu has two settings: which microphone to use, and a switch to the browser's own speech recognition, which needs an internet connection and is the fallback if the model can't load. The by-hand list works everywhere.

Scores are stored in the browser on the device you use, so a refresh keeps the game.

## Files

- `index.html`, `style.css`: the page
- `app.js`: game state and screens
- `parse.js`: turns heard text into name and score pairs
- `listen.js`: records the microphone, cuts clips at pauses, evens out loudness
- `stt-worker.js`: runs the speech model in a background worker
- `capture-worklet.js`: passes microphone samples to the page

There is no build step. Open `index.html` from any static web server.
