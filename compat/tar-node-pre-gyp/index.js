'use strict';

const path = require('node:path');
const { Writable } = require('node:stream');
const tar8 = require('tar8');

function absoluteCwd(cwd) {
  return path.resolve(cwd || process.cwd());
}

// node-pre-gyp@2.0.3 passes a path string to tar.create({ filter }).
// tar 8 calls filter(path, entry).
function wrapFilter(filter) {
  if (typeof filter !== 'function') return filter;
  return (filePath, entry) => (filter.length >= 2 ? filter(filePath, entry) : filter(filePath));
}

// package.js: tar.create(options, files, callback)
function create(options = {}, files = [], callback) {
  const opts = { ...options, cwd: absoluteCwd(options.cwd) };
  if (opts.filter) opts.filter = wrapFilter(opts.filter);
  const pending = Promise.resolve().then(() => tar8.create(opts, files));
  if (typeof callback === 'function') {
    pending.then(
      () => callback(null),
      (error) => callback(error),
    );
  }
  return pending;
}

// install.js pipes a gzip stream into tar.extract({ cwd, strip, onentry }).
// testpackage.js uses tar.extract({ file, cwd, strip, onentry }).then(...).
// tar 8 returns a promise and reads `file` or `input`; it is not a Node stream.
function extract(options = {}) {
  const cwd = absoluteCwd(options.cwd);
  if (options.file || options.input) return tar8.extract({ ...options, cwd });
  const chunks = [];
  return new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      callback();
    },
    final(callback) {
      tar8
        .extract({
          input: Buffer.concat(chunks),
          cwd,
          strip: options.strip,
          onEntry: options.onentry || options.onEntry,
        })
        .then(
          () => callback(),
          (error) => callback(error),
        );
    },
  });
}

module.exports = {
  ...tar8,
  create,
  c: create,
  extract,
  x: extract,
};
