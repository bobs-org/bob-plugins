"use strict";

function earlyInjectionScript(pluginIds) {
  const ids = JSON.stringify(Array.isArray(pluginIds) ? pluginIds : []);
  return `(() => {
    try {
      if (window.__bobPerf) return;
      const knownPlugins = ${ids};
      const state = window.__bobPerf = {
        schemaVersion: 1,
        hookEarly: document.readyState === "loading",
        installedAt: performance.now(),
        activeWindow: "startup",
        windows: [{ id: "startup", startMs: performance.now(), endMs: null }],
        longTasks: [],
        longTasksSupported: false,
        censusEnabled: true,
        restoreHooks: [],
        registrations: { dom: [], obsidian: [], observers: [], editorExtensions: [] },
        observerState: [],
        viewPluginHook: false,
        hookCoverage: { domListeners: false, obsidianEvents: false, observers: false, editorExtensions: false, viewPluginFactory: false, longTasks: false },
        failures: [],
      };
      const countByOwner = (rows, kind) => {
        const result = {};
        for (const row of rows) {
          if (kind && row.kind !== kind) continue;
          result[row.owner || "unknown"] = (result[row.owner || "unknown"] || 0) + 1;
        }
        return result;
      };
      const unknownActiveByOwner = (rows) => {
        const result = {};
        for (const row of rows) if (row.active == null) result[row.owner || "unknown"] = (result[row.owner || "unknown"] || 0) + 1;
        return result;
      };
      const ownerFromStack = () => {
        if (!state.censusEnabled) return "unknown";
        let stack = "";
        try { stack = String(new Error().stack || ""); } catch {}
        for (const id of knownPlugins) {
          if (stack.includes(id) || stack.includes(encodeURIComponent(id))) return id;
        }
        return "unknown";
      };
      const bump = (rows, owner, kind, active) => {
        const record = { owner: owner || "unknown", kind, active: active == null ? null : Boolean(active) };
        rows.push(record);
        return record;
      };
      const setInactive = (record) => { if (record) record.active = false; };

      // Long Tasks are classified by occurrence time after pending observer
      // records have been flushed. Observer callback timing is not their window.
      try {
        const NativePerformanceObserver = window.PerformanceObserver;
        if (NativePerformanceObserver && NativePerformanceObserver.supportedEntryTypes && NativePerformanceObserver.supportedEntryTypes.includes("longtask")) {
          const recordEntries = (entries) => {
            for (const entry of entries || []) {
              if (entry.duration > 50) state.longTasks.push({ durationMs: entry.duration, startMs: entry.startTime });
            }
          };
          const observer = new NativePerformanceObserver((list) => recordEntries(list.getEntries()));
          state.longTaskObserver = observer;
          state.flushLongTasks = () => recordEntries(observer.takeRecords());
          observer.observe({ type: "longtask", buffered: true });
          state.longTasksSupported = true;
          state.hookCoverage.longTasks = true;
        }
      } catch { state.failures.push("long-task-hook"); }

      // Preserve EventTarget semantics while counting listener lifetime only
      // during the startup census. Timed gestures run after census is disabled.
      try {
        const proto = window.EventTarget && window.EventTarget.prototype;
        const originalAdd = proto && proto.addEventListener;
        const originalRemove = proto && proto.removeEventListener;
        const wrappers = new WeakMap();
        const getMap = (target, type, listener) => {
          let targetMap = wrappers.get(target);
          if (!targetMap) { targetMap = new Map(); wrappers.set(target, targetMap); }
          let typeMap = targetMap.get(type);
          if (!typeMap) { typeMap = new WeakMap(); targetMap.set(type, typeMap); }
          return { typeMap, current: typeMap.get(listener) };
        };
        if (originalAdd && originalRemove) {
          proto.addEventListener = function (type, listener, options) {
            if (!state.censusEnabled || listener == null || (typeof listener !== "function" && typeof listener !== "object")) {
              return Reflect.apply(originalAdd, this, [type, listener, options]);
            }
            const signal = options && typeof options === "object" ? options.signal : null;
            if (signal && signal.aborted) return Reflect.apply(originalAdd, this, [type, listener, options]);
            const capture = typeof options === "boolean" ? options : Boolean(options && options.capture);
            const { typeMap, current } = getMap(this, String(type), listener);
            let byCapture = current;
            if (!byCapture) { byCapture = new Map(); typeMap.set(listener, byCapture); }
            if (byCapture.has(capture)) return Reflect.apply(originalAdd, this, [type, listener, options]);
            const owner = ownerFromStack();
            const oneShot = options && typeof options === "object" && options.once;
            const record = bump(state.registrations.dom, owner, String(type), oneShot || signal ? null : true);
            byCapture.set(capture, { listener, record });
            return Reflect.apply(originalAdd, this, [type, listener, options]);
          };
          proto.removeEventListener = function (type, listener, options) {
            if (listener == null) return Reflect.apply(originalRemove, this, [type, listener, options]);
            const capture = typeof options === "boolean" ? options : Boolean(options && options.capture);
            const found = getMap(this, String(type), listener).current;
            const entry = found && found.get(capture);
            if (!entry) return Reflect.apply(originalRemove, this, [type, listener, options]);
            const result = Reflect.apply(originalRemove, this, [type, listener, options]);
            setInactive(entry.record);
            found.delete(capture);
            return result;
          };
          state.hookCoverage.domListeners = true;
          state.restoreHooks.push(() => { proto.addEventListener = originalAdd; proto.removeEventListener = originalRemove; });
        }
      } catch { state.failures.push("dom-listener-hook"); }

      // Observer construction and observe/disconnect lifetimes are counted
      // separately from event listeners.
      try {
        for (const name of ["MutationObserver", "IntersectionObserver", "ResizeObserver", "PerformanceObserver"]) {
          const NativeObserver = window[name];
          if (typeof NativeObserver !== "function") continue;
          const originalDescriptor = Object.getOwnPropertyDescriptor(window, name);
          const WrappedObserver = function (...args) {
            if (!state.censusEnabled) return Reflect.construct(NativeObserver, args, NativeObserver);
            const owner = ownerFromStack();
            const instance = Reflect.construct(NativeObserver, args, NativeObserver);
            const record = bump(state.registrations.observers, owner, name, true);
            const activeTargets = new Set();
            const descriptors = Object.fromEntries(["observe", "unobserve", "disconnect"].map((method) => [method, Object.getOwnPropertyDescriptor(instance, method)]));
            const originalObserve = instance.observe;
            const originalUnobserve = instance.unobserve;
            const originalDisconnect = instance.disconnect;
            if (typeof originalObserve === "function") instance.observe = function (target, options) {
              state.registrations.observers.push({ owner, kind: name + ":observe", active: true });
              activeTargets.add(target || "<no-target>");
              record.active = true;
              return Reflect.apply(originalObserve, this, arguments);
            };
            if (typeof originalUnobserve === "function") instance.unobserve = function (target) {
              activeTargets.delete(target);
              if (activeTargets.size === 0) setInactive(record);
              return Reflect.apply(originalUnobserve, this, arguments);
            };
            if (typeof originalDisconnect === "function") instance.disconnect = function () {
              activeTargets.clear();
              setInactive(record);
              return Reflect.apply(originalDisconnect, this, arguments);
            };
            const restore = () => {
              for (const method of ["observe", "unobserve", "disconnect"]) {
                if (descriptors[method]) Object.defineProperty(instance, method, descriptors[method]);
                else delete instance[method];
              }
            };
            state.observerState.push({ owner, name, activeTargets, record, restore });
            return instance;
          };
          WrappedObserver.prototype = NativeObserver.prototype;
          Object.setPrototypeOf(WrappedObserver, NativeObserver);
          try { Object.defineProperty(window, name, { configurable: true, writable: true, value: WrappedObserver }); } catch {}
          state.restoreHooks.push(() => {
            if (originalDescriptor) Object.defineProperty(window, name, originalDescriptor);
            else Object.defineProperty(window, name, { configurable: true, writable: true, value: NativeObserver });
          });
          state.hookCoverage.observers = true;
        }
      } catch { state.failures.push("observer-hook"); }

      const wrapEmitter = (emitter) => {
        if (!emitter || typeof emitter.on !== "function" || emitter.__bobPerfEmitter) return false;
        try {
          Object.defineProperty(emitter, "__bobPerfEmitter", { value: true, configurable: true });
          const originalOn = emitter.on;
          const originalOffref = typeof emitter.offref === "function" ? emitter.offref : null;
          const onDescriptor = Object.getOwnPropertyDescriptor(emitter, "on");
          const offrefDescriptor = Object.getOwnPropertyDescriptor(emitter, "offref");
          const refs = new WeakMap();
          emitter.on = function (...args) {
            const owner = ownerFromStack();
            const result = Reflect.apply(originalOn, this, args);
            if (state.censusEnabled) {
              const record = bump(state.registrations.obsidian, owner, String(args[0] || "event"), true);
              if (result && (typeof result === "object" || typeof result === "function")) refs.set(result, record);
            }
            return result;
          };
          if (originalOffref) emitter.offref = function (ref, ...rest) {
            const record = ref && refs.get(ref);
            const result = Reflect.apply(originalOffref, this, [ref, ...rest]);
            setInactive(record);
            return result;
          };
          state.restoreHooks.push(() => {
            if (onDescriptor) Object.defineProperty(emitter, "on", onDescriptor); else delete emitter.on;
            if (originalOffref) { if (offrefDescriptor) Object.defineProperty(emitter, "offref", offrefDescriptor); else delete emitter.offref; }
          });
          return true;
        } catch { return false; }
      };
      const installAppHooks = (app) => {
        if (!app || app.__bobPerfHooks) return;
        try { Object.defineProperty(app, "__bobPerfHooks", { value: true, configurable: true }); } catch {}
        let eventHooks = 0;
        for (const emitter of [app.vault, app.workspace, app.metadataCache, app.workspace && app.workspace.metadataCache]) {
          if (wrapEmitter(emitter)) eventHooks += 1;
        }
        state.hookCoverage.obsidianEvents = eventHooks > 0;
        const workspace = app.workspace;
        if (workspace && typeof workspace.registerEditorExtension === "function" && !workspace.__bobPerfEditorHook) {
          try {
            const original = workspace.registerEditorExtension;
            const editorDescriptor = Object.getOwnPropertyDescriptor(workspace, "registerEditorExtension");
            workspace.registerEditorExtension = function (extension) {
              const owner = ownerFromStack();
              const record = state.censusEnabled ? bump(state.registrations.editorExtensions, owner, "registered", true) : null;
              const result = Reflect.apply(original, this, arguments);
              if (typeof result === "function" && record) {
                return function (...args) { setInactive(record); return Reflect.apply(result, this, args); };
              }
              return result;
            };
            state.restoreHooks.push(() => {
              if (editorDescriptor) Object.defineProperty(workspace, "registerEditorExtension", editorDescriptor);
              else delete workspace.registerEditorExtension;
            });
            Object.defineProperty(workspace, "__bobPerfEditorHook", { value: true, configurable: true });
            state.hookCoverage.editorExtensions = true;
          } catch { state.failures.push("editor-extension-hook"); }
        }
      };

      // Obsidian assigns app before loading community plugins. The setter path
      // captures registrations during that narrow startup interval; polling is
      // a fallback for releases that expose app later.
      let appDescriptor = null;
      let appValue = null;
      try {
        const descriptor = Object.getOwnPropertyDescriptor(window, "app");
        appDescriptor = descriptor || null;
        if (!descriptor || descriptor.configurable) {
          appValue = descriptor && descriptor.get ? descriptor.get.call(window) : descriptor && descriptor.value;
          Object.defineProperty(window, "app", {
            configurable: true,
            enumerable: descriptor ? descriptor.enumerable : true,
            get() { return appValue || null; },
            set(value) { appValue = value; installAppHooks(value); },
          });
          state.restoreHooks.push(() => {
            if (appDescriptor) {
              if (Object.prototype.hasOwnProperty.call(appDescriptor, "value")) Object.defineProperty(window, "app", { ...appDescriptor, value: appValue });
              else Object.defineProperty(window, "app", appDescriptor);
            } else Object.defineProperty(window, "app", { configurable: true, enumerable: true, writable: true, value: appValue });
          });
          if (appValue) installAppHooks(appValue);
        }
      } catch { state.failures.push("app-setter-hook"); }
      const appPoll = setInterval(() => {
        try {
          if (window.app) installAppHooks(window.app);
          if (window.app && window.app.workspace && window.app.workspace.layoutReady) {
            state.layoutReadyAt = performance.now();
            clearInterval(appPoll);
          }
        } catch {}
      }, 25);
      setTimeout(() => { try { clearInterval(appPoll); window.__bobPerfStopCensus(); } catch {} }, 45000);
      window.__bobPerfStopCensus = () => {
        if (!state.censusEnabled) return;
        state.censusEnabled = false;
        state.censusFinishedAt = performance.now();
        for (const observer of state.observerState) { try { observer.restore(); } catch {} }
        for (const restore of state.restoreHooks.splice(0).reverse()) { try { restore(); } catch {} }
      };

      const originalOpen = window.open;
      window.open = function (...args) {
        state.blockedExternalLaunches = (state.blockedExternalLaunches || 0) + 1;
        return null;
      };
      document.addEventListener("click", (event) => {
        const anchor = event.target && event.target.closest && event.target.closest("a[href]");
        if (!anchor) return;
        const href = String(anchor.href || "");
        if (new RegExp("^(?:https?:|mailto:|obsidian://)", "iu").test(href)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          state.blockedExternalLaunches = (state.blockedExternalLaunches || 0) + 1;
        }
      }, true);

      window.__bobPerfMark = (name) => {
        try { state.flushLongTasks && state.flushLongTasks(); } catch {}
        const end = performance.now();
        const open = state.windows[state.windows.length - 1];
        if (open && open.endMs == null) open.endMs = end;
        state.windows.push({ id: String(name), startMs: end, endMs: null });
        state.activeWindow = String(name);
      };
      window.__bobPerfLongTasks = () => {
        try { state.flushLongTasks && state.flushLongTasks(); } catch {}
        const now = performance.now();
        const windows = state.windows.map((entry, index) => ({
          id: entry.id,
          startMs: entry.startMs,
          endMs: entry.endMs == null ? (index === state.windows.length - 1 ? now : entry.startMs) : entry.endMs,
        }));
        return state.longTasks.map((task) => {
          const window = windows.find((candidate) => task.startMs >= candidate.startMs && task.startMs < candidate.endMs);
          return { window: window ? window.id : "unassigned", durationMs: task.durationMs, startMs: task.startMs };
        });
      };
      window.__bobPerfCensus = () => {
        const active = (rows) => rows.filter((row) => row.active).length;
        const activeByOwner = (rows) => countByOwner(rows.filter((row) => row.active));
        const observerByOwner = {};
        const observerActiveByOwner = {};
        for (const observer of state.observerState) {
          observerByOwner[observer.owner] = (observerByOwner[observer.owner] || 0) + 1;
          if (observer.activeTargets.size) observerActiveByOwner[observer.owner] = (observerActiveByOwner[observer.owner] || 0) + 1;
        }
        return {
          registrations: {
            dom: { total: state.registrations.dom.length, active: active(state.registrations.dom), activeByPlugin: activeByOwner(state.registrations.dom), unknownActiveByPlugin: unknownActiveByOwner(state.registrations.dom), byPlugin: countByOwner(state.registrations.dom) },
            obsidian: { total: state.registrations.obsidian.length, active: active(state.registrations.obsidian), byPlugin: countByOwner(state.registrations.obsidian) },
            observers: {
              constructed: { total: state.registrations.observers.filter((row) => !row.kind.endsWith(":observe")).length, byPlugin: countByOwner(state.registrations.observers.filter((row) => !row.kind.endsWith(":observe"))) },
              observeCalls: { total: state.registrations.observers.filter((row) => row.kind.endsWith(":observe")).length, byPlugin: countByOwner(state.registrations.observers.filter((row) => row.kind.endsWith(":observe"))) },
            },
            editorExtensions: { total: state.registrations.editorExtensions.length, activeRegistrations: active(state.registrations.editorExtensions), byPlugin: countByOwner(state.registrations.editorExtensions) },
          },
          activeInstances: {
            observers: { total: Object.values(observerActiveByOwner).reduce((sum, count) => sum + count, 0), byPlugin: observerActiveByOwner },
            editorViewPlugins: { available: false, total: null, byPlugin: {}, unknown: null },
          },
          sourceCodeCounts: null,
          longTasksSupported: state.longTasksSupported,
          longTasks: state.longTasks.slice(),
          windows: state.windows.map((entry) => ({ id: entry.id, startMs: entry.startMs, endMs: entry.endMs })),
          hookCoverage: state.hookCoverage,
          hookEarly: state.hookEarly,
          censusDurationMs: state.censusFinishedAt == null ? null : state.censusFinishedAt - state.installedAt,
          blockedExternalLaunches: state.blockedExternalLaunches || 0,
          failures: state.failures.slice(),
        };
      };
    } catch {}
  })();`;
}

