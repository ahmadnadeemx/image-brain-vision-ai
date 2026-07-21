# Case Study: Image Brain

## Overview

Image Brain is a minimal web app that turns an uploaded photo into an AI-written caption: a short title and a two-to-three sentence description. There's no account system, no database, and no history — a user uploads an image, waits a few seconds, and sees the image next to the text a vision-capable LLM wrote about it. The entire product is one page and one route.

It's built as a reference-sized example of "wire a vision model into a real HTTP request/response cycle" rather than a production SaaS: no persistence layer, no auth, no queueing — just the shortest path from file input to rendered caption.

## Problem it solves

Captioning images (for alt text, quick tagging, or a first-pass content description) is a repetitive task that a vision LLM can do in a couple of seconds. Image Brain packages that into the smallest possible surface area: pick a file, get text back. It's meant to be dropped into a larger system (e.g., as the seed for auto-alt-text or a tagging pipeline) or used standalone for one-off captioning.

## Architecture

```
Browser (EJS page, Tailwind via CDN)
        │  multipart/form-data POST /analyze
        ▼
Express 5 server (app.js)
        │  multer: buffer in memory, validate type/size
        ▼
Convert buffer → base64 data URL
        │
        ▼
Groq OpenAI-compatible Chat Completions API
  (meta-llama/llama-4-scout-17b-16e-instruct, vision-capable)
        │  JSON: { title, description }
        ▼
Parse response → re-render same EJS page with image + caption
```

Everything lives in a single request/response cycle. There is no client-side JavaScript framework, no build step, and no server-side storage of uploaded images or generated captions — each request is stateless and self-contained.

## Stack and why each piece is there

| Layer | Choice | Reasoning |
|---|---|---|
| Server | Express 5 | Thinnest possible routing/middleware layer for a two-route app (`GET /`, `POST /analyze`). |
| Templating | EJS | Server-rendered HTML, no client hydration needed since the whole "app" is one form and one result view. |
| Upload handling | Multer (memory storage) | Avoids writing files to disk — the image only ever exists in the process's memory for the duration of the request, then it's discarded when the response completes. |
| AI provider | Groq (OpenAI-compatible endpoint) | Fast inference, vision-capable models, and the OpenAI-style request/response shape means the integration is a plain `fetch` call with no SDK dependency. |
| Styling | Tailwind CDN | No build pipeline — `<script src="cdn.tailwindcss.com">` plus a small inline dark/light toggle script. |
| Config | dotenv | Standard `.env` for `GROQ_API_KEY`, `PORT`, `GROQ_MODEL`. |
| Dev loop | nodemon | Restarts on `app.js` changes for local development. |

## How a request actually flows (app.js)

1. **`GET /`** renders the upload form with `result`, `error`, and `imageDataUrl` all `null`.
2. **`POST /analyze`**:
   - Multer intercepts the multipart body, enforces `image/jpeg` / `image/png` mimetypes via `fileFilter`, and caps size at 3 MB (chosen because Groq's base64-encoded image limit is smaller than the raw file size it corresponds to).
   - The buffer is base64-encoded into a `data:` URL — no temp file, no disk I/O.
   - `generateImageMetadata()` builds a strict prompt ("return valid JSON only... `{title, description}`... no markdown") and POSTs it to Groq's `/chat/completions` endpoint with the image as an `image_url` content block.
   - The model's text response is run through `extractJsonObject()`, which tries a direct `JSON.parse`, then falls back to regex-extracting a `{...}` block if the model wrapped the JSON in prose, then falls back again to treating the raw text as the description if both parses fail. This three-tier fallback is the app's main defensive measure against non-deterministic LLM output.
   - The same `index.ejs` template is re-rendered, now with `result` and `imageDataUrl` populated.
3. **Error handling**: missing API key, missing file, wrong mimetype/size, or a failed Groq call all funnel into the same catch block and re-render the form with `error` set — plus an Express error-handling middleware as a last-resort catch-all.

## Frontend behavior (views/index.ejs)

- Single template handles three states: empty upload form, populated result, and error banner — branched with plain EJS `if/else`.
- Auto-submit UX: choosing a file fires a `change` listener that updates the label text to "Uploading..." and submits the form automatically after a 150ms delay — no separate "Generate" button click required.
- Theme toggle: an IIFE in `<head>` reads `localStorage` (or `prefers-color-scheme`) before paint to avoid a flash of the wrong theme; a click handler afterward flips Tailwind's `dark` class and persists the choice.
- After a successful analysis, `window.history.replaceState({}, "", "/")` scrubs the URL so a page refresh doesn't attempt to re-POST the form data.

## Deployment model

`api/index.js` re-exports the Express app (`module.exports = app`) purely so Vercel's convention-based routing (anything under `api/` becomes a serverless function) picks it up with zero config. The same `app.js` also runs standalone via `npm start` on any Node host — the only environment-specific branching is the `require.main === module` check that guards `app.listen()`.

## Notable design decisions

- **No persistence, by design.** Nothing is written to disk or a database. This keeps the app stateless and trivially horizontally scalable, at the cost of no history/gallery feature.
- **In-memory file handling.** Multer's `memoryStorage()` means uploaded images never touch disk on the server — they exist only as a `Buffer` for the request's lifetime.
- **Defensive JSON parsing.** Because LLM output isn't guaranteed to be well-formed JSON even when explicitly instructed, `extractJsonObject()` degrades gracefully three times over rather than crashing the request.
- **CDN Tailwind instead of a build step.** Consistent with the "no infrastructure" philosophy — trades a production best-practice (compiled/purged CSS) for zero tooling.

## Known inconsistency

[public/styles.css](public/styles.css) contains a fully hand-rolled design system (CSS custom properties, `.hero`, `.card`, `.result-grid`, etc.) that doesn't match any class name used in [views/index.ejs](views/index.ejs). The current template is styled entirely with Tailwind utility classes loaded from the CDN. `styles.css` appears to be a leftover from an earlier UI iteration — it's still served via `express.static("public")` but isn't linked from the page, so it has no effect on what users see today.

## Possible next steps

- Remove or repurpose the unused `public/styles.css`.
- Add automated tests around `extractJsonObject()`'s fallback tiers, since that function is the main correctness boundary between "model returned something weird" and "user sees a sensible caption."
- If a history/gallery feature is ever wanted, it would require introducing the first piece of persistence (e.g., object storage for images plus a small database for captions) — currently nothing survives past the response.
