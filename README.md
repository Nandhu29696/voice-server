# Bodhika Voice Server

The Node.js backend that provides signed text-to-speech and translation services
for Bodhika exams.

## Requirements

- Node.js 20.12 or later
- A speech provider configured in `.env`
- Optional: eSpeak NG for offline speech, or FFmpeg to compress WAV audio

## Run locally

1. Copy `.env.example` to `.env`.
2. Set `VOICE_SIGNING_SECRET` to a random secret of at least 32 characters.
   Use the same value in the Bodhika PHP application.
3. Configure the desired `VOICE_PROVIDER` and its credentials.
4. Start the server:

   ```sh
   npm start
   ```

The server listens on `127.0.0.1` at the port configured by `VOICE_PORT`
(default `3001`).

## Tests

```sh
npm test
```

The local `.env` and generated speech cache are intentionally excluded from Git.
