# Curi — MVP

Curi is a goal-oriented, collaborative learning platform that features recursive backward learning.
It's a platform for both creators and consumers (teacher and students).
Knowledge is organized as graphs with nodes. Each node is the smallest learning unit, and is a represented as a learning page (with markdown, tldraw, video, ...). Creators are responsible for defining the nodes, adding contents, and define their dependencies. Dependencies and contents can be edited later as well.

## Example

```mermaid
flowchart TD
    A["OpenAI generated a disproof of the Exponential Time Hypothesis (ETH)"]
    A --> B["What is ETH?"]
    A --> C["Implications of proving ETH"]
    A --> D["Implications of disproving ETH"]

    B --> E["What is 3-SAT?"]
    B --> F["What is exponential time complexity?"]
```


## UI: Astryx, clean and minimal

The UI is built with Meta's Astryx design system (`@astryxdesign/core`
0.7.14, `@astryxdesign/theme-neutral` as the base, `@stylexjs/stylex`),
installed from npm — no vendored copy. The Curi theme lives in
`themes/curi/curiTheme.ts` (built with `npx @astryxdesign/cli theme
build`, outputs committed beside it): neutral theme extended with the
violet accent seed `#5B4BDB` (pipeline expands it to `#5547D6` light /
`#CCBDFF` dark), page background `#F6F7FB`, pill buttons, 20px cards,
Figtree for body and headings (self-hosted via `next/font/google` —
Astryx prescribes Figtree, so Plus Jakarta Sans is gone). `app/globals.css`
follows Astryx's Next.js + Tailwind recipe (layer order first, then the
Tailwind theme bridge, which maps `text-primary`, `bg-surface`,
`border-border`, `bg-accent-bg`, `text-accent`, `bg-accent-muted` to
theme tokens). `app/providers.tsx` wraps the app in Astryx `Theme`
(mode pinned to light — no dark theme) plus `LinkProvider` (Next Link).
Astryx components used: Button, Card, Badge, TextInput, TextArea,
Heading, Text, VStack, HStack, TabList/Tab, Selector, RadioList,
CheckboxInput, ProgressBar, Skeleton, Banner, Breadcrumbs, TopNav,
Link. `components/ui/` keeps the old import paths as thin Astryx-backed
adapters (button, card, badge, input, textarea) so call sites barely
changed; the shadcn-only primitives (label, tabs, select, radio-group,
separator, skeleton, dialog, checkbox) and `components.json` are deleted,
and DaisyUI, Radix, `class-variance-authority` and `tw-animate-css` are
uninstalled. Look: flat white surfaces on `#F6F7FB`, violet accent,
no gradients, no cards-on-cards. Pages do not use inline styles.

Studio hydration note: the Studio shell renders the browser-local demo
store, which the server can never know. The shell and Studio pages gate
their store-dependent content on their OWN local mounted flag — never
on the store's `hydrated` flag, whose provider sits above the layout's
Suspense boundary and flips before the streamed boundary hydrates
(which mismatches hydration). Do not reintroduce store-`hydrated` gates
in Studio render paths, and do not use `next/dynamic` with `ssr: false`
for the shell — Next 16.4's `cacheComponents` instant validation rejects
browser-only rendering there.

## Demo mode: run with zero credentials

No Supabase keys, no Mux keys, no `.env.local` needed to see the UI:

```bash
cd curi
npm install
npm run dev                  # http://localhost:3000
```

With no Supabase env vars set, every page shows a persistent banner:

> Demo mode — no backend connected. Changes here are not saved.

Demo seeding was removed 2026-11-03 (building-MVP mode, not demo mode):
there is no pre-filled demo goal or demo node
anywhere — the learner home and Studio both start empty, and no fake
replacement content is invented to fill them. Studio without keys still
works, starting empty, with nodes you create stored in the browser
only (see below), clearly labeled as not Supabase.

No-backend routes:

