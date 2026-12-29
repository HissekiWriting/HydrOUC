import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const json = (relative) => JSON.parse(read(relative));

const lock = json('release/upstream.lock.json');
assert.equal(lock.schemaVersion, 1, '锁文件 schemaVersion 必须为 1');
assert.equal(lock.state, 'candidate-blocked-security-review', '未完成安全复核前不得把锁标为可发布');
assert.equal(lock.target.architecture, 'x86_64');

const exactVersion = /^\d+\.\d+\.\d+$/;
const commit = /^[0-9a-f]{40}$/;
const names = new Set();

for (const component of lock.components) {
  assert.ok(component.name, '组件缺少名称');
  assert.ok(!names.has(component.name), `组件名称重复：${component.name}`);
  names.add(component.name);

  if (component.source === 'npm') {
    assert.match(component.version, exactVersion, `${component.name} 必须锁定精确版本`);
    assert.match(component.integrity, /^sha512-[A-Za-z0-9+/]+={0,2}$/, `${component.name} 缺少有效的 SRI 摘要`);
  } else if (component.source === 'git') {
    assert.match(component.commit, commit, `${component.name} 必须锁定完整提交散列`);
    assert.doesNotMatch(component.tag, /^(master|main|latest)$/, `${component.name} 不得追踪移动引用`);
  } else {
    assert.fail(`${component.name} 使用了未支持的来源类型`);
  }
}

for (const runtime of lock.runtimeCandidates) {
  assert.match(runtime.version, exactVersion, `${runtime.name} 必须锁定精确版本`);
  if (runtime.artifact) {
    assert.match(runtime.artifact.sha256, /^[0-9a-f]{64}$/, `${runtime.name} 发行文件必须记录 SHA-256`);
    assert.ok(runtime.artifact.url, `${runtime.name} 发行文件缺少来源`);
  }
}

const runtimePackage = json('runtime/package.json');
const runtimeLock = json('runtime/package-lock.json');
assert.equal(runtimeLock.lockfileVersion, 3, '运行依赖必须使用 npm lockfileVersion 3');

for (const component of lock.components.filter((item) => item.source === 'npm')) {
  assert.equal(
    runtimePackage.dependencies[component.package],
    component.version,
    `${component.package} 在 runtime/package.json 中与上游锁不一致`,
  );
  const resolved = runtimeLock.packages[`node_modules/${component.package}`];
  assert.ok(resolved, `传递依赖锁缺少 ${component.package}`);
  assert.equal(resolved.version, component.version, `${component.package} 的传递依赖锁版本不一致`);
  assert.equal(resolved.integrity, component.integrity, `${component.package} 的传递依赖锁摘要不一致`);
}

const configFiles = [
  'config/examples/hydro.config.json',
  'release/upstream.lock.json',
  'runtime/package.json',
  'runtime/package-lock.json',
  'package.json',
];
for (const file of configFiles) {
  assert.doesNotThrow(() => json(file), `${file} 不是有效 JSON`);
}

const ignore = read('.gitignore').split(/\r?\n/);
for (const required of ['.dev/', '.env', 'secrets/', '*.dpapi', '*.pem']) {
  assert.ok(ignore.includes(required), `.gitignore 缺少敏感材料规则：${required}`);
}

const forbiddenTrackedText = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /"private_key"\s*:/i,
];

const textExtensions = new Set(['.md', '.txt', '.json', '.yaml', '.yml', '.mjs', '.js', '.ts', '.sh']);
function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (['.git', '.dev', 'node_modules'].includes(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (textExtensions.has(path.extname(entry.name))) {
      const content = fs.readFileSync(full, 'utf8');
      for (const pattern of forbiddenTrackedText) {
        assert.ok(!pattern.test(content), `疑似私钥材料出现在 ${path.relative(root, full)}`);
      }
    }
  }
}
walk(root);

console.log(`仓库基线有效：${lock.components.length} 个上游组件，状态 ${lock.state}`);
