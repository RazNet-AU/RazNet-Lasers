// Pre-flight for signed release builds. electron-builder signs the app, the NSIS installer and
// the uninstaller automatically when one of these is configured:
//   * CSC_LINK (path/URL/base64 of a .pfx/.p12 code-signing certificate) + CSC_KEY_PASSWORD
//   * WIN_CSC_LINK + WIN_CSC_KEY_PASSWORD (Windows-specific override)
//   * an EV certificate on a hardware token selected via CSC_NAME / certificateSubjectName
// See docs/RELEASE.md.
const env = process.env;
const ok = (env.CSC_LINK || env.WIN_CSC_LINK) ? !!(env.CSC_KEY_PASSWORD || env.WIN_CSC_KEY_PASSWORD) : !!env.CSC_NAME;
if (!ok) {
  console.error('Code signing is not configured. Set CSC_LINK + CSC_KEY_PASSWORD (or WIN_CSC_LINK / CSC_NAME). See docs/RELEASE.md.');
  process.exit(1);
}
console.log('Code signing configured – the installer will be signed with SHA-256 and timestamped.');
