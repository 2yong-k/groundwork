# PDF

## Questions

- Printed or read on screen? The page size, and bleed when a print shop prints it.
- A new form to fill in? Recommend xlsx or docx: document-skills' pdf skill fills an existing PDF form but does not create form fields. Filling an existing form is not a new document: hand it to document-skills directly.
- Will anyone edit it later? Then recommend building it as docx or pptx and exporting the PDF, so the user keeps an editable source; a PDF built directly is for a fixed layout.

## To hand document-skills:pdf

The outline, the content, the page setup, the style note and the fonts. A PDF built directly embeds its fonts: register a font file that holds every script the text uses before any text is drawn (the built-in PDF fonts hold no Korean). reportlab, which document-skills draws with, takes only fonts with TrueType outlines, so Apple SD Gothic Neo (macOS) and Noto Sans CJK KR (Linux) do not register. For Korean, use Malgun Gothic (`malgun.ttf`) on Windows; elsewhere install the npm package `@expo-google-fonts/noto-sans-kr` (Noto Sans KR as static `.ttf` files, free to embed) in the work folder, on the yes SETUP.md asks for before a package install; or use a font file the user gives, or build it as docx and export the PDF. Other Google Fonts families come the same way, as `@expo-google-fonts/<family>`.

## Check

Every page rendered with `pdftoppm` and looked at, and Poppler's `pdffonts` listing every font with yes in its emb column.
