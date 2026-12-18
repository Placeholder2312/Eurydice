# Eurydice
A voice visualization app to learn how to sing from a guide voice graph

## Run

Needs Node.js 20+.

```bash
npm install
npm run dev
```

Open the printed URL (default http://localhost:5173). `npm test` runs the note math tests; `npm run build` type-checks and builds to `dist/`.

On a phone on the same Wi-Fi, run `npm run dev -- --host` and open `http://<computer-ip>:5173` for playback and presets. The microphone requires HTTPS or localhost, so to try the mic on a phone, deploy `dist/` to any static HTTPS host or expose the dev server through an HTTPS tunnel.

