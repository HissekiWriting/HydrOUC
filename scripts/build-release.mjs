import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artifacts = path.join(root, 'artifacts');
const cache = path.join(artifacts, 'cache');
const lock = JSON.parse(fs.readFileSync(path.join(root, 'release/upstream.lock.json'), 'utf8'));
const systemLock = JSON.parse(fs.readFileSync(path.join(root, 'release/system-packages.lock.json'), 'utf8'));

function sha256(file) {
  const hash = createHash('sha256');
  const descriptor = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    while (true) {
      const length = fs.readSync(descriptor, buffer, 0, buffer.length, null);
      if (!length) break;
      hash.update(buffer.subarray(0, length));
    }
  } finally {
    fs.closeSync(descriptor);
  }
  return hash.digest('hex');
}

function run(command, args, options = {}) {
  const windowsNpm = process.platform === 'win32' && command.toLowerCase().endsWith('npm.cmd');
  const result = spawnSync(windowsNpm ? 'npm' : command, args, {
    cwd: root,
    encoding: 'utf8',
    shell: windowsNpm,
    stdio: options.capture ? 'pipe' : 'inherit',
    env: process.env,
  });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed with ${result.status}`);
  return result.stdout?.trim() || '';
}

function git(args) {
  return run('git', args, { capture: true });
}

function copy(source, target) {
  fs.cpSync(source, target, {
    recursive: true,
    dereference: false,
    preserveTimestamps: true,
    filter: (item) => !item.includes(`${path.sep}.git${path.sep}`),
  });
}

function artifact(relative) {
  const file = path.join(cache, relative);
  assert.ok(fs.existsSync(file), `缺少发行物缓存：${path.relative(root, file)}`);
  return file;
}

function verify(file, expected) {
  const actual = sha256(file);
  assert.equal(actual, expected, `${path.basename(file)} 摘要不一致`);
}

function walk(directory, base = directory) {
  const result = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...walk(full, base));
    else if (entry.isFile()) result.push(full);
  }
  return result;
}

const node = lock.runtimeCandidates.find((item) => item.name === 'node');
const mongo = lock.runtimeCandidates.find((item) => item.name === 'mongodb');
const judge = lock.components.find((item) => item.name === 'go-judge');
const nodeArchive = artifact(path.basename(new URL(node.artifact.url).pathname));
const mongoPackage = artifact(path.basename(new URL(mongo.artifact.url).pathname));
const judgeArchive = artifact(path.basename(new URL(judge.artifact.url).pathname));
verify(nodeArchive, node.artifact.sha256);
verify(mongoPackage, mongo.artifact.sha256);
verify(judgeArchive, judge.artifact.sha256);
assert.ok(Array.isArray(systemLock.packages) && systemLock.packages.length > 0, '系统软件包锁为空');
const systemPackages = systemLock.packages.map(([name, version, architecture, filename, size, expected]) => {
  assert.ok(Number.isSafeInteger(size) && size > 0, `${name} 大小无效`);
  assert.match(expected, /^[a-f0-9]{64}$/, `${name} 缺少 SHA-256`);
  const file = path.join(cache, '..', 'system-debs', filename);
  assert.ok(fs.existsSync(file), `缺少系统软件包：${filename}`);
  assert.equal(fs.statSync(file).size, size, `${filename} 大小不一致`);
  verify(file, expected);
  return { name, version, architecture, filename, file, sha256: expected };
});

const sourceCommit = git(['rev-parse', 'HEAD']);
const dirty = Boolean(git(['status', '--porcelain', '--untracked-files=no']));
const requestedId = process.argv.find((item) => item.startsWith('--id='))?.slice(5);
const releaseId = requestedId || `${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}-${sourceCommit.slice(0, 7)}${dirty ? '-dirty' : ''}`;
if (!/^[A-Za-z0-9._-]+$/.test(releaseId)) throw new Error('release-id 只能包含字母、数字、点、下划线和连字符');
const output = path.join(artifacts, releaseId);
assert.equal(fs.existsSync(output), false, `目标发布目录已经存在：${output}`);
fs.mkdirSync(output, { recursive: true });

copy(path.join(root, 'packages/hydrouc-site'), path.join(output, 'app/addons/hydrouc-site'));
copy(path.join(root, 'deploy'), path.join(output, 'deploy'));
fs.mkdirSync(path.join(output, 'dist'), { recursive: true });
for (const file of [nodeArchive, mongoPackage, judgeArchive]) copy(file, path.join(output, 'dist', path.basename(file)));
fs.mkdirSync(path.join(output, 'dist/ubuntu-packages'), { recursive: true });
for (const item of systemPackages) copy(item.file, path.join(output, 'dist/ubuntu-packages', item.filename));
copy(path.join(root, 'release/system-packages.lock.json'), path.join(output, 'release/system-packages.lock.json'));

const runtime = path.join(output, 'app/runtime');
fs.mkdirSync(runtime, { recursive: true });
for (const name of ['package.json', 'package-lock.json', 'test-dependency-overrides.cjs']) {
  copy(path.join(root, 'runtime', name), path.join(runtime, name));
}
copy(path.join(root, 'runtime/vendor'), path.join(runtime, 'vendor'));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
run(npm, [
  'ci', '--prefix', runtime, '--ignore-scripts', '--os=linux', '--cpu=x64', '--no-audit', '--no-fund',
]);
assert.ok(fs.existsSync(path.join(runtime, 'node_modules/@esbuild/linux-x64')), 'Linux 运行依赖缺少 esbuild-linux-x64');
assert.equal(fs.existsSync(path.join(runtime, 'node_modules/@esbuild/win32-x64')), false, 'Linux 发布不得含有 win32 原生依赖');

const manifest = {
  schemaVersion: 1,
  releaseId,
  createdAt: new Date().toISOString(),
  sourceCommit,
  sourceDirty: dirty,
  target: lock.target,
  runtime: {
    node: { version: node.version, archive: `dist/${path.basename(nodeArchive)}`, sha256: node.artifact.sha256 },
    mongodb: { version: mongo.version, archive: `dist/${path.basename(mongoPackage)}`, sha256: mongo.artifact.sha256 },
    goJudge: { version: judge.tag, archive: `dist/${path.basename(judgeArchive)}`, sha256: judge.artifact.sha256 },
  },
  application: {
    runtimeLock: 'app/runtime/package-lock.json',
    addon: 'app/addons/hydrouc-site',
    dependencyTarget: 'linux-x64',
  },
  systemPackages: {
    lock: 'release/system-packages.lock.json',
    count: systemPackages.length,
    directory: 'dist/ubuntu-packages',
    compilers: ['g++ 13.3', 'gcc 13.3', 'OpenJDK 21.0.13.1 headless'],
    python: 'Ubuntu 24.04 installed python3 3.12.3-0ubuntu2.1; checked before installation',
  },
  state: 'built-pending-linux-integration-and-sandbox-acceptance',
};
fs.writeFileSync(path.join(output, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

const sums = walk(output)
  .filter((file) => path.basename(file) !== 'SHA256SUMS')
  .map((file) => `${sha256(file)}  ${path.relative(output, file).replaceAll('\\', '/')}`)
  .sort((left, right) => left.slice(66).localeCompare(right.slice(66)));
fs.writeFileSync(path.join(output, 'SHA256SUMS'), `${sums.join('\n')}\n`);

const archive = path.join(artifacts, `${releaseId}.tar.gz`);
assert.equal(fs.existsSync(archive), false, `发布归档已经存在：${archive}`);
run('tar', ['-czf', archive, '-C', artifacts, releaseId]);
console.log(JSON.stringify({ releaseId, output, archive, files: sums.length + 1, archiveBytes: fs.statSync(archive).size }, null, 2));
