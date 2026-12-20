# Week 2 social pack: LinkedIn post for "Build, buy or join" (video to follow)

Social pack for the week 2 blog post, "Build, buy or join: how a retailer should start a retail media network"
(`ph-website/posts/build-buy-or-join-retail-media-network.md`,
https://personalisationhub.com/build-buy-or-join-retail-media-network/, going live 7:00am Tue 22 Dec 2026 Sydney).
Made from the template in `ph-website/social/release-5-0/`. **Held with its post (21 Dec 2026, ticket uTHt578cqPVqGVHvaLL0)**: the post moves to a later week, so this pack goes out that week; week 2 is now the endemic retail media post, `social/week-2-endemic-retail-media/`. Its approval ticket PH-446 was closed as superseded, and the post and this copy need a fresh approval for their new week. Nothing here is posted anywhere by an agent: Rob
approves the copy and the video, then posts on LinkedIn himself after the blog post is live.

## What is here

| File | What it is |
|---|---|
| `linkedin-post.txt` | The LinkedIn post, word for word, in Rob's voice (first person, 135 words with the link and hashtags): the hook question, three lines on build, buy and join with the trade-off that decides each, the post's "one thing to do this quarter", the blog link, four hashtags. |

Every claim in the post is taken from the approved post text: join is the quickest start but the network's owner
sets the prices and keeps the advertisers; build if software is your business, with full control at the cost of
an engineering team for as long as the network runs; buy if you have your own stores, run it in your own cloud
and keep the data, the inventory and the margin; and the three checks before signing or renewing an in-store
media deal (who owns the audience data, who decides what plays on the screens, whether sales results come back
to you). No client, prospect, competitor, DSP or brand is named, and there is no city or country positioning.

## The video: deliberately not made yet

Rob's rule (ticket comment, 14 Dec 2026): the animated video must be created with Fable 5.2 (`claude-fable-5-2`);
a build on any other model makes the LinkedIn copy only and leaves the video for a Fable 5.2 run. This pack was
built on Claude Opus, so the video is left for that run, which adds it to this folder. The template's
`video.html` and `render.mjs` do not exist yet either (see `ph-website/social/release-5-0/README.md`); whichever
Fable 5.2 run comes first creates them there, and this folder reuses them.

What the Fable 5.2 run makes here, on the `ph-brand` skill's External/Marketing rules:

- MP4, H.264, no audio, readable without sound, 15 to 30 seconds: 1080x1350 portrait and 1080x1080 square, plus a
  poster frame (PNG, from the end card).
- Beats, every line from the approved post:
  1. Hook: "Should a retailer build, buy or join a retail media network?"
  2. Join: the quickest start, but the network's owner sets the prices and keeps the advertisers.
  3. Build: full control, but an engineering team for as long as the network runs.
  4. Buy: run it in your own cloud and keep the data, the inventory and the margin.
  5. End card: the logo, the post title "Build, buy or join: how a retailer should start a retail media
     network" and "Read on personalisationhub.com".
- Any screen shown in the video always shows content, never blank or switched off.

## Approval

When the post (jR7mqxXPpikEn50pHs6G) and this pack are both in Ready for Testing with working links (the post
preview, `linkedin-post.txt` and the portrait MP4), the week's approval ticket is created on the Staff Kanban for
Rob, due 2pm Mon 21 Dec 2026 Sydney, with clickable links to all three. It is not created before the video exists:
Rob wants no placeholder tickets.