| Route | No-backend view |
|---|---|
| `/` | Empty goal list |
| `/studio` | Studio, starting empty: goals/nodes sidebar, + Goal / + Node, node editor pages |
| `/auth` | Explains no-backend mode; no fake login |

### Demo mode vs live mode

| | Demo mode (no Supabase) | Live mode (Supabase configured) |
|---|---|---|
| Banner | Always shown | Never shown |
| Goals/nodes | None — empty state, no seeded content | Real rows from Supabase, per RLS |
| Studio edits | Browser-only store (`curi-studio-demo-v2` in localStorage), starting empty; not Supabase | Saved to Supabase |
| Node Done toggle | Local state only | Saved to `node_progress` |
| Video upload / recorder upload | Disabled; recording preview and retake still work locally | Mux direct upload |
| Auth | Explains no-backend mode, links to Studio, does not fake a login | Real email/password sign-in/sign-up |
| Video blocks | Placeholder panel, no playback | Real Mux playback + captions |

When Supabase **is** configured, demo mode does not appear at all and
the real data paths run unchanged. Demo data is never written to a
backend and never mixed with real nodes.

## Teacher checklist + offline drafts queue (Step 4, 2026-11-11)

Both live in shared web code — `components/TeacherChecklist.tsx` and
`components/OfflineDraftsQueue.tsx`, rendered on the Studio home page
(`app/studio/page.tsx`), with a queue count in the Studio sidebar
(`components/StudioShell.tsx`). The desktop app loads them from the
bundled web app; nothing about them is forked into `curi-desktop`.

**Get started checklist.** Five steps: (1) Create a course, (2) Record
a lesson, (3) Add a quiz, (4) Preview as learner, (5) Publish. Steps 1,
2, 3 and 5 are auto-detected from real Studio state (a course exists /
a lesson has a video block / a lesson has a quiz block / a course is
published). Step 4 is a manual checkbox, labelled as such — the app
cannot detect that the teacher looked at the learner view. Each step
links to the real place (course page, lesson page, learner course page,
Publish control on the course page); step 2 also notes the desktop
path (Tools → Record Screen + Camera…). Dismissal persists in
localStorage (`curi-teacher-checklist-v1`), with a "Show the get-started
checklist" link to bring it back. No Supabase write is invented for it.

**Offline drafts — Unsynced queue.** In demo mode it lists every
course and lesson in the browser store as **QUEUED — NOT SYNCED**,
with a per-lesson block summary (videos, quizzes, edited captions).
Edited captions and drafts pasted from the desktop captions window
appear as ordinary lesson blocks — there is no second content model
and no separate draft tracking. It never claims an item is synced.
In live mode (Supabase connected) there is no offline queue and no
sync engine: the panel says so and reports that Studio saves directly
to Supabase. **Live sync is not implemented** — nothing syncs on its
own when a backend appears later.

**Demo-mode honesty, stated on the steps themselves.** In demo mode
Publish only flips the local flag, and the learner preview route reads
from Supabase, so a demo-only course does not appear on the learner
list until Supabase is connected. Both facts are written on steps 4
and 5, not hidden in a footnote.

Locked spec (2026-11-03):
- Kai is the first creator; friends are invited later (physics, design, …).
  The first goal *can* be system design, but no goal content is
  invented or seeded here.
- Stack: Next.js App Router + TypeScript, Supabase Auth + Postgres,
  Vercel-ready, Mux Video.
- Content model (2026-11-20 redesign): a pure prerequisite graph of
  nodes. `is_goal` marks entry points; an edge node → prereq means
  “learn the prereq first”. Prerequisites are a suggested path only —
  nothing locks a learner out. Publish is per-node.
- Node page: custom-rendered from JSON stored as `jsonb` in Postgres,
  **not** a blob: `{version: 1, blocks: [...]}`.
  Block kinds: `video` (Mux playback id), `markdown` (rich text),
  `quiz` (MCQ only: 4 options, correct index, explanation),
  `whiteboard`, `references`.
