# Product video recordings

Scripts that produced the screen recordings in `public/goworkora/assets/video/`
(post-a-job, find-talent, compare-proposals, milestones, messages,
send-proposal, mobile-messages). They run against an isolated local Supabase
stack (`project_id = "goworkora-record"`, ports 586xx) filled with fictional
sample data, never against production.

Settings (environment variables):

- `RECORDING_DIR`: work folder for frames, seed output and `out/` (default: system temp `goworkora-recording`).
- `RECORDING_SERVICE_KEY`: the recording stack's local secret key (`supabase status -o json`), used only by `seed.mjs`.
- `PLAYWRIGHT_PATH`: path to a Playwright 1.49 install (default `playwright`).
- `FFMPEG_PATH`: an ffmpeg build with libx264 and libvpx-vp9 (default `ffmpeg`).

Order: start the stack and a static copy of `github-pages-dist` on 4196 →
`node seed.mjs` → `node clip-<slug>.cjs` → `sh qc.sh <slug>` to eyeball frames →
copy `out/<slug>.*` into `public/goworkora/assets/video/` → `npm run static:sync`.
`cleanup.sql` resets the rows the clips change.

Stock footage (Pexels) is listed in `public/goworkora/shared/ambient-video.js`.

---

# GoWorkora product clips

Seven short, silent screen recordings of the real GoWorkora web app, for the marketing pages.

**Sample data, fictional people.** Every person, company, job, message and payment shown is invented for these recordings. None of them are real customers.

## Files

| Slug | What it shows | Size | Length |
| --- | --- | --- | --- |
| `post-a-job` | Client writes a brief, picks category/skills/budget, publishes, lands on the managed job list | 1600x1000 | 15.7 s |
| `find-talent` | Client searches "Figma", hovers profile cards, opens a designer's profile and scrolls | 1600x1000 | 13.1 s |
| `compare-proposals` | Client opens a job's proposals, reads a cover letter, shortlists, drafts a formal offer (not sent) | 1600x1000 | 15.7 s |
| `milestones` | Contract with released / submitted / funded milestones; client approves work and opens the "Release this milestone payment?" dialog (not confirmed) | 1600x1000 | 13.5 s |
| `messages` | Client opens a contract conversation (shared PDF visible) and sends a message | 1600x1000 | 13.1 s |
| `send-proposal` | Freelancer opens a job from Find Work, writes a cover letter, sees the 4 GoSpark cost, submits | 1600x1000 | 16.0 s |
| `mobile-messages` | Same messaging flow on a 390x844 phone | 780x1688 | 8.8 s |

Each slug has `<slug>.mp4` (H.264 High, yuv420p, 30 fps, CRF 21, faststart, no audio), `<slug>.webm` (VP9 two-pass, CRF 31, no audio), `<slug>-poster.webp` and `<slug>-poster.jpg`. `manifest.json` lists title, a one-sentence description for alt/aria text, duration, dimensions and byte sizes.

Suggested markup: `<video autoplay muted loop playsinline preload="metadata" poster="<slug>-poster.webp">` with the webm source first and the mp4 second. Each clip ends on a calm, settled frame so it loops cleanly.

## How they were made

- A separate local Supabase stack (`goworkora-record`, ports 586xx) with every migration from `codex/launch-security-blockers`, and the static site from `github-pages-dist` served on `http://127.0.0.1:4196`. Nothing touched production, the demo stack or the repo.
- Playwright + Chromium at 1440x900 with deviceScaleFactor 2 (phone: 390x844 at 3x), dark theme. Frames were captured with the Chrome DevTools screencast (JPEG q92, every frame, with timestamps) and assembled with ffmpeg honouring real frame timing, then downscaled with Lanczos.
- A drawn cursor (white arrow, gold click ripple; on the phone a soft touch dot) follows eased mouse paths, since screencasts do not include the OS cursor. Typing runs at about 55–95 ms per key; longer sentences are partly typed, then pasted.
- Page loads are cut out, so each clip moves straight from click to the loaded page. Desktop clips play 1.15–1.4x faster than real time to stay under 16 seconds; the phone clip plays at real time.
- Recording-only CSS hid scrollbars. Nothing else in the app was restyled. `post-a-job` and `find-talent` were re-recorded against the updated build, which highlights checked skill tiles natively and shows initials on profiles without a photo.
- The recording build runs with the production payment wording (`environment: production`, `stripe_live_payments` on, milestones funded with `verified` funding). No Stripe call was made. Funding and payment states come from seeded database rows. The release dialog is opened but never confirmed.

## Seed summary

- 3 client companies: Lumen Ledger (fintech, US, USD), Fernhill Coffee Co. (specialty coffee, AU, AUD) and Tidewell Health (clinics, AU, AUD).
- 11 approved, verified freelancers in Development & IT, Design & Creative, Sales & Marketing, Data Science and Writing & Translation. Each has a bio, skills, an hourly rate (USD or AUD; NZD is not a supported marketplace currency), portfolio, work history, education and languages.
- 9 published jobs and 3 completed or filled jobs, with proposals and cover letters.
- An active fixed contract worth $9,600 with three milestones (released, submitted for review, funded), succeeded payment records and contract events. Two completed contracts carry published 5-star reviews.
- A contract conversation with a natural back-and-forth and a PDF attachment, plus two other conversations and some notifications.
- Avatars use the app's default initials. No photos were used.

## Notes found while recording

- After a freelancer submits a proposal, the GoSparks balance in the header stays at the old number until the page reloads. The clip reloads the page during a cut.
- The "Send offer to freelancer" and "Propose interview time" buttons on the proposal page are full-width bars styled differently from other buttons.
