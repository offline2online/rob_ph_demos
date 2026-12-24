# Self-hosted or shared cloud? Where your digital signage software should run

The post for Tuesday 29 Dec 2026 (ticket B9lrdecJg0tnwi55cTZC, asked for by Rob on 24 Dec 2026): how a retailer should choose where digital signage software runs, written while the December 2026 attacks on signage platforms are news. It is the topic of that week's weekly blog run (ticket weekly-blog-2026-12-28, Monday 28 Dec, 10:00 am Sydney time), which uses this draft and does not write a second post: it re-checks the sources for newer vendor statements, changes the section "What happened in December" on the draft if they moved, makes a fresh no-login preview link and raises the one Staff Kanban approval ticket for Rob. Nothing goes live without that approval. If that run already has another topic, this is the post for Tuesday 5 Jan 2027 (`date_gmt` 2027-01-04T20:00:00Z). The preview is WordPress draft **11842**, made by the build through `ph-blog/create-post` as `ph-mcp`; its content is this text converted to the blog's blocks (the "In short" box, `##` headings, two bulleted lists with bold lead-ins, one pull quote, the "One thing to do this quarter" box, the closing CTA, Related and Sources), read back identical. Everything below the line is the post body word for word in markdown.

- **Title**: Self-hosted or shared cloud? Where your digital signage software should run
- **Slug**: `self-hosted-or-shared-cloud-digital-signage`
- **Excerpt** (the /blog/ card, the twin's summary and the blog section of `/llms.txt`): After the December 2026 attacks on signage platforms, retailers are asking where their screens' software should run. Four questions for any vendor, the honest downsides of self-hosting, and when vendor-hosted is right.
- **Category**: Stores & Experience (`stores-experience`, existing; the same as the earlier digital signage post), standalone (no `ph_series`)
- **Author**: Rob Geerdink (WordPress user 7282, set on the draft)
- **Go live**: 7:00am Tue 29 Dec 2026 Sydney = **2026-12-28T20:00:00Z**, only if Rob approves before then. The weekly run's publish step calls `ph-blog/update-post` on draft 11842 with `status` `publish` and that `date_gmt`.
- **Comments and pingbacks**: closed (`create-post` closes both; read back)
- **Featured image**: media 10151, `ph-blog-hero-real-time-personalisation-in-store-v2.jpg` (1680x944): a shopper looking at a digital screen at a store entrance; the screen shows a fashion picture. No text, logos or brands, and no blank screen. **Reused from the Media Library**: the build session had no image tool. It is also the hero of "Real-time personalisation doesn't stop at the website"; the approval ticket says so, and a new generic in-store hero (lit screens showing content, no text) can be uploaded with `ph-blog/upload-image` before publishing.
- **Visibility question**: retail-digital-signage-14 (Self-hosted digital signage software for retail chains). The question is asked in the first paragraph and answered in the first two, and "Self-hosted digital signage" is in the title and an H2.
- **Sources, and how each was read on 24 Dec 2026**:
  - December 2026, the first provider (cloud accessed on 19 December, an unauthorised app pushed to players, blank screens, contact details accessed, restored from a backup taken before the incident): https://invidis.com/news/2026/12/cms-yodeck-recovers-after-serious-security-incident/ (21 Dec 2026), opened by the build.
  - Two other platforms targeted, and the press report that more were reached: https://invidis.com/news/2026/12/breaking-cms-providers-under-attack-digital-signage-industry-on-alert/ (22 Dec 2026), opened by the build. It says one provider "confirmed to invidis that they also have been attacked" and another "has reported that it has been under constant attack"; the count of platforms is that article's report of the first provider's analysis, and the post gives no number.
  - "The attempt did not succeed" and "can't confirm" the list: https://www.screenly.io/blog/2026/12/22/december-2026-digital-signage-attacks/ (22 Dec 2026). **Not opened by the build**: that site is outside the build session's network settings, so it was read through web search limited to that domain, as the vendor pages of the security ticket were. The weekly run or the deploy opens it, or takes those two sentences out.
  - April 2025 (phishing, a user account on a customer-managed installation, screen content changed): https://invidis.com/news/2025/04/canada-serious-digital-signage-hack/, opened by the build. The post gives no number of screens.
  - Personalisation Hub (your own AWS account, not multi-tenant, no shared database, nothing about stores, campaigns or customers held by Personalisation Hub, IP restrictions optional and every address has access until one is active): the Help Centre article "Where is my data stored and how is the platform secured?" (`faq/data/articles/faq-art-security-and-data.json`).
- **The security wording** is `sec_claim()` and `sec_mirror()` from `snippets/ph-industry-enhancements/security-claim.php`, word for word (the test compares them).
- **Left out on purpose**: every vendor's name in the copy and link text (a source link's address may hold one); numbers of platforms, devices, screens and customers; cryptomining and botnets; the first provider's certification and its management's quote about it (a quote is searchable, so it names the vendor); "unhackable", "the most secure", any certification, and any claim that Personalisation Hub could not be attacked ("No platform is immune to an attack, mine included"). The December incident is not used as proof that self-hosting is safer: the April 2025 one was on a customer-run installation, and the post says so.
- **Naming rules**: no client, prospect, brand, retailer or competitor names; no "the only platform"; British spelling; no long dashes. The post does not link the alternatives pages.
- **Call to action**: the standard Try Free with AWS line (the tracking link of the previous post, since a build cannot make a new one) and the demo link.

