# Scraplings

A virtual pet game about little monsters hatched from junk electronics. Raise one in real time, see what it evolves into, and fight a friend's by swapping codes.

**Play:** https://tenderfingers.github.io/scraplings/

## Fighting a friend

1. Both players tap **Fight**. Each phone shows an 8-character code.
2. Type in each other's code.
3. Both phones compare PWR and type, then play out the same fight.

Spark beats Sludge, Sludge beats Rust, Rust beats Spark.

## Saves

Turn on cloud save to keep a copy on the server. You get a private recovery code that brings the pet back on any phone. You can also use **Copy save** and **Load save** at the bottom of the page to back it up or move it to another phone.

## Code

- `index.html` is the whole game: plain HTML, CSS and JavaScript with no build step. GitHub Pages serves it.
- `server/worker.js` is a small Cloudflare Worker that stores pets and sends alerts. `wrangler.jsonc` sets it up.
- `config.js` tells the game where the server is. Leave it empty to play without one.
- `node test/server.test.mjs` runs the server tests.

## Setting up the server

1. In the Cloudflare dashboard, open **Workers & Pages**, choose **Create application**, and import this repository.
2. Keep the name `scraplings`, leave the build command empty, and deploy.
3. Put the `workers.dev` address it gives you in `config.js`.
