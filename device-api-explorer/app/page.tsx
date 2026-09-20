"use client";

import { useEffect, useMemo, useState } from "react";

type Transport = "lsa" | "multimem" | "gin" | "hybrid";
type BuildingBlock = "reduce" | "copy" | "fused";

const navItems = [
  ["overview", "01", "总览"],
  ["architecture", "02", "框架地图"],
  ["topology", "03", "通信路径"],
  ["programming", "04", "编程模型"],
  ["memory", "05", "内存与同步"],
  ["workbench", "06", "资源实验台"],
  ["building-blocks", "07", "算子积木"],
  ["decision", "08", "选型与边界"],
  ["versions", "09", "版本与源码"],
] as const;

const architectureLayers = [
  {
    id: "kernel",
    index: "L5",
    title: "自定义 CUDA Kernel",
    subtitle: "计算 × 通信融合",
    detail:
      "用户 kernel 直接调用 NCCL 设备端原语，把 reduce、copy、远端 put 与前后计算放在同一次 kernel 生命周期里。",
    tags: ["__global__", "ncclCoopCta", "业务数据布局"],
  },
  {
    id: "api",
    index: "L4",
    title: "Device API 门面",
    subtitle: "nccl_device.h",
    detail:
      "总入口聚合 coop、communicator、barrier、pointer、GIN、LLA2A 与 reduce/copy 模块。公开声明、类型定义、内联实现被刻意分成三层。",
    tags: ["公开声明", "impl/*__types.h", "impl/*__funcs.h"],
  },
  {
    id: "primitive",
    index: "L3",
    title: "通信与同步原语",
    subtitle: "LSA · Multimem · GIN",
    detail:
      "LSA 用普通 load/store 访问 P2P 映射；Multimem 用 NVLink multicast 做硬件归约/广播；GIN 用 GPU 发起网络 put/get、signal 与 barrier。",
    tags: ["Window / SymPtr", "Teams", "Sessions"],
  },
  {
    id: "runtime",
    index: "L2",
    title: "Host 侧资源编排",
    subtitle: "dev_runtime.cc",
    detail:
      "ncclDevCommCreate 是 collective：根据 requirements 深拷贝请求、创建对称资源窗口、分配 barrier/signal/counter，并把紧凑句柄交给 kernel。",
    tags: ["QueryProperties", "Requirements", "Resource Window"],
  },
  {
    id: "substrate",
    index: "L1",
    title: "硬件与系统底座",
    subtitle: "CUDA VMM · NVLink · NIC",
    detail:
      "对称虚拟地址空间建立在 CUDA VMM 上；本地路径依赖 P2P/NVLink，Multimem 依赖 NVLink SHARP，跨节点路径依赖 GPUDirect RDMA 与 GIN 后端。",
    tags: ["cuMem", "NVLS", "GDAKI / Proxy / GPI"],
  },
] as const;

const transportDetails: Record<
  Transport,
  {
    eyebrow: string;
    title: string;
    scope: string;
    route: string;
    strength: string;
    constraint: string;
    color: string;
  }
> = {
  lsa: {
    eyebrow: "LOAD / STORE ACCESSIBLE",
    title: "LSA：把远端显存变成可解引用地址",
    scope: "一个 LSA team，通常是节点内连续 ranks",
    route: "CUDA P2P → NVLink / 可 P2P 的 PCIe",
    strength: "低延迟、语义直观，适合融合 kernel 内的细粒度访问",
    constraint: "只覆盖能互相 load/store 的 peers；跨 LSA team 需要另一条路径",
    color: "#b7f34a",
  },
  multimem: {
    eyebrow: "NVLINK MULTICAST MEMORY",
    title: "Multimem：一次地址访问覆盖一组 GPU",
    scope: "支持 multicast 的 LSA team",
    route: "NVLink SHARP / NVLink Switch",
    strength: "硬件 reduce 与 multicast，减少显式 peer 循环",
    constraint: "硬件依赖强；host-backed segment 不支持 LSA Multimem",
    color: "#f1cf65",
  },
  gin: {
    eyebrow: "GPU-INITIATED NETWORKING",
    title: "GIN：GPU 直接发起网络传输",
    scope: "World full mesh 或 rail team",
    route: "GPU → GDAKI / Proxy / GPI → NIC → Fabric",
    strength: "put/get、signal、counter、barrier 可在 kernel 中组织异步网络",
    constraint: "网络、驱动、RDMA 与版本兼容条件最严格",
    color: "#50d5ff",
  },
  hybrid: {
    eyebrow: "TOPOLOGY-AWARE COMPOSITION",
    title: "Hybrid：本地 LSA，远端 GIN",
    scope: "World team，由 LSA 子域与 rail 共同拼合",
    route: "同域 load/store；跨域 one-sided network",
    strength: "最符合多节点多 GPU 的真实拓扑，可显式做分层算法",
    constraint: "同步、信号归属、peer 分类与测试矩阵都更复杂",
    color: "#ff926b",
  },
};

const lifecycle = [
  {
    no: "01",
    title: "探测能力",
    api: "ncclCommQueryProperties",
    note: "读取 deviceApiSupport、multimemSupport、ginType、nLsaTeams。",
  },
  {
    no: "02",
    title: "分配对称内存",
    api: "ncclMemAlloc / cuMem",
    note: "所有 ranks 提供一致且满足 VMM 约束的内存布局。",
  },
  {
    no: "03",
    title: "注册 Window",
    api: "ncclCommWindowRegister",
    note: "NCCL_WIN_COLL_SYMMETRIC 把本地 buffer 变成跨 rank 可寻址窗口。",
  },
  {
    no: "04",
    title: "声明资源",
    api: "ncclDevCommRequirements",
    note: "按 CTA 和算法声明 barrier、signal、counter、GIN context 与 multimem。",
  },
  {
    no: "05",
    title: "创建 Device Comm",
    api: "ncclDevCommCreate",
    note: "collective 调用；所有 ranks 必须参与，失败即说明要求无法满足。",
  },
  {
    no: "06",
    title: "启动自定义 Kernel",
    api: "kernel<<<grid, block>>>",
    note: "把 ncclDevComm 与 window 作为轻量句柄传入设备端。",
  },
  {
    no: "07",
    title: "同步并销毁",
    api: "Deregister / Destroy",
    note: "先确认 kernel 不再使用资源，再释放 window 与 device communicator。",
  },
] as const;

