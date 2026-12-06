// Fails unless package.json, Cargo.toml and tauri.conf.json agree on one version
// and, when a tag is given, the tag is "v" followed by that version.
// Usage: node tools/check-version.mjs [tag]
import fs from 'node:fs';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const cargoVersion = () => {
  const section = read('Cargo.toml').split(/^\[/m).find(part => part.startsWith('workspace.package]'));
  return section?.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
};
const versions = {
  'package.json': JSON.parse(read('package.json')).version,
  'Cargo.toml': cargoVersion(),
  'src-tauri/tauri.conf.json': JSON.parse(read('src-tauri/tauri.conf.json')).version,
};
const unique = [...new Set(Object.values(versions))];
if (unique.length !== 1 || !unique[0]) {
  console.error('Versions differ:', versions);
  process.exit(1);
}
const tag = process.argv[2];
if (tag && tag !== `v${unique[0]}`) {
  console.error(`Tag ${tag} does not match version ${unique[0]}. Expected v${unique[0]}.`);
  process.exit(1);
}
console.log(`Version ${unique[0]}${tag ? ` matches tag ${tag}` : ' is consistent'}.`);