---

> **In short.** Self-hosted digital signage software runs in a retail chain's own cloud account, behind its own firewalls. A shared cloud platform runs on the vendor's. Neither is automatically safer, so choose by who you want holding the keys and doing the work.
>
> - Ask any signage vendor four questions: where it's hosted, who can push code to your players, who holds your data and how it's restored.
> - Self-hosting gives you control, and it gives you the work. A vendor-hosted platform is the right choice for plenty of retailers.

Should a retail chain self-host its digital signage software, or use a shared cloud platform? My honest answer: it depends on who you want to carry the risk, and who you trust to do the work.

Self-hosted means the software runs in your own cloud account, inside your own security perimeter. Shared cloud means it runs on the vendor's platform, alongside their other customers. Both can be run well. Both can be run badly.

## What happened in December

On 19 December 2026, an unauthorised party got into the cloud infrastructure of a large digital signage provider and used it to push an unauthorised app to customers' players. Screens went blank, and customer contact details were accessed ([invidis, 21 December 2026](https://invidis.com/news/2026/12/cms-yodeck-recovers-after-serious-security-incident/)). The provider took its platform offline and restored it from a backup taken before the incident ([invidis, 21 December 2026](https://invidis.com/news/2026/12/cms-yodeck-recovers-after-serious-security-incident/)).