const sourceMap = [
  {
    file: "docs/userguide/source/usage/deviceapi.rst",
    role: "总览、要求、LSA / Multimem / GIN 示例与兼容性",
    tone: "文档入口",
  },
  {
    file: "src/include/nccl_device.h",
    role: "用户 translation unit 的总 include；聚合所有设备端内联实现",
    tone: "API 门面",
  },
  {
    file: "src/include/nccl_device/core.h",
    role: "requirements、properties、teams、window pointer 与 host setup",
    tone: "核心契约",
  },
  {
    file: "src/include/nccl_device/impl/comm__types.h",
    role: "ncclDevComm 当前布局：rank、resource window、barriers、GIN handles",
    tone: "设备数据面",
  },
  {
    file: "src/dev_runtime.cc",
    role: "对称 VA、window 注册、资源汇总、版本适配与 communicator 生命周期",
    tone: "Host 实现",
  },
  {
    file: "src/include/nccl_device/gin.h",
    role: "put/get、signal/counter、flush、等待语义与 segment tags",
    tone: "网络原语",
  },
  {
    file: "src/include/nccl_device/reduce_copy.h",
    role: "ReduceSum、Copy、ReduceSumCopy 与 lambda/custom reduction 入口",
    tone: "融合积木",
  },
  {
    file: "docs/examples/06_device_api",
    role: "LSA AllReduce、GIN AllToAll、Hybrid AllToAll 三条可运行路径",
    tone: "落地示例",
  },
] as const;

const versionEvents = [
  ["2.28", "Device API 首次提供；LSA、Multimem 与 kernel 内通信成为公开实验面。"],
  ["2.28.7", "加入 GIN，设备端通信从节点内扩展到网络。"],
  ["2.29", "requirements 必须用 initializer；host 结构版本化；加入属性查询与 host pointer。"],
  ["2.29.7", "ginConnectionType 取代 ginForceEnable；引入 FULL / RAIL；暴露 nLsaTeams。"],
  ["2.30", "加入 worldGinBarrierCount，纯 GIN 的 world barrier 不再借用 hybrid barrier。"],
  ["2.30.6", "实验性 GPI 后端进入 GIN 类型集合。"],
  ["2.30.7", "本页面所读源码版本；当前 ncclDevComm 使用 magic + version 显式标记布局。"],
] as const;

const scenarioData = {
  fused: {
    label: "算子内融合通信",
    verdict: "优先考虑 Device API",
    reason:
      "你需要在一次 kernel 中完成计算、跨 GPU 读写和归约，减少 launch 边界或中间 buffer。",
    path: "LSA / ReduceCopy → 必要时显式叠加 GIN",
    risk: "先证明融合收益大于自定义算法与兼容性维护成本。",
  },
  local: {
    label: "单机 NVLink 域",
    verdict: "LSA 是最清晰的起点",
    reason:
      "所有 ranks 都在一个 LSA team 时，remote pointer + acquire/release barrier 足以表达大量模式。",
    path: "LSA；硬件支持时评估 Multimem",
    risk: "官方教学 AllReduce 不是峰值实现，需使用向量化积木并测量。",
  },
  multinode: {
    label: "多节点多 GPU",
    verdict: "采用分层 Hybrid",
    reason:
      "节点内 load/store、节点间 one-sided network；先明确 team 映射，再设计两级算法。",
    path: "LSA intra-domain + GIN inter-domain",
    risk: "不要假设 full connectivity；检查 rail、CROSS_NIC、NIC merge 与 GIN backend。",
  },
  standard: {
    label: "标准大消息 Collective",
    verdict: "通常先用 Host API",
    reason:
      "如果没有融合、特殊布局或设备端动态决策，成熟 NCCL collective 往往更简单、更稳健。",
    path: "ncclAllReduce / AllGather / AllToAll",
    risk: "Device API 是编程积木，不是自动优于标准 collective 的快捷开关。",
  },
} as const;

function ArrowGlyph() {
  return <span aria-hidden="true">↗</span>;
}

