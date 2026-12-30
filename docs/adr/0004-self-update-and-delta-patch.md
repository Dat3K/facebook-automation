# Self-update via signed GitHub manifest and binary delta patch

Users update the portable `facebook-group-publisher.exe` from inside the UI without re-downloading the whole binary on every release. The app checks an Ed25519-signed `latest.json` hosted on `main` of the public GitHub repo `Dat3K/facebook-automation`, downloads the matching binary delta patch (`FGPATCH1`) from GitHub Releases, applies it to the running `.exe`, verifies the resulting file's SHA-256 and size, and swaps binaries through a detached PowerShell helper that restarts the new exe on the same localhost port (`FB_PORT`) without opening a new tab (`FB_NO_OPEN=1`) and rolls back if the new exe exits immediately. When no patch matches the current version and executable SHA-256, or the patch fails, the app falls back to downloading the full `.exe`. Installing is blocked while a Campaign is running or paused because restarting stops active Campaigns.

## Considered Options

- **Full-exe download only**: rejected because every release would cost ~117 MB per user.
- **Separate UI-only updates** (loading `web-dist` from disk): rejected because server changes still require a new `.exe`, and mixed UI/server versions would need their own compatibility contract.
- **Delta patch on the running `.exe`** (the `ZTPATCH1` algorithm from zalo-tool, ported as `FGPATCH1`): chosen; downloads are typically tens to hundreds of KB, verified by SHA-256, with automatic full-download fallback.
- **Ed25519-signed manifest on top of HTTPS**: chosen because the GitHub feed/release host must not be able to push arbitrary executables; the private key stays local in `.update-signing-key` (gitignored) and the public key is baked into `package.json`.
- **Auto-update framework** (Squirrel/electron-updater): rejected; the app is a single Bun-compiled `.exe` with no installer runtime.

## Consequences

- Changing the feed URL or signing key requires a rebuild; already-distributed exes keep pointing at the old feed.
- The first release with the updater (v1.0.0) is a full download; delta patches only help subsequent releases.
- The PowerShell apply helper is launched through `cmd /c start` because Bun's detached child processes did not reliably outlive the parent on Windows.
- `latest.json` lives in the repo root on `main`; raw.githubusercontent.com caches it for up to ~5 minutes, so checks right after publishing may briefly see the previous manifest.