const LANE_TRACE_PLUGIN_ID = "bob-ledger-tools";
// Bounds the renderer buffer. A dropped run is counted, never silently lost.
const LANE_TRACE_MAX_RUNS = 50_000;

// --lane-trace: wraps the live burst coordinator's run() from outside the
// plugin. run() is the only entry point for lane work (sliced, direct, and
// bypass), and every work function it receives is replaced by a timing
// wrapper before the coordinator stores or calls it. Only lane keys and
// renderer timestamps are recorded. A missing plugin or coordinator leaves the
// trace unavailable instead of failing the profile.
function laneTraceInstallScript(maxRuns = LANE_TRACE_MAX_RUNS) {
  const limit = Number.isSafeInteger(maxRuns) && maxRuns > 0 ? maxRuns : LANE_TRACE_MAX_RUNS;
  return `(() => {
    const existing = window.__bobPerfLaneTrace;
    if (existing) return { status: existing.status, reason: existing.reason };
    const trace = window.__bobPerfLaneTrace = { status: "unavailable", reason: "install-failed", runs: [], droppedRuns: 0, coordinator: null };
    try {
      const plugins = window.app && window.app.plugins && window.app.plugins.plugins;
      const plugin = plugins && plugins[${JSON.stringify(LANE_TRACE_PLUGIN_ID)}];
      if (!plugin) {
        trace.reason = "plugin-missing";
        return { status: trace.status, reason: trace.reason };
      }
      const coordinator = plugin.burstRefreshCoordinator;
      if (!coordinator || typeof coordinator.run !== "function") {
        trace.reason = "coordinator-missing";
        return { status: trace.status, reason: trace.reason };
      }
      const originalRun = coordinator.run;
      const record = (lane, startMs, durationMs) => {
        if (trace.runs.length >= ${limit}) { trace.droppedRuns += 1; return; }
        trace.runs.push({ lane, startMs, durationMs });
      };
      coordinator.run = function (key, work, runOptions) {
        if (typeof work !== "function") return Reflect.apply(originalRun, this, arguments);
        const lane = String(key || "");
        const traced = function () {
          const startMs = performance.now();
          try { return Reflect.apply(work, this, arguments); }
          finally { record(lane, startMs, performance.now() - startMs); }
        };
        return Reflect.apply(originalRun, this, [key, traced, runOptions]);
      };
      trace.coordinator = coordinator;
      trace.status = "active";
      trace.reason = null;
    } catch {
      trace.status = "unavailable";
      trace.reason = "install-failed";
    }
    return { status: trace.status, reason: trace.reason };
  })()`;
}