- Completion: self-marked by the learner.
- Accounts: Supabase email/password for MVP. Google OAuth is not wired.
- Captions: Mux auto captions on playback (English, requested at upload).
- Creator recording: in-browser screen + camera headshot (canvas
  picture-in-picture composite, MediaRecorder, preview/retake) **or**
  upload your own video. Both feed the same Mux direct-upload path.
- Creator access: manual `is_creator` flag on `profiles`. No invite system.

## Routes

| Route | What it does |
|---|---|
| `/` | Published goal list (signed-in users; empty state is honest, no fake goals) |
| `/goals/[id]` | Goal page: linear prerequisite path (topological order), Done/Ready/Waiting badges, progress |
| `/nodes/[id]` | Custom block renderer: Mux video + captions, markdown, interactive MCQ quiz (immediate feedback + explanation + retake), references, self-mark Done toggle |
| `/studio` | Creator-only: goals/nodes sidebar + Goal / + Node, node pages (`/studio/nodes/[id]`) with settings, prerequisite picker, publish-closure confirm, block editor (add/reorder/delete video/markdown/quiz), markdown textarea + preview, quiz editor, recorder + file upload |
| `/auth` | Sign in / sign up (email/password) |

Server routes:

| Route | What it does |
|---|---|
| `POST /api/mux/uploads` | Creates a Mux direct-upload URL (auto captions requested, node id as passthrough). Browser PUTs the file; it never sees Mux credentials. |
| `POST /api/mux/webhook` | Handles `video.asset.ready` → stores asset + playback id on the node from passthrough. Other events are acknowledged, not acted on. |
| `POST /api/mux/tracks` | Creates a Mux text track from a publicly hosted VTT/SRT URL (see caption gap below). |

## Local dev

```bash
cd curi
cp .env.example .env.local   # fill in real values, never commit .env.local
npm install
npm run dev                  # http://localhost:3000
npm run build                # production build check
```

The app builds and runs with no keys set. Without keys it now shows
the full demo UI described above, instead of the old “Supabase is not
configured” dead end. That dead end is gone: no-keys mode is a usable
demo, and live mode is unchanged when keys are present.

## Env vars

See `.env.example`. Summary:

- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — Supabase project.
- `SUPABASE_SERVICE_ROLE_KEY` — server only, for the Mux webhook handler.
- `MUX_TOKEN_ID`, `MUX_TOKEN_SECRET` — server only, for `/api/mux/*`.
- `MUX_WEBHOOK_SECRET` — server only, Mux webhook signing secret.
- `NEXT_PUBLIC_SITE_URL` — docs/links only in MVP.

No real secrets are in this repo. Do not paste keys into code, issues,
or chat.

## Supabase setup

1. Create a project at Supabase (do not reuse a production project for
   first testing).
2. In the Supabase SQL editor, run
   `supabase/migrations/20261120_nodes_schema.sql` in full. It creates
   `profiles`, `nodes` (with `content jsonb`), `node_prereqs`,
   `node_progress`, plus a trigger that creates a profile row on
   signup, a cycle-rejection trigger on prerequisite edges, helper
   functions (`node_visible`, `node_owned`, `set_creator_mode`), and
   RLS policies:
   - Published nodes readable by anyone; drafts only by their creator.
   - Creators CRUD only their own nodes and edges; node insert
     requires `profiles.is_creator`.
   - Progress rows only by their owner.
   (Warning: that migration drops the pre-redesign
   courses/sections/lessons tables if they exist — that is what the
   redesign did in production. `20261103_curi_init.sql` is kept for
   history only; do not run it for a new setup.)
3. Sign up in the app (`/auth`).
4. Grant creator access — either click “Become a creator” in the
   Studio (calls the `set_creator_mode` RPC; self-serve for now), or
   set the flag manually:
   ```sql
   update public.profiles
   set is_creator = true
   where id = (select id from auth.users where email = 'you@example.com');
   ```
   (The same commented snippet is at the bottom of the migration.)
