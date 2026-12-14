# Release 5.0 social pack: LinkedIn post (video to follow)

Social pack for the Release 5.0 blog post, "Release 5.0: sell your screens to any DSP and keep your data to yourself"
(`ph-website/posts/release-5-0-keep-your-data.md`, https://personalisationhub.com/release-5-0-keep-your-data/).
Nothing here is posted anywhere by an agent: Rob approves the copy and the video, then posts on LinkedIn himself.

## What is here

| File | What it is |
|---|---|
| `linkedin-post.txt` | The LinkedIn post, word for word, in Rob's voice (first person, 80 to 150 words): hook, three lines on what retailers get, the blog link, four hashtags. |

Every claim in the post is taken from the approved blog post text: the most valuable data in advertising, sell
slots to DSP buyers and keep the rest for your own campaigns, the buyer bids on the slot and the screen decides
what plays in real time, loyalty data, audiences and rules never reach the DSP, no vendor cloud in the middle
(self-hosted in the retailer's own AWS account). No client, prospect, competitor, DSP or brand is named.

## The video: deliberately not made yet

Rob's rule (ticket comment, 14 Dec 2026): the animated video must be created with Fable 5.2 (`claude-fable-5-2`);
a build on any other model makes the LinkedIn copy only and leaves the video for a Fable 5.2 run. This pack was
built on Claude Opus, so the video, its HTML/CSS/JS source and its render script are left for that run, which
adds them to this folder.

What the Fable 5.2 run adds here, so later weeks can reuse it as the template:

- `video.html`: the animation as plain HTML/CSS/JS on the `ph-brand` skill's External/Marketing rules (dark
  LinkedIn treatment, the real logo file never redrawn, Kantumruy Pro, the infinity loop, one accent per view,
  no long dashes, only personalisationhub.com as a visible URL). It takes the frame size from the URL
  (`?w=1080&h=1350` portrait, `?w=1080&h=1080` square) and exposes a deterministic `seek(t)` so frames render
  exactly.
- `render.mjs`: steps `seek(t)` through headless Chromium (Playwright, `/opt/pw-browsers/chromium` in a cloud
  session) at 30 fps, writes PNG frames and encodes them with ffmpeg to H.264 MP4 (`-pix_fmt yuv420p`, no
  audio), 15 to 30 seconds, plus a poster PNG from the end card.
- Beats for this post: the hook question, the problem (retailer data is valuable, don't give it away), how it
  works (the DSP bids on the slot, your environment decides what plays, the data never goes to the buyer), and
  an end card with the logo, the post title and "Read on personalisationhub.com". Any screen shown in the video
  always shows content, never blank or switched off.

## Making next week's pack

1. Copy this folder to `ph-website/social/<post-slug>/`.
2. Write `linkedin-post.txt` from that week's approved post only: 80 to 150 words, first person, a hook, two or
   three short lines on what the reader gets, the post URL, three to five hashtags. "Personalisation" with an S,
   no long dashes, no client, prospect, competitor, DSP or brand names, never "the only platform", no city or
   country positioning.
3. Change the beats and the end card title in `video.html` (once the template exists) and run
   `node render.mjs` for the portrait, square and poster files.
4. Attach the post text and the files to the ticket for approval. Nothing is posted by an agent.
