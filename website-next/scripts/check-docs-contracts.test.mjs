import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateDocsContracts, extractControlledRepoPaths } from './check-docs-contracts.mjs';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const realWebNextRoot = path.dirname(scriptsDir);
const realRepoRoot = path.dirname(realWebNextRoot);

/**
 * 构造最小合法的沙盒仓库 + website-next 目录树，用于独立测试各类违规阻断分支。
 */
function createMinimalFixture(overrides = {}) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-contracts-test-'));
  const webRoot = path.join(tmpRoot, 'website-next');

  const write = (relToTmp, content) => {
    const full = path.join(tmpRoot, relToTmp);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };

  // 最小客户端仓库受控文件
  write('apps/client/package.json', JSON.stringify({ name: 'hbut-client', version: '1.5.0' }));
  write('apps/client/src/App.vue', '<template><div/></template>');
  write('scripts/guard_sensitive_uploads.mjs', '// ok');

  // 最小站点路由：/、/privacy、/releases、/search、/docs、/docs/quick-start
  for (const r of [
    'src/app/page.tsx',
    'src/app/privacy/page.tsx',
    'src/app/releases/page.tsx',
    'src/app/search/page.tsx',
    'src/app/docs/page.tsx',
    'src/app/docs/quick-start/page.tsx',
  ]) {
    write(`website-next/${r}`, 'export default function Page() { return null; }');
  }

  write(
    'website-next/src/content/docsFacts.ts',
    overrides.docsFacts ??
      `export const PRODUCT_FACTS = { version: '1.5.0', versionTag: 'v1.5.0' } as const;`,
  );
  write(
    'website-next/src/content/home.ts',
    overrides.home ??
      `import { PRODUCT_FACTS } from './docsFacts'; export const CURRENT_VERSION = PRODUCT_FACTS.versionTag;`,
  );
  write(
    'website-next/src/content/docsNav.ts',
    overrides.docsNav ??
      `export const docsNavSections = [{ title: '开始', links: [{ label: '总览', path: '/docs' }, { label: '快速开始', path: '/docs/quick-start' }] }];
export const defaultRecommendedDocs = [{ label: '快速开始', path: '/docs/quick-start', desc: 'ok' }];
export const recommendedReadingByPath = { '/docs': [{ label: '快速开始', path: '/docs/quick-start', desc: 'ok' }] };`,
  );
  write(
    'website-next/src/views/docs/Overview.tsx',
    overrides.overview ??
      `const cards = [{ title: '快速开始', path: '/docs/quick-start', desc: 'ok' }];
export default function Overview() { return <section><h2 id="intro">Intro</h2></section>; }`,
  );
  write(
    'website-next/src/views/docs/QuickStart.tsx',
    overrides.quickStart ??
      `import Link from 'next/link';
export default function QuickStart() {
  return (
    <div>
      <DocSection id="install" title="安装"><code>apps/client/src/App.vue</code></DocSection>
      <DocSection id="next" title="下一步"><Link href="/docs">返回</Link></DocSection>
    </div>
  );
}`,
  );
  write(
    'website-next/src/views/docs/ReferenceIndex.tsx',
    overrides.refIndex ??
      `const rows = [
  ['Overview.tsx', '/docs', '总览'],
  ['QuickStart.tsx', '/docs/quick-start', '快速开始'],
];
const paths = [['scripts/guard_sensitive_uploads.mjs', '守卫']];
export default function ReferenceIndex() { return null; }`,
  );
  // 补齐 ReferenceIndex 自身对应路由（若开启）或保持两路由一致：不放 ReferenceIndex.tsx 除非加路由
  fs.rmSync(path.join(webRoot, 'src/views/docs/ReferenceIndex.tsx'), { force: true });
  if (overrides.refIndex) {
    write('website-next/src/app/docs/reference/page.tsx', 'export default function P(){return null;}');
    write('website-next/src/views/docs/ReferenceIndex.tsx', overrides.refIndex);
  }

  write(
    'website-next/src/views/_parts/secondary/searchIndex.ts',
    overrides.searchIndex ??
      `export const SEARCH_INDEX = [
  { title: '首页', description: '', url: '/', keywords: [] },
  { title: '发布', description: '', url: '/releases', keywords: [] },
  { title: '隐私', description: '', url: '/privacy', keywords: [] },
  { title: '文档', description: '', url: '/docs', keywords: [] },
  { title: '快速开始', description: '', url: '/docs/quick-start', keywords: [] },
];`,
  );
  write('website-next/src/views/Privacy.tsx', overrides.privacy ?? 'export default function Privacy(){return null;}');
  write(
    'website-next/public/sitemap.xml',
    overrides.sitemap ??
      `<?xml version="1.0" encoding="UTF-8"?><urlset>
  <url><loc>https://hbut.6661111.xyz/</loc></url>
  <url><loc>https://hbut.6661111.xyz/releases</loc></url>
  <url><loc>https://hbut.6661111.xyz/privacy</loc></url>
  <url><loc>https://hbut.6661111.xyz/search</loc></url>
  <url><loc>https://hbut.6661111.xyz/docs</loc></url>
  <url><loc>https://hbut.6661111.xyz/docs/quick-start</loc></url>
</urlset>`,
  );
  write('website-next/README.md', overrides.readme ?? '# website-next');
  write('website-next/DESIGN.md', overrides.design ?? '# design');

  return { tmpRoot, webRoot };
}