// Returns the lane runs plus the profiler windows resolved exactly as
// window.__bobPerfLongTasks() resolves them, so runs and Long Tasks share one
// half-open idle window.
function laneTraceCollectScript() {
  return `(() => {
    const now = performance.now();
    const state = window.__bobPerf;
    const list = state && Array.isArray(state.windows) ? state.windows : [];
    const windows = list.map((entry, index) => ({
      id: String(entry.id),
      startMs: entry.startMs,
      endMs: entry.endMs == null ? (index === list.length - 1 ? now : entry.startMs) : entry.endMs,
    }));
    const trace = window.__bobPerfLaneTrace;
    if (!trace) return { status: "unavailable", reason: "not-installed", windows };
    let coordinatorReplaced = false;
    try {
      const plugins = window.app && window.app.plugins && window.app.plugins.plugins;
      const plugin = plugins && plugins[${JSON.stringify(LANE_TRACE_PLUGIN_ID)}];
      coordinatorReplaced = Boolean(trace.coordinator) && (!plugin || plugin.burstRefreshCoordinator !== trace.coordinator);
    } catch {}
    return { status: trace.status, reason: trace.reason, droppedRuns: trace.droppedRuns, coordinatorReplaced, runs: trace.runs.slice(), windows };
  })()`;
}

