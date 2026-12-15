# Peer feedback

## Received (2/2) — via event app Feedback → Inbox, checked 2026-12-15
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
(https://rawcdn.githack.com/le700/unsee/shipmas/docs/index.html), pending
interactive re-verification that the sample flow renders and runs there.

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
