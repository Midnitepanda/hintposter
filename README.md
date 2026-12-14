# Hintposter

A hint-based imposter party game for phones. Everyone sees the secret word except the imposter, who only gets the category and a vague hint. Take turns giving hints, then vote out the faker.

**Play:** https://midnitepanda.github.io/hintposter/

## How to play

1. One person taps **Create a room** and shares the 4-letter code (or the link).
2. Everyone else opens the site on their phone and joins with the code. 3 to 12 players.
3. Tap your card to see your role. Crew sees the secret word. The imposter sees the category and a vague hint.
4. Take turns typing a hint, 3 rounds. Crew can't type the word itself.
5. Vote after round 3, or earlier if everyone taps **Vote now?**.
6. Scoring: crew who vote for an imposter get +1, an imposter who survives gets +2, and a caught imposter gets a private guess at the word for +1. First to the target score wins.

The host can pick 1 or 2 imposters (2 needs 6+ players), points to win, time per hint, categories, and make their own categories (`word | hint` per line). Custom categories are saved on the host's device.

## How it works

Plain HTML/CSS/JS, no build step, hosted on GitHub Pages. Phones talk through the free public MQTT relay at `broker.emqx.io` over a secure WebSocket (using the bundled [MQTT.js](https://github.com/mqttjs/MQTT.js)), so it works on any Wi-Fi or cell network. The host's browser runs the game, so keep the host's tab open during a game.

- `js/game.js` holds the rules (runs on the host only)
- `js/app.js` handles networking and screens
- `js/words.js` holds the built-in word packs

When you change a file, bump the `?v=` number in `index.html`, `js/app.js` and `js/game.js` so phones load the new version instead of a cached one.
