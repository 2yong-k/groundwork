# Setup

Run once per session, before the interview.

## 1. document-skills

Anthropic's `document-skills` plugin (Apache-2.0) holds the `pptx`, `docx`, `xlsx` and `pdf` skills that build the files. groundwork does not depend on it, so groundwork loads without it; it is installed the first time this skill needs it, after the user says yes.

- **Installed:** its skills show among your available skills as `document-skills:pptx`, `document-skills:docx` and so on. When unsure, run `claude plugin list --json` and look for `document-skills@anthropic-agent-skills`. When a copy synced from the user's claude.ai account also shows (as `anthropic-skills:<format>`), use the `document-skills` one.
- **Listed but disabled** (`"enabled": false` in that list): ask, then run `claude plugin enable document-skills@anthropic-agent-skills` and reload as below.
- **Missing:** say what it is and what installing it does: it adds Anthropic's skills marketplace from GitHub (`anthropics/skills`) when it is not added yet, and installs the plugin for this user. Ask. On yes, run:
  1. `claude plugin marketplace list`; when it lists no `anthropic-agent-skills`, run `claude plugin marketplace add anthropics/skills`.
  2. `claude plugin install document-skills@anthropic-agent-skills`.

  Then ask the user to type `/reload-plugins` (you cannot run it) and after it any message, such as "done", because the command alone does not bring you back; go on once `document-skills:<format>` shows among your skills. When a command fails, show its output and give the user the same line to run at the prompt with `!` in front.
- **No:** say that the file cannot be built without it. Offer to settle the interview, the outline and the three directions as sentences (STYLE.md) now, and save them as `<name>.brief.md` where the document will go, so a later run builds from that file.

## 2. Render tools

Every sample and every built file is checked as page images, so two tools are needed: LibreOffice (`soffice`) converts the file to PDF and Poppler's `pdftoppm` turns the PDF into images. Check them with `soffice --version` and `pdftoppm -v`. When one is missing, give the user the install line for their OS and wait:

- macOS: `brew install --cask libreoffice` and `brew install poppler`.
- Debian or Ubuntu: `sudo apt install libreoffice poppler-utils`.
- Windows: `winget install --id TheDocumentFoundation.LibreOffice -e`; for Poppler, `winget search poppler` shows the package to install.

An installer may not put `soffice` on PATH: when `soffice --version` still fails after the install, use the full path, /Applications/LibreOffice.app/Contents/MacOS/soffice on macOS or C:\Program Files\LibreOffice\program\soffice.exe on Windows, and put that folder on PATH for the commands document-skills runs.

On macOS, every command that runs LibreOffice, document-skills' scripts included, gets the environment variable `FONTCONFIG_FILE` set to the full path of `macos-fonts.conf` beside this file. Without it headless LibreOffice reads none of the Mac's fonts, and Korean, Japanese and Chinese text comes out as empty gaps in the images and in an exported PDF. Do not set it on Windows or Linux.

Without the render tools the file can still be built, but it is unchecked: say so at hand-over.

document-skills names the packages it uses (npm `pptxgenjs` or `docx`; Python `openpyxl`, `python-pptx`, `pypdf`, `reportlab` and others; `pandoc`) and calls them preinstalled, which holds in Claude's own sandbox but often not on the user's machine. Its scripts need Python 3.10 or later: run `python3`, `python` or, on Windows, `py -3` with `--version` (the one macOS ships is 3.9) and, when it is missing or older, give the install line: `brew install python`, `sudo apt install python3 python3-venv` or `winget install --id Python.Python.3.13 -e`. Before the first package install, say what will be installed and from where (the npm registry, PyPI) and ask. Install npm packages in the work folder and Python packages in a virtual environment made in the work folder; never into the user's project or the system Python.

## 3. Fonts

pptx, docx and xlsx files do not carry their fonts: the reader's machine draws the text with the fonts it has, and a missing one falls back to another face (or, for Korean, to boxes). So the font follows the reader's machine, asked in the interview:

- Korean text: `Malgun Gothic` on Windows, `Apple SD Gothic Neo` on macOS, `Noto Sans CJK KR` on Linux.
- Other scripts: a font the reader's OS ships for that script.
- Readers on more than one OS: use the font of the OS most readers have and name the other OS's font in the style note. Unknown: Malgun Gothic for Korean. In both cases also deliver a PDF, which carries its fonts.
- When the reader's font is not on this machine, a render here shows a substitute face. That is expected: keep the reader's font, leave room in text boxes for a wider face, and say at hand-over that the render used a substitute.
- A PDF built directly embeds its fonts, so a font file the user supplies can be used there (PDF.md).

## 4. studio

When `studio:studio` shows among your skills, the studio plugin can make images for the document; STYLE.md asks about it at the sample step. When it does not show, the document uses no generated images.
