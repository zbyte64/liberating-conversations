# Content guideline: Liberating Structures text

**The guideline:** describe structures in our own words, link to the canonical LS page.

That is the whole rule. Everything below explains how to apply it.

## Why

Liberating Structures' published text is licensed CC BY-NC. That license is
non-commercial and not GPLv3-compatible, so we cannot copy it into a GPLv3 repository —
and we should not even closely paraphrase it. The canon lives at
[liberatingstructures.com](https://www.liberatingstructures.com/); our job is to make the
structures work in software, not to re-publish a book.

See `../NOTICE` for the attribution we do give, and `adr/0012-licensing.md` for the
decision record.

## Rules for structure content

1. **No copied text.** Do not paste, translate, or lightly reword prompts, invitations,
   step descriptions, "tips", "variations", or illustrations from
   liberatingstructures.com, the Liberating Structures book, or any other LS derivative.
2. **Write for the software.** Describe what the engine needs to run the structure:
   steps, groupings, durations that _we_ choose as defaults, artifact types, and
   carry-over rules. Keep it functional and short.
3. **Author our own prompts.** Every invitation prompt we ship is written by us for this
   product. Keep them neutral in tone and avoid borrowing LS's signature phrasing
   verbatim.
4. **Always link.** Each structure definition has a `canonicalUrl` pointing at its page on
   liberatingstructures.com. Every structure view shows a "Read the original" link.
5. **Name only to identify.** Using a structure's name (e.g. "1-2-4-All") to refer to the
   pattern is fine and expected. Do not present the name as our own.
6. **Attribution stays visible.** The footer attribution and `NOTICE` are not removable
   from the public instance.
7. **Durations and timings are ours.** Published timings are suggestions; record what we
   ship as a product default, and do not claim it is the LS-sanctioned timing.
8. **When in doubt, write less.** A shorter description in our own words beats a longer
   one that drifts toward copying.

## Review checklist for a structure PR

- [ ] The definition contains no text lifted from an LS source (compare side by side).
- [ ] `canonicalUrl` points at the structure's page on liberatingstructures.com.
- [ ] Prompts are original wording, authored for this application.
- [ ] Attribution in `NOTICE` and the app footer are intact in the UI that shows the
      structure.
- [ ] The reviewer notes the source they compared against (URL + date) in the PR.

## Non-LS content

Meeting-chat copy, UI strings, documentation, and agent prompts written for this product
are covered by the repository's licenses (GPLv3 for code, MIT for `spec/`); the guideline
above only constrains anything that would otherwise reproduce Liberating Structures text.
