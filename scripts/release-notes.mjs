// Prints the CHANGELOG.md section for a version tag (e.g. v1.1.0) – used as GitHub release notes.
import fs from 'node:fs';
import path from 'node:path';

const tag = (process.argv[2] || '').replace(/^v/, '');
const text = fs.readFileSync(path.resolve(import.meta.dirname, '../CHANGELOG.md'), 'utf8');
const sections = text.split(/^## /m).slice(1);
const section = sections.find((s) => s.startsWith(`v${tag}`) || s.startsWith(tag));
const body = section ? section.split('\n').slice(1).join('\n').trim() : `Release ${tag}. See CHANGELOG.md.`;
process.stdout.write(`${body}\n\nInstaller checksums: see SHA256SUMS.txt.\n`);