test('真实仓库全部 30 篇文档与全站五方路由契约 100% 通过校验', () => {
  const res = evaluateDocsContracts({
    repoRoot: realRepoRoot,
    webNextRoot: realWebNextRoot,
  });
  assert.equal(res.ok, true, `真实仓库契约不应报错: ${res.errors.join('; ')}`);
  assert.equal(res.stats.docRoutes, 30);
  assert.ok(res.stats.verifiedRepoPathCount >= 350);
});

test('新增 /docs 路由漏配 docsNav / Overview / searchIndex / sitemap 时硬门禁精准阻断', () => {
  const { tmpRoot, webRoot } = createMinimalFixture();
  try {
    const newPage = path.join(webRoot, 'src/app/docs/new-topic/page.tsx');
    fs.mkdirSync(path.dirname(newPage), { recursive: true });
    fs.writeFileSync(newPage, 'export default function NewPage(){return null;}');

    const res = evaluateDocsContracts({ repoRoot: tmpRoot, webNextRoot: webRoot });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('docsNav.ts 侧栏与实际 /docs 路由不一致')));
    assert.ok(res.errors.some((e) => e.includes('Overview.tsx 卡片与 /docs/* 子路由不一致')));
    assert.ok(res.errors.some((e) => e.includes('searchIndex.ts 与全站可检索路由不一致')));
    assert.ok(res.errors.some((e) => e.includes('public/sitemap.xml 与全站静态路由不一致')));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('文档引用不存在的仓库源码死路径或原生裸 <a href="/docs/..."> 时硬门禁阻断', () => {
  const { tmpRoot, webRoot } = createMinimalFixture({
    quickStart: `export default function QuickStart() {
      return <div>
        <a href="/docs">裸链接</a>
        <code>apps/client/src-tauri/src/non_existent_dead_file.rs</code>
      </div>;
    }`,
  });
  try {
    const res = evaluateDocsContracts({ repoRoot: tmpRoot, webNextRoot: webRoot });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('原生裸 <a href="/...">')));
    assert.ok(res.errors.some((e) => e.includes('non_existent_dead_file.rs')));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('混入历史错误禁用词或页内重复 <DocSection id> 时硬门禁阻断', () => {
  const { tmpRoot, webRoot } = createMinimalFixture({
    quickStart: `export default function QuickStart() {
      return <div>
        <DocSection id="dup" title="A">RollRoll520 与 Vant 4</DocSection>
        <DocSection id="dup" title="B">重复锚点</DocSection>
      </div>;
    }`,
  });
  try {
    const res = evaluateDocsContracts({ repoRoot: tmpRoot, webNextRoot: webRoot });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('重复的页内章节锚点 id="dup"')));
    assert.ok(res.errors.some((e) => e.includes('RollRoll520')));
    assert.ok(res.errors.some((e) => e.includes('Vant 4')));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('extractControlledRepoPaths 支持 {a,b} 枚举展开、漏前缀 crates 捕获与通配占位符回退父目录', () => {
  const paths = extractControlledRepoPaths(
    '参见 `website/modules-src/<id>/module.json`、`website/modules-src/{a,b}/App.vue`、`crates/hbut-domain/Cargo.toml` 与 `apps/client/scripts/patch_*.py`。',
  );
  assert.deepEqual(paths.sort(), [
    'apps/client/scripts/',
    'crates/hbut-domain/Cargo.toml',
    'website/modules-src/',
    'website/modules-src/a/App.vue',
    'website/modules-src/b/App.vue',
  ]);
});
