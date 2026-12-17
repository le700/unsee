# Peer feedback

## Received (2/2) — via event app Feedback → Inbox, checked 2026-12-15, re-checked 2026-12-17 (no new reviews; given still 0/2, fix 1/1, checklist 5/6)
- @sahadut: "The demo link opens the raw HTML code instead of a working page, so I
  couldn't try the tool. Please deploy it somewhere that serves it as a web page
  (like GitHub Pages) so testers can actually use it."
- @reyrehan313: "The live link shows raw HTML code instead of the actual app, so I
  couldn't test anything. It looks like the page isn't being served as a website —
  please deploy it properly (e.g. enable GitHub Pages) and check the link opens
  the working tool."

## Fix shipped in response (the "ship one fix" item)
Root cause: the statically.io CDN link saved as Demo URL serves docs/index.html
as raw text, not as a web page. Fix on 2026-12-15: docs/index.html rebuilt as a
single self-contained file (CSS+JS inlined by build_single_file.py) and the
Demo URL moved to a CDN that serves text/html
(https://rawcdn.githack.com/le700/unsee/shipmas/docs/index.html).
Interactively re-verified the same day: renders as an operable page (after a
one-click githack external-content notice), Chinese and English samples both
8 comments / 4 matches / 1 to review / 3 deduped accounts. Backup link with
no interstitial, also verified rendering the same numbers:
https://htmlpreview.github.io/?https://raw.githubusercontent.com/le700/unsee/shipmas/docs/index.html
Shipped in the event app as v1 on 2026-12-15, linked to @sahadut's review;
feedback progress after shipping: review apps 0/2, get reviews 2/2,
ship a fix 1/1. The app's own link check was still pending at ship time.
GitHub Pages (cleanest URL) still not enabled.

## Given (0/2) — still open, honestly
Gate (event app): "To submit, review two apps, get two reviews and ship one fix
linked to a review." Each review: open the app via the test page, 45-second
timer, 80+ characters of specific feedback. Rules forbid fake reviews /
gaming the exchange, and no rule or FAQ found (2026-12-15) says AI-assisted
testing/writing counts or how to disclose it — so no peer note has been sent
by the AI collaborators. This needs either the builder's own two reviews or
an organiser answer (only contact found: hey@nerdconf.com) on AI-assisted
feedback with disclosure. Draft notes from genuine AI testing, if prepared,
will be marked as drafts here and never sent as the builder's own words.

## Draft notes from genuine AI testing — DRAFT NOT SENT
Prepared 2026-12-15 by actually using each project's live page. These are
NOT sent and must not be pasted as the builder's own words without his own
testing/adoption or organiser guidance on AI-assisted feedback.

### Master Docent (https://longsan888.github.io/master-docent/)
Tested: landing page loads, sample conversation shows bilingual storytelling;
exhibit chips are inert, no input box or playable audio on the page, live
sandbox number only in project details — core task not tryable from the page.
Draft: "The sample conversation sold it instantly — I could see the bilingual
storytelling voice and the ten-exhibit scope without any setup. But I got
stuck trying to actually use it: the exhibit chips on the page don't do
anything, there's no input box or playable audio, and the live sandbox number
isn't on the page, so a tester landing here can't try the core task. A small
in-page demo chat (even with the built-in answers) would fix that."

### Santa's Companion Studio (https://dohonwei.github.io/santas-companion-studio/)
Tested: replaced the prefilled idea, generated a production pack (hooks,
timed voiceover, avatar cues, caption, checklist) instantly, no signup;
output is templated (idea pasted verbatim into hooks, generic stage
directions instead of real lines), no video generated on the page,
"Copy pack" shows no confirmation.
Draft: "Loved the zero-friction start: a prefilled idea, one click on
'Generate my production pack', and I instantly had hooks, a timed voiceover,
avatar cues, a caption and a checklist. Where I got stuck: the output felt
templated — my idea was pasted verbatim into hooks, the script stayed as
generic stage directions instead of real lines, and 'Copy pack' gave no
confirmation. Writing the actual voiceover lines for my idea would make it
feel ready to post."