5. Reload `/studio` and create a goal. It starts as a draft; use
   Publish in the Studio to make it visible on `/`.

Optional seed: `supabase/seed.sql` is intentionally empty of content.
It contains only a commented example of an empty draft goal shell.
Do not add invented nodes there.

## Mux setup

1. Create a Mux account and an API token (Token ID + Secret) in an
   environment. Put them in `.env.local` only.
2. Uploads in the Studio call `/api/mux/uploads`, which requests
   English auto captions (`generated_subtitles`) on the new asset.
   Auto captions take time after the asset is ready; the player exposes
   them via its CC control when Mux has generated them.
3. Webhook (required for automatic playback ids): in the Mux dashboard,
   create a webhook pointing at
   `https://<your-deployed-site>/api/mux/webhook`
   (for local testing, use a tunnel or paste the playback id manually
   in the Studio — the webhook cannot reach `localhost` directly).
   Copy the webhook signing secret to `MUX_WEBHOOK_SECRET` and set
   `SUPABASE_SERVICE_ROLE_KEY` so the handler can write the lesson.
   Without the service key, the webhook acknowledges the event but
   reports `stored: false` instead of silently claiming success.
4. Verify a real upload end-to-end only after deploy + webhook setup:
   record/upload → `video.asset.ready` → lesson page shows the video.

## What is NOT done / gaps (honest list)

- **No live test has been run.** No Supabase project, Mux account, or
  Vercel project was created for this build, and no keys were provided.
  Build/typecheck pass locally (see below), but auth, RLS, upload,
  playback, captions, and the webhook are untested against live services.
- **No deployment, no GitHub push.** This codebase is local only.
  Vercel deploy is a later, explicit step (import the repo, set the
  same env vars, set the Mux webhook to the deployed URL).
- **Caption editing gap (the important one).** Creators can edit VTT
  text in the Studio and it is stored in the video block and rendered
  by the lesson player from a blob URL, so edited captions do display.
  But that text is **not** automatically pushed to Mux as a track,
  because Mux's create-track API takes a publicly hosted VTT *URL*,
  not raw text, and Curi has no public file host for VTT yet.
  `/api/mux/tracks` exists for the case where the creator already has
  a public VTT URL. Replacing Mux's auto-generated track with an edited
  one (download auto VTT → edit → delete auto track → create new track)
  is not wired. Do not describe in-app VTT editing as “Mux caption
  editing” until that hosting + replace flow is built and tested.
- **Webhook mapping is passthrough-only.** The asset is mapped back to
  a lesson via `passthrough = lesson id` and fills the first video block
  without a playback id. There is no separate upload-tracking table,
  no retry, and no handling for multiple video blocks per lesson beyond
  “first empty block”. If a lesson has two video blocks, paste the
  second playback id manually.
- **Recording limits.** Browser canvas composite (1280×720, webm),
  no trimming, no separate audio/video tracks, quality depends on the
  browser. Retake instead of editing in MVP.
- **Markdown rendering is minimal.** Headings, bold/italic, code,
  lists, links, fenced code blocks only. No tables, images, or full
  CommonMark. Swap `lib/markdown.ts` for a maintained parser if needed.
- **No Google OAuth, no invites, no payments, no search, no mobile app.**
  All are explicitly out of MVP scope. Friends become creators only via
  the manual `is_creator` flag.
- **No moderation, reporting, or course discovery beyond the list.**
  Published = visible to all signed-in users.
- **RLS is the enforcement layer, but it has not been tested live.**
  Test with two accounts (creator + plain learner, plus a signed-out
  attempt) before calling any course data private.
- **Direct-upload CORS is `*` in MVP.** Tighten `cors_origin` to the
  deployed origin before real creator use.

## Build verification (this run)

Run locally with no env keys (placeholders only):

```bash
npm install
npx tsc --noEmit
npm run build
```

Result is recorded in the delivery report for this build. If any step
fails, fix it there — do not claim a passing build that did not run.
