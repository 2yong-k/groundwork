---
name: document
description: "Use when the user wants a new document made: a deck, report, proposal, one-pager, handout, spreadsheet, model or form, as pptx, docx, xlsx or pdf, from scratch or from notes, data or an old file to be remade. For a new document, use this rather than the pptx, docx, xlsx or pdf skill of document-skills, which it calls to build the file. Interviews for the reader, purpose, content and feel, gets the outline approved, shows three rendered style samples to pick from, then builds the file through document-skills and checks every page. Not for a small edit to an existing file (a typo, one number, one row), converting, merging or splitting files, filling in an existing form or pulling content out of one: those go to document-skills directly."
argument-hint: "[format and purpose, such as: pptx investor update for Q3]"
---

# Document

Makes a new document that looks made for its own reader and purpose, as pptx, docx, xlsx or pdf. This skill asks and settles: who reads it, what it must achieve, what goes in it, how it should feel. Anthropic's `document-skills` plugin builds the file: call `document-skills:<format>` (pptx, docx, xlsx or pdf) through the Skill tool at the build steps.

Skill directory: `${CLAUDE_SKILL_DIR}`. Read the topic files below with the Read tool by absolute path, only when a step names them.

## What it is for

- A new document, or a remake of an old one, in one of the four formats. When the user names no format, recommend one from how it is used: presented live, pptx; read alone and edited later, docx; numbers that people type into or recalculate, xlsx; a fixed layout to send or print, pdf.
- Not a small edit to an existing file (a typo, one number, one row), and not converting, merging or splitting files, filling in an existing form or pulling content out of one: hand those to `document-skills:<format>` with no interview.
- When the user says to skip the questions, ask only for the format and the reader, build one direction drawn as STYLE.md says, and list what you assumed at hand-over.
- Not a product made of documents that keeps growing (a Notion workspace, a docs site, a content library): that is a project; suggest `/groundwork:new`, whose not-code route covers it.
- Talk with the user in their language; write the document in the language its reader reads.

## The failure to avoid

A document that looks like every other one with only the text changed. Its look comes from this document's content, reader and purpose (STYLE.md), never from a stock theme, the format's default look, or the last document made, unless the user asks to match an earlier one in the same series (its style note, below).

## Rules

- One question per message, each with your recommended answer and the reason for it, so the user can take it or push back. Skip what the user already said.
- Every number, name, date and quote comes from what the user gave: files, pasted tables, a connected tool, or a source the user names. never invent one: leave a visible blank such as `[Q3 revenue]` and list every blank at hand-over.
- A document is checked only once it has been rendered to page images and looked at (step 6). Without the render tools of SETUP.md, say it is unchecked; never call it checked.
- Generated images come only through the `studio` plugin and the quote the user approves there (STYLE.md); this skill never calls an image service itself.
- Samples, conversions and page images go in a work folder of their own (a new folder under the OS temp directory), never in the user's folder, and the render commands run there, so a cleanup of old images touches only that folder.
- Save where the user says; by default in the current folder, with a file name that says what the document is.

## Flow

1. **Setup.** Read SETUP.md: document-skills installed (installed on the user's yes when missing), the render tools, fonts, and whether `studio` is installed.
2. **Interview.** When an earlier run left a `<name>.brief.md` for this document (SETUP.md), start from it. In this order:
   - who reads it, and what they should do after reading (decide, approve, sign, fill in, learn)
   - how it is used: presented live, sent and read alone, printed, filled in, opened on a phone
   - the content: what exists already (files, notes, data, an old version) and where each number comes from
   - the feel, in the user's own words, and any reference: a file, a site, an image, a brand guide
   - limits: brand rules, length, the date it is needed, and the reader's machine (Windows, Mac, both, unknown)

   Then the format's own questions: PPTX.md, DOCX.md, XLSX.md or PDF.md.
3. **Structure.** Show the outline for approval before any styling: slide by slide (its title and the one point it makes), section by section, or sheet by sheet (inputs, calculations, outputs). Change it until the user approves it.
4. **Samples.** Read STYLE.md: three clearly different directions drawn from this document, each built small and rendered, shown side by side on one page, `samples.html` in the work folder (each sample's images under its sentence of intent), which you open for the user with `node "${CLAUDE_SKILL_DIR}/../new/tools/open.mjs" <path>`: images you read are shown only to you. When it prints `opened: no`, give the user the page's path. The user picks one or mixes them. Without the render tools, each direction on that page is an HTML mock (its palette, type and a cover layout), and the real render follows once the tools are installed. The generated-image question is asked here when `studio` is installed.
5. **Build.** Call `document-skills:<format>` and hand it the approved outline, the content, the style note, the fonts and the blanks. Follow its rules for the file work (its scripts, its gotchas, its QA), and this document's style note where they differ on the look. When the readers are on more than one OS or an unknown one, also export the PDF (SETUP.md), or say at hand-over that it could not be made without LibreOffice.
6. **Check.** Render every slide, page or printed sheet to images (convert to PDF with `soffice --headless "-env:UserInstallation=<file URL of a new folder in the work folder>" --convert-to pdf --outdir <work folder> <file>`, whose own profile keeps it working while LibreOffice is open; then `pdftoppm`) and look at each one. On macOS put `FONTCONFIG_FILE="${CLAUDE_SKILL_DIR}/macos-fonts.conf"` in front of that command (SETUP.md says why). When that command hangs on Linux, as in a sandbox that blocks Unix sockets, use `scripts/office/soffice.py` from document-skills' pptx, docx or xlsx folder with the same `--headless --convert-to pdf`; that script does not run on Windows. Fix text that overflows or is clipped, overlaps, a missing glyph (a box, or a gap where text should be), low contrast, an empty placeholder, and anything that breaks the chosen style; render again after each fix. When the reader's font is not on this machine, the render shows a substitute face: keep the reader's font (SETUP.md), leave room for a wider face, and say so at hand-over. The format file adds its own checks.
7. **Hand over.** The file's path; the PDF when one was made; the style note; every blank and assumption; anything not checked and why.

## The style note

Save the chosen direction as `<name>.style.md` beside the document: its one-line intent, palette (hex values), fonts for each reader OS, type sizes, layout grid, graphic language, density, the image source, and which sample it came from. A later document in the same series reads it to match. An unrelated document does not reuse it: its look starts from its own content.

## Remaking an existing file

Read the old file first (document-skills reads all four formats) and take its content as the source. Ask whether its look is kept, refreshed or replaced; kept goes from step 3 to step 5 with a style note written from the old file; the other two run step 4.
