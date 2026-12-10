# Style: three samples

This file exists to prevent one failure: documents that all feel the same, with only the text changed.

## Draw the directions from this document

Start from the document, not from a list of themes:

- the reader: an investor skimming on a phone is not a team reading at a desk
- the purpose: to decide, to approve, to learn, to fill in
- the material: the subject, its numbers, its images, the user's own words for the feel, the reference they gave

Write each direction first as one sentence of intent, such as "a calm, editorial report for a board that reads it alone the night before", and then choose what serves that sentence.

## Three directions that really differ

Each pair of directions differs on at least three of these:

- palette, and how much of the page the colour covers
- type: the pairing (a serif display face or a geometric sans, for example), the weights, the contrast in size
- layout system: grid and margins, full-bleed or framed, asymmetric or centred
- graphic language: photographs, generated illustration, charts as the hero, icons, type alone, shapes
- density: one point per page, or a dense page made for reference

A direction that differs from another only in colour is the same direction. A good set: one close to what the user described, one that takes it further, and one that takes a different angle the content can defend. When the user gave a reference, one direction starts from it: take its principles, not its content or its brand marks. Never reuse another document's direction unless the user asks to match it through its style note.

Defaults to leave out unless a direction calls for them: the format's default theme and chart colours, a title bar on every slide, centred bullet lists, the same blue-and-white corporate palette, purple-to-blue gradients and gradient text.

## Build and show the samples

For each direction, build a small real file through `document-skills:<format>`, with this document's real title and content (never placeholder text):

- pptx: the cover and one content slide
- docx: the first page and one body page
- xlsx: the top of the input sheet and one output with its chart
- pdf: the cover and one body page

Render each one to images (SKILL.md step 6) and show the three side by side, each with its sentence of intent and the choices that set it apart. Ask the user to pick one or to mix them ("the colour of 2, the layout of 3"); render a mix again before the build. Write the result into the style note.

## Images

- **With studio installed** (`studio:studio` among your skills): at this step, ask once whether the document should use generated images (a cover, section art, backgrounds) and about how many. On yes, run studio's own flow: studio settles the brief, gives a quote, and generates only after the user approves the quote. Use the files studio makes in the samples and the build.
- **Without studio, or on no:** the graphic language comes from type, colour, shapes, charts drawn from the data, and the user's own images. Mention once that the studio plugin can make generated images.