// Records readiness changes relative to one background idle window. This is
// installed before the window starts so readiness reached during startup is
// not misreported as an in-window milestone. The renderer stores only elapsed
// milliseconds and nulls; no vault data is inspected or retained.
function indexMilestoneInstallScript(idleMs, windowId, expectedPluginIds = []) {
  const idleWindowId = String(windowId || "all-enabled:idle:idle:0");
  const expected = Array.isArray(expectedPluginIds) ? expectedPluginIds.filter((id) => typeof id === "string") : [];
  return `(() => {
    const state=window.__bobPerf;
    if(!state) return {status:"unavailable",reason:"profiler-state-missing"};
    if(state.__bobPerfIndexMilestones) return {status:"active",reason:null};
    const target=${JSON.stringify(idleWindowId)};
    const milestones={metadataCacheCleanMs:null,dataviewIndexReadyMs:null,tasksWarmMs:null};
    const readyAt={metadataCache:null,dataviewIndex:null,tasks:null};
    const app=window.app;
    const cache=app&&app.metadataCache;
    const plugins=app&&app.plugins&&app.plugins.plugins||{};
    const expectedPlugins=new Set(${JSON.stringify(expected)});
    const metadata=()=>{
      if(!cache) return {availability:"unavailable",ready:false,reason:"metadata-cache-missing"};
      try {
        if(typeof cache.isCacheClean==="function") return {availability:"available",ready:cache.isCacheClean()===true,reason:null};
        if(typeof cache.inProgressTaskCount==="number") return {availability:"available",ready:cache.inProgressTaskCount===0,reason:null};
        return {availability:"unavailable",ready:false,reason:"clean-signal-missing"};
      } catch { return {availability:"unavailable",ready:false,reason:"clean-signal-throws"}; }
    };
    const dataview=()=>{
      const plugin=plugins.dataview||null;
      if(!plugin) return expectedPlugins.has("dataview")
        ? {availability:"unavailable",ready:false,reason:"expected-plugin-not-loaded"}
        : {availability:"absent",ready:false,reason:null};
      try {
        const index=plugin.index;
        if(!index||typeof index!=="object") return {availability:"unavailable",ready:false,reason:"index-api-missing"};
        if(typeof index.initialized!=="boolean") return {availability:"unavailable",ready:false,reason:"initialized-signal-missing"};
        return {availability:"available",ready:index.initialized===true,reason:null};
      } catch { return {availability:"unavailable",ready:false,reason:"index-api-throws"}; }
    };
    const tasks=()=>{
      const plugin=plugins["obsidian-tasks-plugin"]||null;
      if(!plugin) return expectedPlugins.has("obsidian-tasks-plugin")
        ? {availability:"unavailable",ready:false,reason:"expected-plugin-not-loaded"}
        : {availability:"absent",ready:false,reason:null};
      try {
        const api=[plugin.apiV1,plugin.api,plugin].find((candidate)=>candidate&&typeof candidate.getState==="function")||null;
        if(!api) return {availability:"unavailable",ready:false,reason:"state-api-missing"};
        const value=api.getState();
        if(typeof value!=="string") return {availability:"unavailable",ready:false,reason:"state-signal-invalid"};
        return {availability:"available",ready:value==="Warm",reason:null};
      } catch { return {availability:"unavailable",ready:false,reason:"state-api-throws"}; }
    };
    const probes={metadataCache:metadata,dataviewIndex:dataview,tasks:tasks};
    const keys={metadataCache:"metadataCacheCleanMs",dataviewIndex:"dataviewIndexReadyMs",tasks:"tasksWarmMs"};
    const observe=()=>{
      const now=performance.now();
      for(const [name,read] of Object.entries(probes)){
        let result;
        try { result=read(); } catch { result={availability:"unavailable",ready:false,reason:"probe-throws"}; }
        if(result&&result.availability==="available"&&result.ready===true&&readyAt[name]===null) readyAt[name]=now;
      }
    };
    observe();
    const refs=[];
    if(cache&&typeof cache.on==="function"){
      try { refs.push([cache,cache.on("resolved",observe)]); } catch {}
    }
    const timer=window.setInterval(observe,200);
    const tracker={milestones,readyAt,probes,keys,timer,refs,target,expectedDataview:expectedPlugins.has("dataview")};
    state.__bobPerfIndexMilestones=tracker;
    return {status:"active",reason:null};
  })()`;
}