export default function Home() {
  const [progress, setProgress] = useState(0);
  const [activeSection, setActiveSection] = useState("overview");
  const [selectedLayer, setSelectedLayer] = useState(2);
  const [transport, setTransport] = useState<Transport>("hybrid");
  const [activeLifecycle, setActiveLifecycle] = useState(4);
  const [ctaCount, setCtaCount] = useState(16);
  const [resourceMode, setResourceMode] = useState<Transport>("hybrid");
  const [buildingBlock, setBuildingBlock] = useState<BuildingBlock>("fused");
  const [scenario, setScenario] =
    useState<keyof typeof scenarioData>("fused");

  useEffect(() => {
    const onScroll = () => {
      const root = document.documentElement;
      const max = root.scrollHeight - root.clientHeight;
      setProgress(max > 0 ? (root.scrollTop / max) * 100 : 0);

      const marker = window.innerHeight * 0.32;
      let current = navItems[0][0];
      for (const [id] of navItems) {
        const element = document.getElementById(id);
        if (element && element.getBoundingClientRect().top <= marker) {
          current = id;
        }
      }
      setActiveSection(current);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const resourceConfig = useMemo(() => {
    const lines = [
      "ncclDevCommRequirements reqs =",
      "  NCCL_DEV_COMM_REQUIREMENTS_INITIALIZER;",
    ];
    if (resourceMode === "lsa") {
      lines.push(`reqs.lsaBarrierCount = ${ctaCount};`);
    } else if (resourceMode === "multimem") {
      lines.push(`reqs.lsaBarrierCount = ${ctaCount};`);
      lines.push("reqs.lsaMultimem = true;");
    } else if (resourceMode === "gin") {
      lines.push(`reqs.worldGinBarrierCount = ${ctaCount};`);
      lines.push(`reqs.ginSignalCount = ${ctaCount};`);
      lines.push("reqs.ginConnectionType = NCCL_GIN_CONNECTION_FULL;");
    } else {
      lines.push(`reqs.barrierCount = ${ctaCount};`);
      lines.push(`reqs.ginSignalCount = ${ctaCount};`);
      lines.push("reqs.ginConnectionType = NCCL_GIN_CONNECTION_FULL;");
    }
    lines.push("NCCLCHECK(ncclDevCommCreate(comm, &reqs, &devComm));");
    return lines.join("\n");
  }, [ctaCount, resourceMode]);

  const lsaBarrierBytes = (3 * ctaCount + ctaCount * 8) * 4;

  const blockDetail = {
    reduce: {
      name: "ReduceSum",
      formula: "N → 1",
      title: "聚合多个对称源，写入一个本地结果",
      example: "AllReduce / ReduceScatter 的 reduce 阶段",
      api: "ncclLsaReduceSum<T>(coop, src, dst, count, team)",
    },
    copy: {
      name: "Copy",
      formula: "1 → N",
      title: "从一个本地源广播到多个对称目标",
      example: "AllGather 的复制阶段，或 AllReduce 的广播阶段",
      api: "ncclLsaCopy<T>(coop, src, dst, count, team)",
    },
    fused: {
      name: "ReduceSumCopy",
      formula: "N → N",
      title: "归约后直接复制，一次遍历完成两段数据流",
      example: "一步 AllReduce 或面向 chunk 的 ReduceScatter",
      api: "ncclLsaReduceSumCopy<T>(coop, src, dst, count, team)",
    },
  }[buildingBlock];

  const jumpTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <main>
      <div className="read-progress" style={{ width: `${progress}%` }} />

      <header className="topbar">
        <button
          className="brand"
          onClick={() => jumpTo("overview")}
          aria-label="回到页面顶部"
        >
          <span className="brand-mark">N</span>
          <span>NCCL / DEVICE API</span>
        </button>
        <div className="topbar-meta">
          <span className="status-dot" />
          SOURCE SNAPSHOT
          <strong>2.30.7-1</strong>
        </div>
      </header>

      <aside className="side-nav" aria-label="页面章节">
        <div className="side-nav-label">CONTENTS</div>
        {navItems.map(([id, no, label]) => (
          <button
            key={id}
            className={activeSection === id ? "active" : ""}
            onClick={() => jumpTo(id)}
          >
            <span>{no}</span>
            {label}
          </button>
        ))}
        <div className="side-progress">
          <span style={{ height: `${Math.max(progress, 5)}%` }} />
        </div>
      </aside>

      <div className="page-shell">
        <section id="overview" className="hero section-block">
          <div className="hero-grid" aria-hidden="true" />
          <div className="hero-copy">
            <div className="eyebrow">
              <span>EXPERIMENTAL DEVICE-SIDE PROGRAMMING MODEL</span>
              <span>NCCL ≥ 2.28</span>
            </div>
            <h1>
              把通信，
              <br />
              <span>搬进 Kernel。</span>
            </h1>
            <p className="hero-lead">
              NCCL Device API
              不是一组“更底层的集体通信函数”，而是一套让自定义 CUDA kernel
              直接组织跨 GPU 内存访问、网络传输与同步的编程体系。
            </p>
            <div className="hero-actions">
              <button className="primary-action" onClick={() => jumpTo("architecture")}>
                从框架开始 <ArrowGlyph />
              </button>
              <button className="text-action" onClick={() => jumpTo("workbench")}>
                打开资源实验台
              </button>
            </div>
          </div>

          <div className="hero-visual" aria-label="Device API 数据路径示意图">
            <div className="kernel-card">
              <div className="kernel-card-top">
                <span>CUSTOM KERNEL</span>
                <span className="live-pill">LIVE</span>
              </div>
              <code>
                compute();
                <br />
                <em>remote = symptr.lsaPtr(peer);</em>
                <br />
                reduce_copy();
              </code>
              <div className="thread-strip">
                {Array.from({ length: 8 }).map((_, i) => (
                  <i key={i} style={{ animationDelay: `${i * 80}ms` }} />
                ))}
              </div>
            </div>
            <div className="hero-path path-a">
              <span>LSA</span>
              <i />
              <i />
            </div>
            <div className="hero-path path-b">
              <span>GIN</span>
              <i />
              <i />
            </div>
            <div className="gpu-stack local">
              <span>GPU 0</span>
              <span>GPU 1</span>
              <span>GPU 2</span>
              <span>GPU 3</span>
              <small>LOAD / STORE DOMAIN</small>
            </div>
            <div className="gpu-stack remote">
              <span>NODE B</span>
              <small>NETWORK DOMAIN</small>
            </div>
            <div className="visual-caption">同步、传输、计算 → 同一 kernel 边界</div>
          </div>

          <div className="hero-facts">
            <div>
              <strong>4</strong>
              <span>核心能力</span>
              <small>LSA · Multimem · GIN · Building Blocks</small>
            </div>
            <div>
              <strong>3</strong>
              <span>官方示例路径</span>
              <small>LSA AllReduce · GIN / Hybrid AllToAll</small>
            </div>
            <div>
              <strong>1</strong>
              <span>关键前提</span>
              <small>Symmetric Memory / CUDA VMM</small>
            </div>
          </div>
        </section>

        <section className="mental-model section-block">
          <div className="section-kicker">THE MENTAL MODEL</div>
          <div className="model-heading">
            <h2>先校准一个认知</h2>
            <p>Host API 交付“完整 collective”；Device API 交付“可组合原语”。</p>
          </div>
          <div className="model-compare">
            <article className="compare-card muted">
              <div className="compare-title">
                <span>HOST API</span>
                <strong>主机排队完整操作</strong>
              </div>
              <div className="pipeline">
                <span>CPU</span>
                <b>ncclAllReduce</b>
                <span>CUDA stream</span>
                <b>NCCL kernel</b>
                <span>结果</span>
              </div>
              <p>成熟、自动选择算法与协议。多数标准 collective 应从这里开始。</p>
            </article>
            <article className="compare-card vivid">
              <div className="compare-title">
                <span>DEVICE API</span>
                <strong>用户 Kernel 自己编排</strong>
              </div>
              <div className="pipeline">
                <span>计算 A</span>
                <b>LSA / GIN</b>
                <span>Barrier</span>
                <b>ReduceCopy</b>
                <span>计算 B</span>
              </div>
              <p>通信与计算共享线程、寄存器和数据布局；代价是你拥有算法正确性的全部责任。</p>
            </article>
          </div>
          <div className="callout-line">
            <strong>最重要的边界：</strong>
            <span>
              Device API 的 Reduce / Copy building blocks
              不是 rank-collective；对于同一内存区域，调用方必须遵守每个原语规定的单 rank /
              多 rank 发起模型。
            </span>
          </div>
        </section>

        <section id="architecture" className="architecture section-block">
          <div className="section-head">
            <div>
              <div className="section-kicker">01 / FRAMEWORK</div>
              <h2>五层框架地图</h2>
            </div>
            <p>
              从用户 kernel 一路向下，Device API
              把“设备端调用面”和“Host 侧资源准备”分成清晰的数据面与控制面。
            </p>
          </div>

          <div className="architecture-grid">
            <div className="layer-stack" role="tablist" aria-label="Device API 架构层">
              {architectureLayers.map((layer, index) => (
                <button
                  key={layer.id}
                  className={selectedLayer === index ? "selected" : ""}
                  onClick={() => setSelectedLayer(index)}
                  role="tab"
                  aria-selected={selectedLayer === index}
                >
                  <span className="layer-index">{layer.index}</span>
                  <span className="layer-copy">
                    <strong>{layer.title}</strong>
                    <small>{layer.subtitle}</small>
                  </span>
                  <span className="layer-arrow">→</span>
                </button>
              ))}
            </div>

            <article className="layer-detail">
              <div className="detail-rail">
                <span>{architectureLayers[selectedLayer].index}</span>
                <i />
              </div>
              <div>
                <div className="mono-label">SELECTED LAYER</div>
                <h3>{architectureLayers[selectedLayer].title}</h3>
                <p>{architectureLayers[selectedLayer].detail}</p>
                <div className="tag-row">
                  {architectureLayers[selectedLayer].tags.map((tag) => (
                    <span key={tag}>{tag}</span>
                  ))}
                </div>
                <div className="source-fact">
                  <span>源码提示</span>
                  {selectedLayer === 1
                    ? "头文件结构采用 public declaration → __types → __funcs 三层，避免声明顺序与默认参数造成循环依赖。"
                    : selectedLayer === 3
                      ? "requirements 在入队前会被深拷贝；资源窗口按 128B 对齐汇总，再按 CUDA allocation granularity 扩齐。"
                      : "点击左侧其他层，查看该层在整体系统中的职责。"}
                </div>
              </div>
            </article>
          </div>

          <div className="control-data-split">
            <div>
              <span className="plane-tag">CONTROL PLANE · HOST</span>
              <strong>能力探测 → 注册内存 → 预留资源 → 创建 communicator</strong>
              <small>collective setup；失败要在 kernel 启动前暴露</small>
            </div>
            <div className="split-arrow">⇣</div>
            <div>
              <span className="plane-tag green">DATA PLANE · DEVICE</span>
              <strong>解析 team → 获取 pointer → 传输 / 归约 → barrier</strong>
              <small>无动态资源分配；依靠紧凑句柄和内联函数</small>
            </div>
          </div>
        </section>

        <section id="topology" className="topology section-block">
          <div className="section-head">
            <div>
              <div className="section-kicker">02 / PATHS</div>
              <h2>通信路径实验室</h2>
            </div>
            <p>切换路径，观察相同的 ranks 如何被不同 team 与硬件机制重新组织。</p>
          </div>

          <div className="transport-tabs" role="tablist" aria-label="选择通信路径">
            {(Object.keys(transportDetails) as Transport[]).map((key) => (
              <button
                key={key}
                className={transport === key ? "active" : ""}
                style={
                  {
                    "--tab-color": transportDetails[key].color,
                  } as React.CSSProperties
                }
                onClick={() => setTransport(key)}
                role="tab"
                aria-selected={transport === key}
              >
                <span>{key === "multimem" ? "MM" : key.toUpperCase()}</span>
                {key === "lsa"
                  ? "本地直访"
                  : key === "multimem"
                    ? "硬件多播"
                    : key === "gin"
                      ? "网络发起"
                      : "分层混合"}
              </button>
            ))}
          </div>

          <div className="topology-lab">
            <div className={`topology-map mode-${transport}`}>
              <div className="node-domain node-a">
                <div className="node-header">
                  <span>NODE A · LSA TEAM 0</span>
                  <small>WORLD 0–3</small>
                </div>
                <div className="gpu-grid">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div className="gpu-tile" key={i}>
                      <i />
                      <strong>GPU {i}</strong>
                      <small>LSA {i}</small>
                    </div>
                  ))}
                </div>
                <div className="local-fabric">
                  <span>NVLINK / P2P FABRIC</span>
                  <i className="pulse p1" />
                  <i className="pulse p2" />
                </div>
                {transport === "multimem" && (
                  <div className="multicast-hub">
                    <strong>MC</strong>
                    <span>one logical address</span>
                  </div>
                )}
              </div>

              <div className="network-bridge">
                <span className="nic">NIC A</span>
                <div className="rail">
                  <i />
                  <i />
                  <i />
                  <small>GIN / NETWORK RAIL</small>
                </div>
                <span className="nic">NIC B</span>
              </div>

              <div className="node-domain node-b">
                <div className="node-header">
                  <span>NODE B · LSA TEAM 1</span>
                  <small>WORLD 4–7</small>
                </div>
                <div className="gpu-grid">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div className="gpu-tile" key={i}>
                      <i />
                      <strong>GPU {i + 4}</strong>
                      <small>LSA {i}</small>
                    </div>
                  ))}
                </div>
                <div className="local-fabric">
                  <span>NVLINK / P2P FABRIC</span>
                  <i className="pulse p1" />
                  <i className="pulse p2" />
                </div>
              </div>
            </div>

            <article
              className="transport-detail"
              style={
                {
                  "--transport-color": transportDetails[transport].color,
                } as React.CSSProperties
              }
            >
              <div className="mono-label">{transportDetails[transport].eyebrow}</div>
              <h3>{transportDetails[transport].title}</h3>
              <dl>
                <div>
                  <dt>作用域</dt>
                  <dd>{transportDetails[transport].scope}</dd>
                </div>
                <div>
                  <dt>物理路径</dt>
                  <dd>{transportDetails[transport].route}</dd>
                </div>
                <div>
                  <dt>价值</dt>
                  <dd>{transportDetails[transport].strength}</dd>
                </div>
                <div>
                  <dt>边界</dt>
                  <dd>{transportDetails[transport].constraint}</dd>
                </div>
              </dl>
            </article>
          </div>

          <div className="team-strip">
            <div>
              <span>WORLD TEAM</span>
              <strong>nRanks = 8 · stride = 1</strong>
            </div>
            <div>
              <span>LSA TEAM</span>
              <strong>nRanks = 4 · stride = 1</strong>
            </div>
            <div>
              <span>RAIL TEAM</span>
              <strong>nRanks = 2 · stride = lsaSize = 4</strong>
            </div>
            <p>
              Rail team 把每个 LSA 域中的同位置 rank
              纵向连接起来，这是理解多节点分层算法的关键坐标系。
            </p>
          </div>
        </section>

        <section id="programming" className="programming section-block">
          <div className="section-head">
            <div>
              <div className="section-kicker">03 / PROGRAMMING MODEL</div>
              <h2>从 Host 到 Device 的完整生命周期</h2>
            </div>
            <p>
              Setup 是 collective，执行是普通 CUDA launch。资源数量与 launch
              形状必须在两侧形成可验证的契约。
            </p>
          </div>

          <div className="lifecycle-layout">
            <div className="lifecycle-list">
              {lifecycle.map((item, index) => (
                <button
                  key={item.no}
                  className={activeLifecycle === index ? "active" : ""}
                  onClick={() => setActiveLifecycle(index)}
                >
                  <span>{item.no}</span>
                  <div>
                    <strong>{item.title}</strong>
                    <code>{item.api}</code>
                  </div>
                  <i />
                </button>
              ))}
            </div>
            <article className="lifecycle-detail">
              <div className="step-watermark">{lifecycle[activeLifecycle].no}</div>
              <div className="mono-label">LIFECYCLE CONTRACT</div>
              <h3>{lifecycle[activeLifecycle].title}</h3>
              <code className="api-name">{lifecycle[activeLifecycle].api}</code>
              <p>{lifecycle[activeLifecycle].note}</p>
              <div className="rule-box">
                <span>必须记住</span>
                {activeLifecycle === 0 &&
                  "属性结构必须用 NCCL_COMM_PROPERTIES_INITIALIZER 初始化；不要先乐观创建再处理失败。"}
                {activeLifecycle === 1 &&
                  "Device API 依赖 symmetric memory；分配与 segment 布局决定 LSA、Multimem 和 GIN 能否同时工作。"}
                {activeLifecycle === 2 &&
                  "Window offset 以字节计；window 或 communicator 销毁后，派生出的 device pointer 立即失效。"}
                {activeLifecycle === 3 &&
                  "barrierCount / signalCount 常与 gridDim.x 对齐；同一 index 不能被并发 CTA 错误复用。"}
                {activeLifecycle === 4 &&
                  "这是 collective；若放在 ncclGroupStart/End 中，outDevComm 可能直到 ncclGroupEnd 才有效。"}
                {activeLifecycle === 5 &&
                  "ncclDevComm 只有 rank、nRanks、lsaRank、lsaSize、ginContextCount 等少数字段承诺跨版本稳定。"}
                {activeLifecycle === 6 &&
                  "ncclDevCommDestroy 前必须确保没有可能仍在运行的 kernel 使用该 communicator。"}
              </div>
            </article>
          </div>

          <div className="code-walkthrough">
            <div className="code-toolbar">
              <span>minimal_lsa.cu</span>
              <div>
                <i />
                <i />
                <i />
              </div>
            </div>
            <pre>
              <code>
                <span className="code-comment">{"// Host: 资源与拓扑契约"}</span>
                {"\n"}ncclCommProperties props = NCCL_COMM_PROPERTIES_INITIALIZER;
                {"\n"}ncclCommQueryProperties(comm, &amp;props);
                {"\n"}<span className="code-accent">assert(props.deviceApiSupport);</span>
                {"\n\n"}ncclCommWindowRegister(comm, buffer, bytes, &amp;win,
                {"\n"}  NCCL_WIN_COLL_SYMMETRIC);
                {"\n\n"}ncclDevCommRequirements reqs =
                {"\n"}  NCCL_DEV_COMM_REQUIREMENTS_INITIALIZER;
                {"\n"}<span className="code-accent">reqs.lsaBarrierCount = grid.x;</span>
                {"\n"}ncclDevCommCreate(comm, &amp;reqs, &amp;devComm);
                {"\n\n"}<span className="code-comment">{"// Device: 执行与内存序"}</span>
                {"\n"}ncclLsaBarrierSession&lt;ncclCoopCta&gt; bar&#123;
                {"\n"}  ncclCoopCta(), devComm, ncclTeamTagLsa(), blockIdx.x&#125;;
                {"\n"}<span className="code-accent">bar.sync(ncclCoopCta(), cuda::memory_order_acquire);</span>
                {"\n"}T* remote = (T*)ncclGetLsaPointer(win, offset, peer);
                {"\n"}<span className="code-accent">bar.sync(ncclCoopCta(), cuda::memory_order_release);</span>
              </code>
            </pre>
          </div>
        </section>

        <section id="memory" className="memory-sync section-block">
          <div className="section-head">
            <div>
              <div className="section-kicker">04 / MEMORY & SYNC</div>
              <h2>真正难的是“地址 + 可见性”</h2>
            </div>
            <p>
              Window 解决“我能访问哪段对称内存”，Barrier / Signal
              解决“数据什么时候对其他 ranks 可见”。
            </p>
          </div>

          <div className="window-diagram">
            <div className="virtual-space">
              <div className="space-head">
                <span>SYMMETRIC VIRTUAL ADDRESS SPACE</span>
                <small>bigSize aligned to 4 GiB</small>
              </div>
              {[0, 1, 2, 3].map((rank) => (
                <div className="rank-space" key={rank}>
                  <strong>Rank {rank}</strong>
                  <span className="guard">reserved</span>
                  <span className="window-slot">
                    window
                    <i style={{ animationDelay: `${rank * 180}ms` }} />
                  </span>
                  <span className="guard wide">reserved</span>
                </div>
              ))}
              <div className="offset-line">
                <span>same window offset</span>
                <i />
              </div>
            </div>

            <div className="pointer-ladder">
              <div>
                <code>ncclGetLocalPointer</code>
                <span>当前 rank 地址</span>
              </div>
              <div>
                <code>ncclGetLsaPointer</code>
                <span>LSA rank 地址；一定可 load/store</span>
              </div>
              <div>
                <code>ncclGetPeerPointer</code>
                <span>World rank 地址；不在 LSA team 时返回 NULL</span>
              </div>
              <div>
                <code>ncclGetLsaMultimemPointer</code>
                <span>一个 multicast 地址代表整个 LSA team</span>
              </div>
              <div>
                <code>ncclSymPtr&lt;T&gt;</code>
                <span>Window + typed element offset 的轻量封装</span>
              </div>
            </div>
          </div>

          <div className="sync-grid">
            <article>
              <span className="sync-no">01</span>
              <h3>入口：Acquire</h3>
              <p>在读取 peers 写入的数据前，让 participating CTA 与 ranks 达到同一阶段。</p>
              <code>bar.sync(..., memory_order_acquire)</code>
            </article>
            <article>
              <span className="sync-no">02</span>
              <h3>传输：异步动作</h3>
              <p>GIN put/get 发出的是 one-sided work；remoteAction 决定完成如何被远端观察。</p>
              <code>WeakSignalInc &#123; signal &#125;</code>
            </article>
            <article>
              <span className="sync-no">03</span>
              <h3>本地复用：Flush</h3>
              <p>GIN flush 让本地 send buffer 可安全复用，但不等价于所有远端副作用已完成。</p>
              <code>gin.flush(ncclCoopCta())</code>
            </article>
            <article>
              <span className="sync-no">04</span>
              <h3>出口：Release / Fence</h3>
              <p>GIN barrier 的 Put / Get fence 可组合；None 只做同步，不 drain 数据路径。</p>
              <code>FenceLevel::Put | FenceLevel::Get</code>
            </article>
          </div>

          <div className="memory-warnings">
            <div>
              <strong>重叠规则</strong>
              <span>源与目标不能部分重叠；只有“同 buffer + 同 offset”的精确 in-place 是例外。</span>
            </div>
            <div>
              <strong>对齐规则</strong>
              <span>Window 地址需满足注册对齐；ReduceCopy 的 source / destination 推荐 16B 对齐。</span>
            </div>
            <div>
              <strong>Host-backed segment</strong>
              <span>仅支持 HOST_NUMA；必须显式选 SegmentHostNuma / Mixed，且不能用 DirectNIC 或 Multimem。</span>
            </div>
          </div>
        </section>

        <section id="workbench" className="workbench section-block">
          <div className="section-head">
            <div>
              <div className="section-kicker">05 / INTERACTIVE WORKBENCH</div>
              <h2>Device Comm 资源实验台</h2>
            </div>
            <p>
              调整 launch 配置，看看 requirements 如何变成 Host 与 kernel
              之间的静态资源契约。
            </p>
          </div>

          <div className="workbench-grid">
            <div className="controls-panel">
              <div className="control-group">
                <div className="control-label">
                  <span>通信策略</span>
                  <strong>{transportDetails[resourceMode].eyebrow}</strong>
                </div>
                <div className="segmented">
                  {(Object.keys(transportDetails) as Transport[]).map((mode) => (
                    <button
                      key={mode}
                      className={resourceMode === mode ? "active" : ""}
                      onClick={() => setResourceMode(mode)}
                    >
                      {mode === "multimem" ? "MM" : mode.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>

              <div className="control-group">
                <div className="control-label">
                  <span>Grid width / CTA 数量</span>
                  <strong>{ctaCount} CTAs</strong>
                </div>
                <input
                  type="range"
                  min="1"
                  max="32"
                  value={ctaCount}
                  style={
                    {
                      "--range-value": ctaCount,
                    } as React.CSSProperties
                  }
                  onChange={(event) => setCtaCount(Number(event.target.value))}
                  aria-label="CTA 数量"
                />
                <div className="range-marks">
                  <span>1</span>
                  <span>8</span>
                  <span>16</span>
                  <span>24</span>
                  <span>32</span>
                </div>
              </div>

              <div className="resource-metrics">
                <div>
                  <span>Barrier slots</span>
                  <strong>{ctaCount}</strong>
                  <small>通常 index = blockIdx.x</small>
                </div>
                <div>
                  <span>User signals</span>
                  <strong>
                    {resourceMode === "gin" || resourceMode === "hybrid"
                      ? ctaCount
                      : 0}
                  </strong>
                  <small>不含 barrier 内部 signals</small>
                </div>
                <div>
                  <span>Raw LSA barrier bytes*</span>
                  <strong>
                    {resourceMode === "gin"
                      ? "—"
                      : `${(lsaBarrierBytes / 1024).toFixed(1)}K`}
                  </strong>
                  <small>按 8-rank LSA team 估算</small>
                </div>
              </div>
            </div>

            <div className="generated-config">
              <div className="code-toolbar">
                <span>requirements.cc</span>
                <span>AUTO-GENERATED</span>
              </div>
              <pre>
                <code>{resourceConfig}</code>
              </pre>
              <div className="config-explain">
                <strong>为什么要预先声明？</strong>
                <p>
                  Device kernel 不在运行时申请这些资源。Host
                  会把自定义 requirements、内建 barrier requirements、signal shadow
                  合并进一个对称 resource window，并执行对齐与初始化。
                </p>
              </div>
            </div>
          </div>

          <div className="resource-atlas">
            {[
              ["lsaBarrierCount", "纯 LSA barrier 数量", "memory"],
              ["barrierCount", "Hybrid LSA + GIN barrier 的共同下限", "hybrid"],
              ["worldGinBarrierCount", "World team 的纯网络 barrier", "network"],
              ["railGinBarrierCount", "Rail team 的网络 barrier", "network"],
              ["ginSignalCount / Counter", "异步完成通知与累加", "network"],
              ["ginContextCount", "期望的并行 GIN contexts，实际值可能不同", "context"],
              ["lsaMultimem", "要求整个 LSA team 提供 multicast", "memory"],
              ["lsaLLA2ABlock / Slot", "低延迟 AllToAll 会话资源", "advanced"],
            ].map(([name, description, type]) => (
              <div className="atlas-item" key={name}>
                <span className={`atlas-type ${type}`}>{type}</span>
                <code>{name}</code>
                <p>{description}</p>
              </div>
            ))}
          </div>
          <p className="fine-print">
            * 估算采用源码公式 (3 × barriers + barriers × team.nRanks) ×
            4B；实际 resource window 还包含其他资源、128B 对齐、signal shadows
            与 CUDA allocation granularity 扩齐。
          </p>
        </section>

        <section id="building-blocks" className="building-blocks section-block">
          <div className="section-head">
            <div>
              <div className="section-kicker">06 / FUSED BUILDING BLOCKS</div>
              <h2>用峰值积木，而不是手写标量循环</h2>
            </div>
            <p>
              Reduce、Copy、ReduceSumCopy 是设备端高带宽积木；它们不隐式跨
              GIN，跨 LSA 域要显式构造分层算法。
            </p>
          </div>

          <div className="block-builder">
            <div className="block-selector" role="tablist" aria-label="选择通信积木">
              {(["reduce", "copy", "fused"] as BuildingBlock[]).map((block) => (
                <button
                  key={block}
                  className={buildingBlock === block ? "active" : ""}
                  onClick={() => setBuildingBlock(block)}
                >
                  <span>
                    {block === "reduce"
                      ? "01"
                      : block === "copy"
                        ? "02"
                        : "03"}
                  </span>
                  {block === "reduce"
                    ? "ReduceSum"
                    : block === "copy"
                      ? "Copy"
                      : "ReduceSumCopy"}
                </button>
              ))}
            </div>

            <div className={`flow-visual flow-${buildingBlock}`}>
              <div className="flow-sources">
                {[0, 1, 2, 3].map((i) => (
                  <span key={i}>
                    <i style={{ animationDelay: `${i * 120}ms` }} />
                    R{i}
                  </span>
                ))}
              </div>
              <div className="flow-core">
                <strong>{blockDetail.formula}</strong>
                <span>{blockDetail.name}</span>
              </div>
              <div className="flow-destinations">
                {[0, 1, 2, 3].map((i) => (
                  <span key={i}>
                    <i style={{ animationDelay: `${i * 120 + 120}ms` }} />
                    D{i}
                  </span>
                ))}
              </div>
            </div>

            <article className="block-copy">
              <div className="mono-label">SELECTED BUILDING BLOCK</div>
              <h3>{blockDetail.title}</h3>
              <p>{blockDetail.example}</p>
              <code>{blockDetail.api}</code>
              <ul>
                <li>支持 Window + offset、ncclSymPtr、raw pointer 与 lambda 自定义布局。</li>
                <li>Sum 支持多种整数 / 浮点 / 低精度类型；低精度使用更宽累加类型。</li>
                <li>UNROLL 默认 4 × 16 / sizeof(T)，在寄存器压力与峰值带宽之间权衡。</li>
              </ul>
            </article>
          </div>

          <div className="advanced-strip">
            <div>
              <span>EXPERIMENTAL OPT-IN</span>
              <code>#define NCCL_DEVICE_PERMIT_EXPERIMENTAL_CODE 1</code>
            </div>
            <p>
              Multimem 的完整类型 / block 组合需要显式 opt-in；lambda 形式还要求
              NVCC 开启 <code>--extended-lambda</code>。部分组合触发单 rank assert
              时，其他 ranks 可能表现为 hang。
            </p>
          </div>
        </section>

        <section id="decision" className="decision section-block">
          <div className="section-head">
            <div>
              <div className="section-kicker">07 / EXPERT DECISION GUIDE</div>
              <h2>什么时候值得使用？</h2>
            </div>
            <p>先从问题形态出发，而不是从“Device API 看起来更底层”出发。</p>
          </div>

          <div className="scenario-picker">
            <div className="scenario-tabs">
              {(Object.keys(scenarioData) as (keyof typeof scenarioData)[]).map(
                (key) => (
                  <button
                    key={key}
                    className={scenario === key ? "active" : ""}
                    onClick={() => setScenario(key)}
                  >
                    {scenarioData[key].label}
                  </button>
                ),
              )}
            </div>
            <article className="scenario-result">
              <span className="verdict">VERDICT</span>
              <h3>{scenarioData[scenario].verdict}</h3>
              <p>{scenarioData[scenario].reason}</p>
              <div className="result-row">
                <div>
                  <span>推荐路径</span>
                  <strong>{scenarioData[scenario].path}</strong>
                </div>
                <div>
                  <span>首要风险</span>
                  <strong>{scenarioData[scenario].risk}</strong>
                </div>
              </div>
            </article>
          </div>

          <div className="requirements-board">
            <div className="requirements-title">
              <span>PRE-FLIGHT</span>
              <h3>上线前能力清单</h3>
            </div>
            {[
              ["Symmetric memory", "CUDA VMM 可用，NCCL_CUMEM_ENABLE 未禁用"],
              ["LSA", "nvidia-smi topo -p2p p 显示目标 peers 支持 P2P"],
              ["Multimem", "目标 datacenter GPU / NVLink SHARP，props.multimemSupport"],
              ["GIN compiler", "CUDA 12.2+；Host RMA 需要 CUDA 12.5+"],
              ["GPU / driver", "Volta+；driver ≥ 510.40.3"],
              ["NIC / RDMA", "CX4+；rdma-core ≥ 44；DMA-BUF 或 nvidia-peermem"],
              ["Topology", "全 NIC 可达；不支持 CROSS_NIC=0；双口 NIC 关闭 merge"],
              ["Version", "Device code 不新于 runtime；使用 GIN 时升级 NCCL 后重新编译"],
            ].map(([title, body], index) => (
              <div className="requirement-row" key={title}>
                <span>{String(index + 1).padStart(2, "0")}</span>
                <strong>{title}</strong>
                <p>{body}</p>
                <i>✓</i>
              </div>
            ))}
          </div>

          <div className="pitfall-grid">
            <article>
              <span>01</span>
              <h3>Barrier index 冲突</h3>
              <p>多个并发 CTA 复用同一个 session index，最容易得到数据竞争或永久等待。</p>
            </article>
            <article>
              <span>02</span>
              <h3>把 flush 当远端完成</h3>
              <p>flush 主要保护本地 source 复用；远端消费仍应依靠 signal / counter / fence。</p>
            </article>
            <article>
              <span>03</span>
              <h3>忽略 team rank 空间</h3>
              <p>World、LSA、Rail 的 rank 含义不同；用错转换会把合法地址变成错误 peer。</p>
            </article>
            <article>
              <span>04</span>
              <h3>把教学 kernel 当性能答案</h3>
              <p>标量 peer 循环没有向量化和展开；应使用 building blocks 并做真实拓扑基准。</p>
            </article>
          </div>
        </section>

        <section id="versions" className="versions section-block">
          <div className="section-head">
            <div>
              <div className="section-kicker">08 / EVOLUTION & SOURCE</div>
              <h2>版本演进与源码导航</h2>
            </div>
            <p>
              这块 API 仍在快速演进。结构版本、GIN backend 与 barrier
              资源字段必须被纳入维护计划。
            </p>
          </div>

          <div className="timeline">
            {versionEvents.map(([version, text], index) => (
              <div className="timeline-item" key={version}>
                <div className="timeline-mark">
                  <i />
                  <span>{index + 1}</span>
                </div>
                <strong>{version}</strong>
                <p>{text}</p>
              </div>
            ))}
          </div>

          <div className="compat-banner">
            <div>
              <span>COMPATIBILITY RULE</span>
              <strong>Compile-time device code ≤ runtime NCCL</strong>
            </div>
            <p>
              从 2.29 起，LSA / Multimem 的旧 kernel
              有一定向后兼容；GIN 当前不承诺这种兼容，NCCL 升级后应重新编译。
            </p>
          </div>

          <div className="source-section">
            <div className="source-intro">
              <div className="mono-label">SOURCE-LED READING ORDER</div>
              <h3>建议按这个顺序读源码</h3>
              <p>
                先建立契约，再看设备端内联函数，最后进入 runtime
                的对称地址与资源创建实现。不要从传统 <code>src/device/</code> collective
                kernel 目录开始——那是 NCCL 内部 collective 实现的另一条脉络。
              </p>
            </div>
            <div className="source-list">
              {sourceMap.map((item, index) => (
                <div className="source-row" key={item.file}>
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  <div>
                    <code>{item.file}</code>
                    <p>{item.role}</p>
                  </div>
                  <small>{item.tone}</small>
                </div>
              ))}
            </div>
          </div>

          <div className="expert-summary">
            <div className="summary-title">
              <span>THE EXPERT TAKE</span>
              <h2>最终把握住四件事</h2>
            </div>
            <div className="summary-grid">
              <div>
                <span>01</span>
                <strong>它是融合编程模型</strong>
                <p>价值来自消除边界与利用自定义布局，不来自“把同一 collective 重写一遍”。</p>
              </div>
              <div>
                <span>02</span>
                <strong>对称内存是地基</strong>
                <p>Window、pointer、multimem、GIN registration 都从一致的 VMM 布局生长出来。</p>
              </div>
              <div>
                <span>03</span>
                <strong>Team 决定坐标系</strong>
                <p>World / LSA / Rail 让同一个 rank 在本地与网络路径上拥有不同的编号语义。</p>
              </div>
              <div>
                <span>04</span>
                <strong>同步是正确性核心</strong>
                <p>Acquire / Release、signal、flush、fence 各自回答不同层次的“何时完成”。</p>
              </div>
            </div>
          </div>
        </section>

        <footer>
          <div>
            <span className="brand-mark">N</span>
            <div>
              <strong>NCCL DEVICE API / SOURCE TOUR</strong>
              <small>基于本地 NCCL 2.30.7-1 源码与随附文档整理</small>
            </div>
          </div>
          <p>
            页面中的性能判断是工程建议，不代替目标机器上的基准测试。Device API
            为实验性接口，发布前请重新核对目标 NCCL 版本文档。
          </p>
          <button onClick={() => jumpTo("overview")}>回到顶部 ↑</button>
        </footer>
      </div>
    </main>
  );
}
