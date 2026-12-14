import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const tar = require('../compat/tar-node-pre-gyp') as {
  extract: (options: Record<string, unknown>) => NodeJS.WritableStream & Promise<void>;
  create: (
    options: Record<string, unknown>,
    files: string[],
    callback?: (error: Error | null) => void,
  ) => Promise<void>;
};

async function tempDir() {
  return mkdtemp(path.join(tmpdir(), 'waylan-tar-'));
}

test('node-pre-gyp install pipe extracts gzip with strip and onentry', async () => {
  const root = await tempDir();
  try {
    const src = path.join(root, 'src', 'pkg');
    mkdirSync(src, { recursive: true });
    writeFileSync(path.join(src, 'hello.txt'), 'ok');
    const archive = path.join(root, 'pkg.tar.gz');
    execFileSync('tar', ['-czf', archive, '-C', path.join(root, 'src'), 'pkg']);
    const out = path.join(root, 'out');
    mkdirSync(out);
    const seen: string[] = [];
    await new Promise<void>((resolve, reject) => {
      createReadStream(archive)
        .pipe(
          tar.extract({
            cwd: out,
            strip: 1,
            onentry(entry: { path: string }) {
              seen.push(entry.path);
            },
          }),
        )
        .on('close', () => resolve())
        .on('error', reject);
    });
    assert.equal(await readFile(path.join(out, 'hello.txt'), 'utf8'), 'ok');
    assert.ok(seen.some((entry) => entry.endsWith('hello.txt')));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('node-pre-gyp package callback creates an archive tar 8 can read back', async () => {
  const root = await tempDir();
  try {
    const src = path.join(root, 'module');
    mkdirSync(src);
    writeFileSync(path.join(src, 'addon.node'), 'binary');
    writeFileSync(path.join(src, '.hidden'), 'skip');
    const archive = path.join(root, 'staged.tar.gz');
    await new Promise<void>((resolve, reject) => {
      tar.create(
        {
          portable: false,
          gzip: true,
          file: archive,
          cwd: root,
          filter(entry: string) {
            return path.basename(entry)[0] !== '.';
          },
        },
        ['module'],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    const out = path.join(root, 'roundtrip');
    mkdirSync(out);
    await tar.extract({ file: archive, cwd: out, strip: 1 });
    assert.equal(await readFile(path.join(out, 'addon.node'), 'utf8'), 'binary');
    await assert.rejects(stat(path.join(out, '.hidden')));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('piped extraction does not write a parent-relative path outside cwd', async () => {
  const root = await tempDir();
  try {
    const archive = path.join(root, 'escape.tar.gz');
    const script = `
import tarfile
archive, = __import__('sys').argv[1:]
with tarfile.open(archive, 'w:gz') as tar:
    info = tarfile.TarInfo('../escape.txt')
    data = b'pwned'
    info.size = len(data)
    tar.addfile(info, __import__('io').BytesIO(data))
    info = tarfile.TarInfo('pkg/ok.txt')
    data = b'kept'
    info.size = len(data)
    tar.addfile(info, __import__('io').BytesIO(data))
`;
    execFileSync('python3', ['-c', script, archive]);
    const out = path.join(root, 'out');
    mkdirSync(out);
    await new Promise<void>((resolve, reject) => {
      createReadStream(archive)
        .pipe(tar.extract({ cwd: out, strip: 1 }))
        .on('close', () => resolve())
        .on('error', reject);
    });
    await assert.rejects(stat(path.join(root, 'escape.txt')));
    await assert.rejects(stat(path.join(out, '..', 'escape.txt')));
    assert.equal(await readFile(path.join(out, 'ok.txt'), 'utf8'), 'kept');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('installed node-pre-gyp resolves the adapter and tar 8.1.8', () => {
  const npg = createRequire(require.resolve('@mapbox/node-pre-gyp/package.json'));
  const resolved = npg.resolve('tar/package.json');
  const adapter = require(resolved) as { name: string; version: string };
  assert.equal(adapter.name, 'tar-node-pre-gyp-compat');
  const real = createRequire(resolved)('tar8/package.json') as { name: string; version: string };
  assert.equal(real.name, 'tar');
  assert.equal(real.version, '8.1.8');
  const versioning = npg('./lib/util/versioning.js') as { evaluate: unknown };
  assert.equal(typeof versioning.evaluate, 'function');
  const main = npg('./lib/node-pre-gyp.js') as { Run: unknown };
  assert.equal(typeof main.Run, 'function');
});