Two other platforms have since said they were targeted ([invidis, 22 December 2026](https://invidis.com/news/2026/12/breaking-cms-providers-under-attack-digital-signage-industry-on-alert/)). One of them reports that the attempt did not succeed ([the vendor's statement, 22 December 2026](https://www.screenly.io/blog/2026/12/22/december-2026-digital-signage-attacks/)). A press report says more platforms were reached ([invidis, 22 December 2026](https://invidis.com/news/2026/12/breaking-cms-providers-under-attack-digital-signage-industry-on-alert/)), and at least one vendor says it can't confirm that ([the vendor's statement, 22 December 2026](https://www.screenly.io/blog/2026/12/22/december-2026-digital-signage-attacks/)), so I won't repeat it as fact.

That's what the sources say as I write, on 24 December 2026, and the facts are still moving. I'm not naming anyone. No platform is immune to an attack, mine included.

## This doesn't prove self-hosting is safer

I run a self-hosted platform, so it would suit me to say "host it yourself" and stop there. The evidence doesn't support that. In April 2025, attackers got into a digital signage network in Canada through phishing and changed what its screens showed. A user account was hacked, not the signage software, and the customer ran that installation itself ([invidis, April 2025](https://invidis.com/news/2025/04/canada-serious-digital-signage-hack/)).

> Where the software runs changes who carries the risk. It doesn't remove it.

## Four questions to ask any signage vendor

- **Where is it hosted?** In the vendor's cloud, shared with their other customers, or in an account you own? In which region?
- **Who can push code to my players?** In December the platform itself was the route to the screens. Ask who can send software to your devices, and what stops a change you didn't approve.
- **Who holds my data?** Contact details, store locations, content, schedules and the connections to your other systems. Ask what the vendor keeps, and how you'd be told if someone got to it.
- **How is it restored?** Which backups exist, who has tested a restore, and how long your screens would be dark.

Ask me the same four.

## Self-hosted digital signage: what you get, and what it costs you

My position hasn't changed. If you want signage that runs behind your own firewalls, inside your own security perimeter, to minimise your exposure to cyber attacks, Personalisation Hub is the right choice. If you are happy with shared infrastructure, a vendor-hosted platform may suit you. The reasoning is on our [digital signage page](https://personalisationhub.com/digital-signage/).

Personalisation Hub runs in your own AWS account. It isn't multi-tenant, there's no shared database, and we don't hold your store, campaign or customer data. Our Help Centre explains [where your data is stored and how the platform is secured](https://personalisationhub.com/support-centre/getting-started/where-is-my-data-stored-and-how-is-the-platform-secured/).

Self-hosting has real downsides, and you should hear them from me:

- **The work is yours.** Your cloud account, your updates, your backups, your monitoring. Someone on your team has to own it.
- **Your accounts are the way in.** April 2025 showed that. Protect every login and restrict who can reach the platform. On ours, IP restrictions are optional, and until you switch one on, every address has access.
- **Nobody is watching for you.** A vendor-hosted platform comes with a team whose job is to spot trouble. Self-hosted, that team is yours.

## When a vendor-hosted platform is the right choice

Plenty of the time. If you have a handful of stores, no cloud or security team, and screens that show promotions without touching customer data, a vendor-hosted platform is probably right for you. You get updates, monitoring and recovery from people who do it full time. In December, it was the provider's own team that restored the service from backup.

Self-hosting suits a retail chain that already runs its own cloud, has a security team with rules about where data lives, and wants its screens connected to loyalty, stock or sales data.

**One thing to do this quarter.** Send your signage vendor the four questions and ask for the answers in writing. Then check who in your own business holds the logins.

**[Try Free with AWS](https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76?trk=59c672e4-15c4-4782-aee9-4352db108809&sc_channel=el&source=personalisationhub)**  
Or [book a demo](https://calendly.com/rob-offline2online/30min) to see it running on your own screens.

Related on Personalisation Hub: [Digital Signage](https://personalisationhub.com/digital-signage/), [Where is my data stored and how is the platform secured?](https://personalisationhub.com/support-centre/getting-started/where-is-my-data-stored-and-how-is-the-platform-secured/), [Your screens are a month out of date: digital signage after the playlist](https://personalisationhub.com/digital-signage-after-the-playlist/).

Sources: [invidis, report on the security incident at a digital signage provider (21 December 2026)](https://invidis.com/news/2026/12/cms-yodeck-recovers-after-serious-security-incident/); [invidis, update on the attacks on digital signage platforms (22 December 2026)](https://invidis.com/news/2026/12/breaking-cms-providers-under-attack-digital-signage-industry-on-alert/); [A targeted vendor's own statement on the December 2026 attacks (22 December 2026)](https://www.screenly.io/blog/2026/12/22/december-2026-digital-signage-attacks/); [invidis, report on the digital signage hack in Canada (April 2025)](https://invidis.com/news/2025/04/canada-serious-digital-signage-hack/); [Personalisation Hub Help Centre, Where is my data stored and how is the platform secured?](https://personalisationhub.com/support-centre/getting-started/where-is-my-data-stored-and-how-is-the-platform-secured/).
