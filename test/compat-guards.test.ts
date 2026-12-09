import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

interface LoadedClientBundle {
  loaderId: string;
  requiredModules: string[];
  activeIntervals: Set<ReturnType<typeof setInterval>>;
  clearSandboxTimers: () => void;
  exports: {
    name?: string;
    inject?: string[];
    apply?: (ctx: unknown) => void;
  };
}

const DSH_BASELINE_PLATFORM_MODULES = new Set([
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
]);

function loadBuiltClientBundle(): LoadedClientBundle {
  const code = readFileSync(join(root, 'lib/client.js'), 'utf8');
  let registered: { id: string; factory: (req: (id: string) => unknown) => Record<string, unknown> } | undefined;
  const requiredModules: string[] = [];

  const reactStub = {
    Fragment: Symbol('Fragment'),
    createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props, children }),
    createContext: () => ({ Provider: () => null }),
    useCallback: (fn: unknown) => fn,
    useContext: () => ({ confirm: async () => false, toast: () => undefined }),
    useEffect: () => undefined,
    useMemo: (fn: () => unknown) => fn(),
    useRef: (current: unknown) => ({ current }),
    useState: (initial: unknown) => [typeof initial === 'function' ? (initial as () => unknown)() : initial, () => undefined],
    useSyncExternalStore: (_sub: unknown, snap: () => unknown) => snap(),
  };
  const jsxRuntimeStub = {
    Fragment: reactStub.Fragment,
    jsx: (type: unknown, props: unknown) => ({ type, props }),
    jsxs: (type: unknown, props: unknown) => ({ type, props }),
  };
  const reactDomClientStub = {
    createRoot: () => ({ render() {}, unmount() {} }),
  };

  const activeIntervals = new Set<ReturnType<typeof setInterval>>();
  const activeTimeouts = new Set<ReturnType<typeof setTimeout>>();

  const sandbox: Record<string, unknown> = {
    console,
    setTimeout: (fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      const id = setTimeout(() => {
        activeTimeouts.delete(id);
        fn(...args);
      }, ms);
      id.unref?.();
      activeTimeouts.add(id);
      return id;
    },
    clearTimeout: (id: ReturnType<typeof setTimeout>) => {
      activeTimeouts.delete(id);
      clearTimeout(id);
    },
    setInterval: (fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      const id = setInterval(fn, ms, ...args);
      id.unref?.();
      activeIntervals.add(id);
      return id;
    },
    clearInterval: (id: ReturnType<typeof setInterval>) => {
      activeIntervals.delete(id);
      clearInterval(id);
    },
    URL,
    URLSearchParams,
    TextDecoder,
    atob,
    document: {
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '', style: {}, setAttribute() {}, removeAttribute() {}, appendChild() {}, addEventListener() {}, remove() {} }),
      head: { appendChild() {} },
      body: { appendChild() {} },
      querySelector: () => null,
      addEventListener() {},
      removeEventListener() {},
      hidden: false,
    },
  };
  const clearSandboxTimers = (): void => {
    for (const id of activeIntervals) clearInterval(id);
    activeIntervals.clear();
    for (const id of activeTimeouts) clearTimeout(id);
    activeTimeouts.clear();
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.__ModuleLoader__ = {
    load(registration: { id: string; factory: (req: (id: string) => unknown) => Record<string, unknown> }) {
      registered = registration;
    },
  };

  vm.runInNewContext(code, sandbox, { filename: 'lib/client.js' });
  assert.ok(registered, 'lib/client.js must call window.__ModuleLoader__.load(...)');

  const exportsObj = registered.factory((modId: string) => {
    requiredModules.push(modId);
    if (modId === 'react') return reactStub;
    if (modId === 'react/jsx-runtime') return jsxRuntimeStub;
    if (modId === 'react-dom/client') return reactDomClientStub;
    throw new Error(`unexpected external require in lib/client.js: ${modId}`);
  });

  return {
    loaderId: registered.id,
    requiredModules,
    activeIntervals,
    clearSandboxTimers,
    exports: exportsObj as LoadedClientBundle['exports'],
  };
}

