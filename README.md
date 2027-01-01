# Scraplings

A virtual pet game about little monsters hatched from junk electronics. Raise one in real time, see what it evolves into, and fight a friend's by swapping codes.

**Play:** https://tenderfingers.github.io/scraplings/

## Fighting a friend

1. Turn on cloud save, tap **Fight**, and link up once with a friend code.
2. Tap **Challenge**. Both pets lock in, PWR and all, the moment you send it.
3. They have 24 hours to accept. Both phones then play the same fight.

**Fight by code** works without the server: both players type in each other's 8-character code.

Spark beats Sludge, Sludge beats Rust, Rust beats Spark.

## The Scrap Book

Three pages: every creature you've found, your fights with friends and the score against each one, and a Hall of Fame for pets that have died.

There are also secret creatures. `SPOILERS.md` says what they are and how to get them, so don't open it if you're playing.

## Three pets

You can keep three pets, each with its own casing around the screen. Each player chooses how they live, under **Settings**:

- **One at a time** (the default): only the pet you've picked gets hungry, ages and evolves. The other two are paused until you switch to them.
- **All three at once:** all of them get hungry, age and evolve, so all of them need looking after. A **!** marks the one that wants something.

Friends always fight the pet you've picked. The phone widget follows the same choice.

## Saves

Turn on cloud save to keep a copy on the server. You get a private recovery code that brings the pet back on any phone. You can also use **Copy save** and **Load save** under Settings to back it up or move it to another phone.

## Code

- `index.html` is the whole game: plain HTML, CSS and JavaScript with no build step. GitHub Pages serves it.
- `server/worker.js` is a small Cloudflare Worker that stores pets and sends alerts. `wrangler.jsonc` sets it up.
- `config.js` tells the game where the server is. Leave it empty to play without one.
- `node test/server.test.mjs` runs the server tests.
- `node tools/stamp.mjs` updates the build number shown in the game. Run it before each commit, with a version such as `1.1.0` after it for a bigger release. Every new version needs an entry under What's new in Help, and the tool stops if there isn't one.

## Setting up the server

1. In the Cloudflare dashboard, open **Workers & Pages**, choose **Create application**, and import this repository.
2. Keep the name `scraplings`, leave the build command empty, and deploy.
3. Put the `workers.dev` address it gives you in `config.js`.
