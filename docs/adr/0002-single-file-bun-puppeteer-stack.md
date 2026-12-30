# Single-file distribution with Bun and Puppeteer-core

The tool must run on any Windows x64 machine from one executable with no runtime installs, while storing mutable state in a `data/` folder created next to it. We compile a TypeScript app with `bun build --compile`, embedding the local web UI and using `bun:sqlite`, and drive the machine's installed Chrome or Edge via Puppeteer-core over CDP because Playwright's driver does not bundle cleanly into one file.

## Considered Options

- **Playwright + Node**: rejected; driver/browser packaging breaks the single-file requirement.
- **Go or Rust single binary with chromedp/chromiumoxide**: rejected; no toolchain on the dev machine and the UI would still be a second language.
- **Python + PyInstaller**: rejected; slow startup and antivirus false positives.
- **Bun single executable + Puppeteer-core + system Chrome/Edge**: chosen; feasibility to be confirmed by a small spike before full implementation.