function indexMilestoneCollectScript() {
  return `(() => {
    const state=window.__bobPerf;
    const tracker=state&&state.__bobPerfIndexMilestones;
    if(!tracker) return {
      indexMilestones:{metadataCacheCleanMs:null,dataviewIndexReadyMs:null,tasksWarmMs:null},
      indexSignals:{metadataCache:{availability:"unavailable",status:"unavailable",required:true,readyBeforeWindow:false,observedReadyAfterWindow:false},dataviewIndex:{availability:"unavailable",status:"unavailable",required:false,readyBeforeWindow:false,observedReadyAfterWindow:false},tasks:{availability:"unavailable",status:"unavailable",required:false,readyBeforeWindow:false,observedReadyAfterWindow:false},windowObserved:false},
    };
    try { window.clearInterval(tracker.timer); } catch {}
    for(const [emitter,ref] of tracker.refs||[]){try{if(emitter&&typeof emitter.offref==="function") emitter.offref(ref);}catch{}}
    let idle=null;
    for(let i=(state.windows||[]).length-1;i>=0;i--){if(state.windows[i]&&state.windows[i].id===tracker.target){idle=state.windows[i];break;}}
    const start=idle&&idle.startMs!==null&&idle.startMs!==undefined&&Number.isFinite(Number(idle.startMs))?Number(idle.startMs):null;
    const end=idle&&idle.endMs!==null&&idle.endMs!==undefined&&Number.isFinite(Number(idle.endMs))?Number(idle.endMs):null;
    const windowObserved=start!==null&&end!==null&&end>=start;
    const signals={};
    for(const [name,read] of Object.entries(tracker.probes||{})){
      let current;
      try { current=read(); } catch { current={availability:"unavailable",ready:false,reason:"probe-throws"}; }
      const first=tracker.readyAt[name];
      const ready=Number.isFinite(first)?first:null;
      const required=name==="metadataCache"||(name==="dataviewIndex"&&tracker.expectedDataview===true);
      let status=current.availability;
      let inWindowMs=null;
      let readyBeforeWindow=false;
      let observedReadyAfterWindow=false;
      if(current.availability==="available"){
        if(ready===null){status="not-observed-ready";}
        else if(start!==null&&ready<start){status="ready-before-window";readyBeforeWindow=true;}
        else if(windowObserved&&ready>=start&&ready<end){status="ready-in-window";inWindowMs=Number((ready-start).toFixed(3));}
        else {status="not-observed-ready";observedReadyAfterWindow=end!==null&&ready>=end;}
      }
      signals[name]={availability:current.availability,status,required,readyInWindowMs:inWindowMs,readyBeforeWindow,observedReadyAfterWindow,reason:current.reason||null};
      if(inWindowMs!==null) tracker.milestones[tracker.keys[name]]=inWindowMs;
    }
    state.__bobPerfIndexMilestones=null;
    return {indexMilestones:tracker.milestones,indexSignals:{...signals,windowObserved}};
  })()`;
}

module.exports = { LANE_TRACE_MAX_RUNS, LANE_TRACE_PLUGIN_ID, earlyInjectionScript, indexMilestoneCollectScript, indexMilestoneInstallScript, laneTraceCollectScript, laneTraceInstallScript };
