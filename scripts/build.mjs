// Packages the extension into store-ready zips. No dependencies; Node 22.2+.
//
//   node scripts/build.mjs                  -> uses the version in manifest.json
//   node scripts/build.mjs --version 1.2.0  -> stamps that version into the packages
//
// Output (dist/ is wiped first):
//   dist/chrome/   dist/decodedlinks-<version>-chrome.zip
//   dist/firefox/  dist/decodedlinks-<version>-firefox.zip
//
// Each package gets a manifest with only the keys its browser understands.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

const argVersion = process.argv.includes('--version') ? process.argv[process.argv.indexOf('--version') + 1] : null;
const source = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const version = (argVersion || source.version).replace(/^v/, '');
if (!/^\d+(\.\d+){0,3}$/.test(version)) {
  console.error(`Invalid version "${version}": use 1-4 dot-separated integers, e.g. 1.2.0`);
  process.exit(1);
}

const TARGETS = {
  chrome: {
    exclude: [],
    manifest(m) {
      delete m.browser_specific_settings;
      delete m.background.scripts;
      return m;
    },
  },
  firefox: {
    exclude: ['src/offscreen.html', 'src/offscreen.js'], // offscreen API is Chrome-only
    manifest(m) {
      delete m.minimum_chrome_version;
      delete m.background.service_worker;
      m.permissions = m.permissions.filter((p) => p !== 'offscreen');
      return m;
    },
  },
};

const INCLUDE = ['src', 'icons', 'LICENSE']; // plus the generated manifest.json

function listFiles(dir) {
  if (fs.statSync(path.join(ROOT, dir)).isFile()) return [dir];
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    return e.isDirectory() ? listFiles(rel) : [rel];
  });
}

// ---------------------------------------------------------------- minimal zip writer

function zip(entries) {
  const DOS_TIME = 0, DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01: reproducible builds
  const locals = [], centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const stored = deflated.length >= data.length;
    const body = stored ? data : deflated;
    const crc = zlib.crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(stored ? 0 : 8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + body.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

// ---------------------------------------------------------------- build

fs.rmSync(DIST, { recursive: true, force: true });

for (const [name, target] of Object.entries(TARGETS)) {
  const manifest = target.manifest(structuredClone({ ...source, version }));
  const files = INCLUDE.flatMap(listFiles).filter((f) => !target.exclude.includes(f)).sort();
  const entries = [
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2) + '\n') },
    ...files.map((f) => ({ name: f, data: fs.readFileSync(path.join(ROOT, f)) })),
  ];

  const outDir = path.join(DIST, name);
  for (const { name: rel, data } of entries) {
    fs.mkdirSync(path.dirname(path.join(outDir, rel)), { recursive: true });
    fs.writeFileSync(path.join(outDir, rel), data);
  }
  const zipPath = path.join(DIST, `decodedlinks-${version}-${name}.zip`);
  fs.writeFileSync(zipPath, zip(entries));
  console.log(`${path.relative(ROOT, zipPath)}  (${entries.length} files, ${fs.statSync(zipPath).size} bytes)`);
}