describe('DSH 0.2.2-rc.5 / 0.2.3-alpha.4 兼容性回归守卫', () => {
  it('package.json dsh.client.inject 包含 slots 且不含 dsh-better-sidebar / betterSidebar', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      name: string;
      dsh?: { client?: { inject?: string[]; platform?: string }; bundle?: { patch?: string } };
      exports?: Record<string, string>;
    };
    const inject = pkg.dsh?.client?.inject ?? [];
    assert.ok(inject.includes('slots'), 'dsh.client.inject 必须包含 slots');
    assert.ok(!inject.includes('dsh-better-sidebar'), 'dsh.client.inject 不得包含 dsh-better-sidebar');
    assert.ok(!inject.includes('betterSidebar'), 'dsh.client.inject 不得包含 betterSidebar');
    assert.equal(pkg.dsh?.client?.platform, 'web');
    assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
    assert.equal(pkg.exports?.['./client'], './lib/client.js');
  });

  it('src/client.ts 模块级 inject 含 slots 且不含 betterSidebar', () => {
    const src = readFileSync(join(root, 'src/client.ts'), 'utf8');
    const match = src.match(/const\s+inject(?:\s*:\s*[^=]+)?\s*=\s*\[([^\]]*)\]/);
    assert.ok(match, 'src/client.ts 必须声明模块级 const inject = [...]');
    const items = [...match[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
    assert.ok(items.includes('slots'), 'src/client.ts inject 必须包含 slots');
    assert.ok(!items.includes('betterSidebar'), 'src/client.ts inject 不得包含 betterSidebar（会导致纯原生宿主永久 pending）');
    assert.ok(!items.includes('dsh-better-sidebar'), 'src/client.ts inject 不得包含 dsh-better-sidebar');
  });

  it('构建产物 lib/client.js 符合 ModuleLoader 与 DSH 0.2.2-rc.5 / 0.2.3-alpha.4 sidebarRightTabs + slots 契约', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name: string };
    const loaded = loadBuiltClientBundle();

    assert.equal(loaded.loaderId, pkg.name);
    for (const mod of loaded.requiredModules) {
      assert.ok(DSH_BASELINE_PLATFORM_MODULES.has(mod), `仅允许依赖 DSH 平台基线模块, 实际 require: ${mod}`);
    }
    assert.deepEqual(Array.from(loaded.exports.inject ?? []), ['slots']);
    assert.equal(typeof loaded.exports.apply, 'function');

    let registeredDef: {
      id: string;
      kind: string;
      priority?: string;
      title: (address: string) => string;
      guide?: readonly { id?: string; order: number; title: () => string; icon?: (props: { size?: number; className?: string }) => unknown }[];
    } | undefined;
    let typeDisposed = 0;
    let betterSidebarCalls = 0;
    let injectedDeps: readonly string[] = [];
    const slotRegistrations: { slot: string; spec: Record<string, unknown>; component: unknown; disposed: number }[] = [];
    const rootCleanups: (() => void)[] = [];
    const innerCleanups: (() => void)[] = [];

    const tabsService = {
      register(def: NonNullable<typeof registeredDef>) {
        registeredDef = def;
        return () => { typeDisposed += 1; };
      },
    };
    const slotsService = {
      inject(slotName: string, fn: () => (() => void) | void) {
        const dispose = fn();
        return () => {
          dispose?.();
        };
      },
      register(spec: Record<string, unknown>, component: unknown) {
        const rec = { slot: String(spec.name), spec, component, disposed: 0 };
        slotRegistrations.push(rec);
        return () => { rec.disposed += 1; };
      },
    };

    const ctx = {
      slots: slotsService,
      betterSidebar: {
        registerTab() {
          betterSidebarCalls += 1;
          return () => {};
        },
      },
      effect(fn: () => (() => void) | void) {
        const d = fn();
        if (typeof d === 'function') rootCleanups.push(d);
      },
      inject(
        deps: readonly string[],
        fn: (inner: { get(name: string): unknown; effect(f: () => (() => void) | void): void; slots: typeof slotsService }) => void,
      ) {
        injectedDeps = deps;
        fn({
          get: (k) => (k === 'sidebarRightTabs' ? tabsService : undefined),
          effect: (f) => {
            const d = f();
            if (typeof d === 'function') innerCleanups.push(d);
          },
          slots: slotsService,
        });
        return {
          dispose() {
            while (innerCleanups.length) innerCleanups.pop()?.();
          },
        };
      },
    };

    try {
      loaded.exports.apply!(ctx);

      assert.deepEqual(Array.from(injectedDeps), ['sidebarRightTabs', 'sidebarRight']);
      assert.equal(betterSidebarCalls, 0, '原生右侧栏就绪时不应再注册 better-sidebar');
      assert.ok(registeredDef, '必须注册 sidebarRightTabs 类型');
      assert.equal(registeredDef.id, 'dsh-github-workbench');
      assert.equal(registeredDef.kind, 'github-workbench');
      assert.equal(registeredDef.priority, 'extension');
      assert.equal(registeredDef.title('sidebar://github-workbench'), 'GitHub 工作台');
      assert.ok(Array.isArray(registeredDef.guide) && registeredDef.guide.length === 1);
      assert.equal(typeof registeredDef.guide[0].id, 'string');
      assert.ok((registeredDef.guide[0].id ?? '').length > 0, 'DSH 0.2.2+ 要求 guide[].id 为非空字符串');
      assert.equal(registeredDef.guide[0].order, 55);
      assert.equal(registeredDef.guide[0].title(), 'GitHub 工作台');
      assert.ok(registeredDef.guide[0].icon?.({ size: 22, className: 'test-cls' }));

      assert.equal(slotRegistrations.length, 2);
      const bodyReg = slotRegistrations.find((r) => r.slot === 'sidebar.right.pane.tab');
      const titleReg = slotRegistrations.find((r) => r.slot === 'sidebar.right.pane.tab.title');
      assert.ok(bodyReg && titleReg);
      assert.equal(bodyReg.spec.key, 'dsh-github-workbench');
      assert.equal(titleReg.spec.key, 'dsh-github-workbench');

      // 验证 NativeBody 消费 useTabInfo().tab.visible（折叠/非激活时 visible=false）
      const NativeBody = bodyReg.component as (props: { sessionId?: string; useTabInfo?: () => { tab: { visible: boolean } } }) => {
        props: { sessionId: string; visible: boolean };
      };
      const hiddenEl = NativeBody({ sessionId: 'sess-1', useTabInfo: () => ({ tab: { visible: false } }) });
      assert.equal(hiddenEl.props.sessionId, 'sess-1');
      assert.equal(hiddenEl.props.visible, false);
      const fallbackEl = NativeBody({ sessionId: 'sess-2' });
      assert.equal(fallbackEl.props.sessionId, 'sess-2');
      assert.equal(fallbackEl.props.visible, true);

      // 验证 HMR（仅释放 injected 子 fiber）与整插件卸载幂等清理
      assert.equal(innerCleanups.length, 1, '原生注册清理应绑定到 injected.effect');
      innerCleanups.pop()?.();
      assert.equal(typeDisposed, 1);
      assert.equal(bodyReg.disposed, 1);
      assert.equal(titleReg.disposed, 1);

      // 整插件卸载时二次调用 disposer 必须幂等，且清理全部定时器（含 inbox 轮询）
      while (rootCleanups.length) rootCleanups.pop()?.();
      assert.equal(typeDisposed, 1);
      assert.equal(bodyReg.disposed, 1);
      assert.equal(titleReg.disposed, 1);
      assert.equal(loaded.activeIntervals.size, 0, '卸载后不应残留未清理的 setInterval');
    } finally {
      while (rootCleanups.length) rootCleanups.pop()?.();
      loaded.clearSandboxTimers();
    }
  });
});
