# Building a release

## Automated (recommended)

* **CI** (`.github/workflows/ci.yml`) runs the typecheck, the unit tests and the production build on every push to `main` and on every pull request.
* **Releases** (`.github/workflows/release.yml`):
  1. Bump `version` in `package.json` and add a `## v<version>` section to `CHANGELOG.md`.
  2. Merge to `main`, then tag and push:

     ```bash
     git tag v1.1.0 && git push origin v1.1.0
     ```

  3. The workflow then:
     * checks that the tag matches `package.json`;
     * tests;
     * builds the installer and publishes it to GitHub Releases, together with `latest.yml`, which the in-app updater reads;
     * attaches the Stream Deck plugin and `SHA256SUMS.txt`;
     * uses the changelog section as the release notes.
* **Signing:** add `CSC_LINK` (a base64 `.pfx`) and `CSC_KEY_PASSWORD` as repository secrets, and the workflow signs automatically.

## Manual

```bash
npm install
npm test                      # run from a C:\ path (upper-case drive letter)
npm run typecheck
npm run dist                  # unsigned installer + Stream Deck plugin → release/
npm run dist:signed           # same, but refuses to run unless code signing is configured
```

Artifacts in `release/`:

| File | Purpose |
|---|---|
| `RazNet Laser Studio Setup <version>.exe` | Windows installer (NSIS, x64) |
| `net.raznet.laserstudio.streamDeckPlugin` | Stream Deck plugin; double-click it to install into the Stream Deck app |
| `win-unpacked/` | Portable, unpacked build, useful for testing |

## Code signing

electron-builder signs `RazNet Laser Studio.exe`, the installer and the uninstaller automatically when it finds a certificate. It uses SHA-256 with an RFC 3161 timestamp from DigiCert, as configured in `package.json` → `build.win.signtoolOptions`.

Choose **one** of these:

* **A `.pfx` / `.p12` certificate file** (OV code signing):

  ```powershell
  $env:CSC_LINK = "C:\secure\raznet-codesign.pfx"   # a path, https URL or base64 string
  $env:CSC_KEY_PASSWORD = "********"
  npm run dist:signed
  ```

* **An EV certificate on a hardware token:** install the token driver, then set `$env:CSC_NAME = "<certificate subject name>"`, and run `npm run dist:signed`.
* **Azure Trusted Signing:** add `build.win.azureSignOptions` (endpoint, certificateProfileName, codeSigningAccountName) and set the `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET` environment variables. See the electron-builder documentation.

Never commit certificates or passwords. In CI, provide them as encrypted secrets.

To verify a signed installer:

```powershell
Get-AuthenticodeSignature "release\RazNet Laser Studio Setup 1.0.0.exe" | Format-List
```

## Stream Deck plugin

* Source: `integrations/streamdeck/src/plugin.ts`, and the property inspector in `integrations/streamdeck/net.raznet.laserstudio.sdPlugin/ui/pi.html`.
* Build: `npm run build:streamdeck`. This generates the icons and `manifest.json`, bundles the plugin, and writes the package.
* Developer install: copy `integrations/streamdeck/net.raznet.laserstudio.sdPlugin` to `%APPDATA%\Elgato\StreamDeck\Plugins\` and restart the Stream Deck app.
* For Marketplace distribution, validate and pack with Elgato's CLI (`npx @elgato/cli validate` / `pack`).

## Release checklist

1. Bump `version` in `package.json`.
2. `npm test` and `npm run typecheck` both pass.
3. `npm run dist:signed`.
4. Smoke-test `release/win-unpacked`:
   * first-run wizard;
   * simulator output;
   * E-STOP;
   * Helios / IDN detection, if available.
5. Install the plugin package on a Stream Deck and test GO and E-STOP.
6. Publish the installer, the plugin and the release notes.
