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

Voice needs Chrome or Safari and an internet connection, because the browser sends audio to its own speech service. In other browsers, the by-hand list still works.

Scores are stored in the browser on the device you use, so a refresh keeps the game.

## Files

- `index.html`, `style.css`: the page
- `app.js`: game state, screens, and microphone handling
- `parse.js`: turns heard text into name and score pairs

There is no build step. Open `index.html` from any static web server.
