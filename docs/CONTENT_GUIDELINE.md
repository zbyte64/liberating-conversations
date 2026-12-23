# Content guideline: Liberating Structures text

**The guideline:** reuse Liberating Structures text freely under CC BY-SA 4.0 —
attribute it, link to the canonical page, and keep adaptations ShareAlike.

That is the whole rule. Everything below explains how to apply it.

## Why

The published text on [liberatingstructures.com](https://www.liberatingstructures.com/) is
licensed CC BY-SA 4.0. That is the same license this repository uses, so copying,
translating and adapting that text is permitted. The older CC BY-NC terms were
incompatible with the repository's GPLv3 license; that incompatibility no longer applies,
and neither does the old "write everything in our own words" rule.

The canon still lives at liberatingstructures.com. Our job is to make the structures work
in software, so we adapt the text to what the software needs rather than re-publishing it
verbatim where our own framing serves better.

See `../NOTICE` for the attribution we give, and `adr/0029-cc-by-sa-relicense.md` for the
decision record (it supersedes `adr/0012-licensing.md`).

## Rules for structure content

1. **Reuse is allowed — with attribution.** Copying, translating and adapting prompts,
   invitations, step descriptions, "tips" and "variations" from liberatingstructures.com is
   permitted. Mark adapted text as adapted and attribute Liberating Structures with a link
   to the source page.
2. **Adaptations stay CC BY-SA 4.0.** ShareAlike applies: do not relicense adapted LS text
   under more restrictive terms, and do not claim exclusive copyright over it.
3. **Check the license of non-LS sources.** The Liberating Structures book and some
   derivative works carry different terms. Do not copy from them without checking their
   license first.
4. **Always link.** Each structure definition has an `attribution.url` pointing at its page on
   liberatingstructures.com. Every structure view shows a "Read the original" link.
5. **Name only to identify.** Using a structure's name (e.g. "1-2-4-All") to refer to the
   pattern is fine and expected. Do not present the name as our own.
6. **Attribution stays visible.** The footer attribution and `NOTICE` are not removable
   from the public instance.
7. **Durations and timings are ours.** Published timings are suggestions; record what we
   ship as a product default, and do not claim it is the LS-sanctioned timing.
8. **Facilitator copy.** A structure's `promise` is one sentence (≤160 characters) saying what
   the structure makes possible; `tips` holds at most three short traps or variations
   (≤240 characters each), adapted from the source page's tips and riffs; a step's `say`
   (≤300 characters) is the words the facilitator reads aloud verbatim, while
   `facilitatorNote` remains advice.

## Review checklist for a structure PR

- [ ] Copied or adapted LS text is attributed with a link to the source page, and the
      adaptation remains CC BY-SA 4.0.
- [ ] `attribution.url` points at the structure's page on liberatingstructures.com.
- [ ] `promise` is one sentence, `tips` has at most three short items, and each `say` is
      words to read aloud, not advice.
- [ ] Attribution in `NOTICE` and the app footer are intact in the UI that shows the
      structure.
- [ ] The reviewer notes the source they compared against (URL + date) in the PR.

## Non-LS content

Meeting-chat copy, UI strings, documentation, and agent prompts written for this product
are covered by the repository's licenses (CC BY-SA 4.0 for code and content, MIT for
`spec/`); the guideline above only concerns anything that reproduces Liberating Structures
text.