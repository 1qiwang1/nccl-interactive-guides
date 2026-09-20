export type SourceRef = {
  file: string;
  symbol: string;
  note: string;
};

export type Lesson = {
  id: string;
  title: string;
  lead: string;
  flow: string[];
  takeaways: string[];
  sources: SourceRef[];
  caution?: string;
};

export type DiagramNode = {
  label: string;
  detail: string;
  tone: "control" | "topology" | "transport" | "gpu" | "network" | "advanced";
};

export type Topic = {
  id: string;
  number: number;
  title: string;
  english: string;
  summary: string;
  question: string;
  outcome: string;
  accent: "blue" | "cyan" | "teal" | "green" | "amber" | "orange" | "rose" | "violet" | "slate";
  diagramTitle: string;
  diagram: DiagramNode[];
  lessons: Lesson[];
};

const s = (file: string, symbol: string, note: string): SourceRef => ({ file, symbol, note });

export const topics: Topic[] = [
  {
    id: "communicator-init",
    number: 1,
    title: "Communicator 初始化",
    english: "Communicator Initialization",
    summary: "从公开 API 进入异步初始化任务，完成 Bootstrap、Rank 信息汇聚、拓扑、Channel、Transport 和设备侧通信对象的完整构造。",
    question: "一个 ncclComm_t 是怎样从“只有 rank/nranks”变成可被 GPU Kernel 使用的通信域？",
    outcome: "能够沿 init.cc 主线解释进程级环境、Bootstrap 和通信域初始化的边界，并定位每个阶段写入 comm 的哪些字段。",
    accent: "blue",
    diagramTitle: "通信域从 API 到可运行状态",
    diagram: [
      { label: "公开 API", detail: "ncclCommInitRank / Config", tone: "control" },
      { label: "Bootstrap", detail: "UniqueId、Root、Rank 握手", tone: "control" },
      { label: "Peer 汇聚", detail: "peerInfo 与节点映射", tone: "topology" },
      { label: "Topo / Graph", detail: "系统拓扑与通信图", tone: "topology" },
      { label: "Transport", detail: "Connector 与资源映射", tone: "transport" },
      { label: "Device Comm", detail: "Channel、Peer、KernelComm", tone: "gpu" },
    ],
    lessons: [
      {
        id: "init-boundaries",
        title: "两层初始化边界",
        lead: "进程级初始化用一次性状态准备 OS、GDRCopy 与 Bootstrap 网络；每创建一个新的通信域，还要独立查询设备能力并执行 Bootstrap、Rank 汇聚、拓扑和连接初始化。",
        flow: ["ncclInit()", "进程级全局状态", "ncclCommInitRank()", "通信域级状态", "可重复调用集合通信"],
        takeaways: [
          "同一进程的全局初始化通常只做一次，但每个新的 ncclComm_t 都有自己的 rank、channel、graph 和 connector。",
          "集合通信原语不会每次重新初始化通信域；它们复用已经完成的 comm，除非用户创建新的通信域。",
          "Bootstrap 属于通信域建立流程，负责让各 Rank 在正式 Transport 建连前拥有一个控制面。",
        ],
        sources: [
          s("src/init.cc", "ncclInit", "进程级一次性初始化入口"),
          s("src/init.cc", "ncclCommInitRank", "公开通信域初始化入口"),
          s("src/include/comm.h", "struct ncclComm", "通信域长期状态的聚合对象"),
        ],
        caution: "不要把 CUDA Context 初始化、NCCL 全局初始化和 ncclComm 通信域初始化混为同一个动作。",
      },
      {
        id: "bootstrap-root",
        title: "UniqueId 与 Bootstrap 控制面",
        lead: "ncclUniqueId 让所有 Rank 找到同一个 Bootstrap Root，随后形成用于小规模控制消息、AllGather 和点对点握手的临时网络。",
        flow: ["ncclGetUniqueId", "Bootstrap Root", "bootstrapInit", "Rank 间控制连接", "bootstrapAllGather"],
        takeaways: [
          "UniqueId 不是数据面通信句柄，也不承载用户集合通信数据。",
          "Bootstrap 在拓扑信息汇聚、图结果交换和 Transport connectInfo 交换中反复使用。",
          "正式 P2P/SHM/NET 连接建立后，Kernel 数据路径不再依赖 Bootstrap 搬运大块用户数据。",
        ],
        sources: [
          s("src/bootstrap.cc", "bootstrapGetUniqueId", "生成并编码 Bootstrap Root 信息"),
          s("src/bootstrap.cc", "bootstrapInit", "建立 Rank 的 Bootstrap 控制连接"),
          s("src/include/bootstrap.h", "bootstrapAllGather", "初始化阶段的小消息集合交换"),
        ],
      },
      {
        id: "peerinfo",
        title: "PeerInfo 与 Rank 映射",
        lead: "每个 Rank 汇报 GPU、主机、进程、共享内存、GDR、cuMem 和 Fabric 能力，形成所有后续拓扑与 Transport 决策的事实表。",
        flow: ["fillInfo", "bootstrapAllGather", "peerInfo[nRanks]", "node/localRank 映射", "Transport 判定"],
        takeaways: [
          "hostHash、pidHash 和 shmDev 分别参与同机、同进程和共享内存命名空间判断。",
          "busId、cudaDev、nvmlDev 把 NCCL Rank 映射到真实 GPU 与本地设备序号。",
          "rankToNode、rankToLocalRank、localRankToRank 将全局 Rank 视角转换为节点内视角。",
        ],
        sources: [
          s("src/include/transport.h", "struct ncclPeerInfo", "单个 Rank 的硬件和进程能力描述"),
          s("src/init.cc", "fillInfo", "填充本 Rank 的 PeerInfo"),
          s("src/init.cc", "initTransportsRank", "消费全局 PeerInfo 并建立映射"),
        ],
      },
      {
        id: "comm-allocation",
        title: "ncclComm 与共享资源",
        lead: "ncclComm 既保存通信域语义，也持有 Planner、Graph、Channel、Proxy 和设备侧镜像；split communicator 还能通过 sharedRes 复用部分底层资源。",
        flow: ["commAlloc", "memPermanent", "sharedRes", "channels[]", "comm->devComm"],
        takeaways: [
          "memPermanent 保存与通信域同生命周期的数据，memScoped 用于单次规划和 Launch 周期。",
          "sharedRes 可以在父子通信域之间共享 peer 表、设备 peer 表、内部 stream 和 Proxy 状态。",
          "Channel 是通信图到执行连接之间的主要容器，不只是一个整数编号。",
        ],
        sources: [
          s("src/init.cc", "commAlloc", "分配并初始化 ncclComm 基础字段"),
          s("src/include/comm.h", "struct ncclSharedResources", "可被 split communicator 共享的资源"),
          s("src/channel.cc", "initChannel", "建立 Channel 的 host/device peer 表"),
        ],
      },
      {
        id: "init-transports-rank",
        title: "initTransportsRank 主干",
        lead: "这是单个 Rank 初始化的总装配线：汇聚信息、发现拓扑、搜索图、写入 Channel、连接 Transport，最后准备调优模型。",
        flow: ["PeerInfo", "ncclTopoGetSystem", "Graph Search", "Preset/Postset", "Transport Connect", "Tuning"],
        takeaways: [
          "Topology、Graph 和 Transport 是连续阶段，但数据结构和职责不同。",
          "Preset 先生成本 Rank 的端点描述，Postset 在 AllGather 后把所有 Rank 的端点拼成完整 Channel。",
          "Transport 连接完成后才会把统一的 ncclConnInfo 复制到设备 peer 表。",
        ],
        sources: [
          s("src/init.cc", "initTransportsRank", "通信域初始化最重要的纵向主线"),
          s("src/graph/connect.cc", "ncclTopoPreset / ncclTopoPostset", "通信图结果落入 Channel"),
          s("src/transport.cc", "ncclTransportP2pSetup", "实例化 Rank-to-Rank Connector"),
        ],
      },
      {
        id: "async-init",
        title: "异步任务与状态机",
        lead: "NCCL 可把较重的初始化工作放入异步 Job；公开 API 返回值、comm 状态和 asyncResult 共同表达“已提交、进行中、成功或失败”。",
        flow: ["API 参数校验", "ncclAsyncLaunch", "Job 主函数", "asyncResult", "comm 可用"],
        takeaways: [
          "异步初始化不是省略初始化，而是改变谁等待初始化完成。",
          "失败清理必须覆盖已经建立的 Bootstrap、Proxy、Channel 和设备内存。",
          "使用 nonblocking 配置时，用户需要通过异步错误接口观察完成状态。",
        ],
        sources: [
          s("src/group.cc", "ncclAsyncLaunch", "提交 NCCL 异步 Job"),
          s("src/init.cc", "ncclCommInitRankFunc", "初始化 Job 执行体"),
          s("src/include/comm.h", "asyncResult", "通信域异步状态字段"),
        ],
      },
      {
        id: "finalize-destroy",
        title: "Finalize、Abort 与 Destroy",
        lead: "通信域退出按依赖反向拆除：停止新任务、同步或中止后台进度、释放 Connector/Proxy，再释放 Channel、拓扑和共享资源。",
        flow: ["ncclCommFinalize", "等待未完成操作", "Transport free", "Proxy stop", "commFree"],
        takeaways: [
          "Finalize 关注优雅结束，Abort 关注尽快中止；两者清理路径的等待策略不同。",
          "Connector 的 transportComm->free() 负责释放各 Transport 私有资源。",
          "共享资源依靠引用计数，不能由任意 split communicator 提前释放。",
        ],
        sources: [
          s("src/init.cc", "ncclCommFinalize", "开始通信域收尾"),
          s("src/init.cc", "ncclCommAbort", "异常中止入口"),
          s("src/channel.cc", "freeChannel", "按 Transport 回调释放 peer connector"),
        ],
      },
      {
        id: "init-reading-route",
        title: "初始化源码阅读路线",
        lead: "先沿纵向主线建立阶段感，再回头追结构体和失败分支；不要一开始陷入每个插件与每条环境变量。",
        flow: ["init.cc API", "commAlloc", "initTransportsRank", "graph/connect.cc", "transport.cc", "channel.cc"],
        takeaways: [
          "第一次阅读重点记录每个阶段的输入、输出和写入的 comm 字段。",
          "第二次再追 bootstrap、topology 和 transport 的具体实现。",
          "配合 NCCL_DEBUG=INFO 的 INIT、GRAPH、P2P、NET 日志验证源码顺序。",
        ],
        sources: [
          s("src/init.cc", "ncclCommInitRank / initTransportsRank", "第一遍纵向阅读"),
          s("src/include/comm.h", "struct ncclComm", "对照字段确认阶段产物"),
          s("src/debug.cc", "ncclDebugLog", "用日志还原运行时路径"),
        ],
      },
    ],
  },
  {
    id: "topology-graph",
    number: 2,
    title: "拓扑发现与通信图搜索",
    english: "Topology Discovery & Graph Search",
    summary: "把 XML/硬件事实转换为 ncclTopoSystem，预计算 GPU、CPU、NIC 路径，再在带宽和路径约束下搜索 Ring、Tree、CollNet 与 NVLS 图。",
    question: "NCCL 如何从复杂硬件连接中选出每个 Channel 应走的 GPU 顺序和网卡端点？",
    outcome: "能够区分硬件拓扑图、路径表、通信图和最终 Channel 四层结构，并解释搜索的约束、回溯和降级。",
    accent: "cyan",
    diagramTitle: "从硬件事实到 Channel 邻居",
    diagram: [
      { label: "XML / Probe", detail: "GPU、CPU、PCI、NIC、NVLink", tone: "topology" },
      { label: "TopoSystem", detail: "节点与 Link 图", tone: "topology" },
      { label: "Paths", detail: "类型、瓶颈带宽、Hop", tone: "topology" },
      { label: "Graph Search", detail: "Pattern + Channel + BW", tone: "control" },
      { label: "Preset/Postset", detail: "跨 Rank 端点拼接", tone: "control" },
      { label: "Channels", detail: "ring/tree/nvls 邻居", tone: "transport" },
    ],
    lessons: [
      {
        id: "topo-overview",
        title: "四层拓扑模型",
        lead: "硬件图回答“机器里有什么”，路径表回答“任意两点怎样到达”，通信图回答“算法应该选哪些边”，Channel 回答“当前 Rank 实际连接谁”。",
        flow: ["ncclTopoSystem", "ncclTopoLinkList paths", "ncclTopoGraph", "comm->channels"],
        takeaways: [
          "四层结构不能互换：TopoSystem 不是 Ring，Graph 也不是最终 Connector。",
          "搜索结果是每个 Channel 的逻辑顺序和网络端点，不包含 CUDA IPC 或网络通信对象。",
          "Transport 阶段消费 Channel 邻居，再建立真实可访问的数据通路。",
        ],
        sources: [
          s("src/graph/topo.h", "struct ncclTopoSystem", "硬件节点与 Link 图"),
          s("src/include/graph.h", "struct ncclTopoGraph", "通信图搜索结果"),
          s("src/include/comm.h", "struct ncclChannel", "执行阶段的邻居描述"),
        ],
      },
      {
        id: "topo-system",
        title: "ncclTopoSystem 硬件图",
        lead: "TopoSystem 统一表示 GPU、CPU、PCI、NIC、NET、NVSwitch 等节点，以及 NVL、PCI、SYS、C2C 等连接。",
        flow: ["System Probe", "XML", "ncclTopoGetSystemFromXml", "Nodes[]", "Links[]"],
        takeaways: [
          "XML 是发现与解析之间的中间表示，也支持用户覆盖拓扑。",
          "节点 ID、设备号和 Rank 是不同命名空间，转换必须经过拓扑辅助函数。",
          "Link 带宽与类型是路径计算的原始输入。",
        ],
        sources: [
          s("src/graph/topo.cc", "ncclTopoGetSystem", "构建系统拓扑入口"),
          s("src/graph/xml.cc", "ncclTopoGetXmlFromSys", "从 sysfs 递归发现 PCI/CPU 拓扑并写入 XML"),
          s("src/graph/topo.h", "ncclTopoNode / ncclTopoLink", "硬件图基本元素"),
        ],
      },
      {
        id: "path-compute",
        title: "路径计算与分类",
        lead: "NCCL 从各类节点执行类似 BFS 的扩展，为目标节点保存更优的路径类型、更高瓶颈带宽和更少 Hop。",
        flow: ["起点节点", "遍历 Link", "累计路径类型", "更新瓶颈带宽", "paths[type][index]"],
        takeaways: [
          "路径带宽取沿途 Link 的最小值，即瓶颈带宽。",
          "PATH_NVL、NVB、PIX、PXB、PHB、SYS 等分类同时表达距离与可用机制。",
          "同类路径优先更高带宽，再考虑更少 Hop，而不是简单最短路。",
        ],
        sources: [
          s("src/graph/paths.cc", "ncclTopoSetPaths", "为某类起点计算到其他节点的路径"),
          s("src/include/graph.h", "PATH_NVL", "从 PATH_LOC 到 PATH_DIS 的路径分类常量"),
          s("src/graph/paths.cc", "ncclTopoComputePaths", "计算并修正全系统路径"),
        ],
      },
      {
        id: "path-policy",
        title: "P2P、GDR 与 PXN 约束",
        lead: "物理可达并不等于 NCCL 允许使用；P2P Level、NVML 状态、GDR Level、NIC 距离和中间 GPU 会改写路径。",
        flow: ["原始路径", "P2P Policy", "GDR Policy", "PXN 中间 GPU", "CPU/NET 回退路径"],
        takeaways: [
          "P2P 不可用时，GPU-GPU 路径可能改为经 CPU；SHM 也不可用时可标记为 PATH_NET。",
          "GDR 不可用时，GPU-NIC 数据要经过 Host staging，而不是直接 DMA 到显存。",
          "PXN 允许 GPU 借助更靠近 NIC 的 NVLink Peer 访问网络。",
        ],
        sources: [
          s("src/graph/paths.cc", "ncclTopoCheckP2p", "P2P 路径与策略判断"),
          s("src/graph/paths.cc", "ncclTopoCheckGdr", "GPU Direct RDMA 可用性"),
          s("src/graph/paths.cc", "ncclTopoGetIntermediateRank", "解析 PXN 中间 Rank"),
        ],
      },
      {
        id: "topo-trim",
        title: "拓扑裁剪与通信域边界",
        lead: "NCCL 将互相可通过本地路径到达的 GPU 划入同一域，并移除与当前 Rank 不在同一可见域的 GPU。",
        flow: ["完整系统", "GPU Domain", "ncclTopoTrimSystem", "保留当前域", "重新计算 Paths"],
        takeaways: [
          "裁剪解决容器、MIG/分区和多网络域下的可见性与路径一致性问题。",
          "Trim 后必须重新计算路径，因为节点集合和可达关系已经变化。",
          "system->inter 表达当前通信域是否跨越本地拓扑域。",
        ],
        sources: [
          s("src/graph/paths.cc", "ncclTopoTrimSystem", "按 GPU Domain 裁剪系统"),
          s("src/init.cc", "initTransportsRank", "Trim 前后两次路径计算"),
          s("src/graph/topo.h", "struct ncclTopoSystem", "其中 inter 字段记录是否存在跨域通信"),
        ],
      },
      {
        id: "graph-search",
        title: "通信图搜索与回溯",
        lead: "搜索器按 Ring、Tree、NVLS 或 CollNet Pattern 递归选择 GPU/NET 节点，临时扣减 Link 带宽，失败后回溯恢复。",
        flow: ["Pattern", "选择 NET 起点", "递归选择 GPU", "扣减 Link BW", "比较候选图", "回溯/放宽"],
        takeaways: [
          "ncclTopoFollowPath 同时验证路径类型、剩余带宽和 Hop，并在递归中扣减资源。",
          "搜索目标兼顾通道总带宽与 Hop；找不到严格解时会逐步放宽 sameChannels、路径类型和 crossNic。",
          "graph->intra 保存每个 Channel 的 GPU 顺序，graph->inter 保存网络端点。",
        ],
        sources: [
          s("src/graph/search.cc", "ncclTopoCompute", "单类通信图搜索入口"),
          s("src/graph/search.cc", "ncclTopoSearchRec", "递归搜索核心"),
          s("src/graph/search.cc", "ncclTopoFollowPath", "路径占用和回溯"),
        ],
      },
      {
        id: "preset-postset",
        title: "Preset、AllGather 与 Postset",
        lead: "Preset 先从本地 graph->intra 推导边界端点；所有 Rank AllGather 后，Postset 把各节点端点连接成全局 Ring/Tree，并写入 comm->channels。",
        flow: ["graph->intra", "ncclTopoPreset", "topoRanks", "bootstrapAllGather", "ncclTopoPostset", "channel 邻居"],
        takeaways: [
          "topoRanks 是跨 Rank 交换的紧凑端点描述，不是最终 Channel。",
          "connectRings/connectTrees 负责跨节点拼接，ncclBuildRings 建立每个 Rank 的完整 ring userRanks。",
          "此阶段只确定逻辑邻居；Transport 类型和实际内存句柄仍未创建。",
        ],
        sources: [
          s("src/graph/connect.cc", "ncclTopoPreset", "生成本 Rank 的 topoRanks"),
          s("src/graph/connect.cc", "ncclTopoPostset", "拼接并写入 Channel"),
          s("src/graph/rings.cc", "ncclBuildRings", "构造完整 Ring Rank 顺序"),
        ],
      },
    ],
  },
  {
    id: "transport",
    number: 3,
    title: "Transport 与连接建立",
    english: "Transport & Connection Setup",
    summary: "将 Channel 中的逻辑邻居关系转换为 P2P、SHM 或 NET Connector，交换 connectInfo，映射资源，并生成 GPU 可直接消费的 ncclConnInfo。",
    question: "逻辑上的 prev/next/up/down 如何变成 GPU 能访问的 Buffer、head、tail 和网络 Proxy？",
    outcome: "能够完整解释 selectTransport、setup、Bootstrap exchange、connect 和 H2D copy 的三阶段协议，并横向比较 P2P/SHM/NET。",
    accent: "teal",
    diagramTitle: "逻辑边实例化为 GPU 数据通路",
    diagram: [
      { label: "Channel 邻居", detail: "prev/next/up/down", tone: "topology" },
      { label: "需求位图", detail: "connectSend / Recv", tone: "control" },
      { label: "选择 Transport", detail: "P2P → SHM → NET", tone: "transport" },
      { label: "setup", detail: "本地资源 + ncclConnect", tone: "transport" },
      { label: "connect", detail: "导入对端资源", tone: "transport" },
      { label: "ncclConnInfo", detail: "buffs/head/tail → GPU", tone: "gpu" },
    ],
    lessons: [
      {
        id: "transport-overview",
        title: "Transport 总体框架",
        lead: "Transport 阶段不再搜索算法拓扑，而是把确定的 Rank-to-Rank 边实例化成可复用的发送和接收 Connector。",
        flow: ["comm->channels", "P2pConnect 记账", "P2pSetup", "selectTransport", "setup/exchange/connect", "device peer"],
        takeaways: [
          "ncclTransportP2pConnect 的 P2p 指 Rank-to-Rank 需求，不保证选择 p2pTransport。",
          "连接键由 Channel、Peer、Direction 和 connIndex 组成。",
          "集合通信可重复复用 Connector，不会每次重做 Transport 初始化。",
        ],
        sources: [
          s("src/transport/generic.cc", "ncclTransportRingConnect", "从 Ring 邻居发起连接需求"),
          s("src/transport.cc", "ncclTransportP2pConnect", "写 connectSend/connectRecv 位图"),
          s("src/transport.cc", "ncclTransportP2pSetup", "统一实例化连接"),
        ],
      },
      {
        id: "transport-structures",
        title: "核心数据结构",
        lead: "ncclTransport 是实现函数表，ncclConnector 是主机完整状态，ncclConnInfo 是裁剪后复制给 GPU 的统一数据通路描述。",
        flow: ["ncclTransport", "ncclTransportComm", "ncclConnector", "ncclConnInfo", "ncclDevChannelPeer"],
        takeaways: [
          "ncclChannelPeer 为每个方向保存 NCCL_MAX_CONNS 个 Connector。",
          "transportResources 是 P2P/SHM/NET 私有资源，GPU 不直接看到。",
          "ncclConnect 是 256 字节临时握手信封，连接完成后不长期保存。",
        ],
        sources: [
          s("src/include/transport.h", "ncclTransport / ncclTransportComm", "Transport 接口与方向函数表"),
          s("src/include/device.h", "ncclConnector / ncclConnInfo", "主机连接对象和设备数据通路"),
          s("src/include/device.h", "ncclChannelPeer / ncclDevChannelPeer", "Host 与 Device peer 表"),
        ],
      },
      {
        id: "ring-tree-connect",
        title: "Ring 与 Tree 发起连接",
        lead: "Ring 登记 recv(prev) 与 send(next)；Tree 为上行和下行分别登记一次，从而让每条父子边具备双向 Connector。",
        flow: ["ring.prev/next", "tree.up/down", "connect 位图", "批量 P2pSetup", "复用已连接 Connector"],
        takeaways: [
          "Tree 上行是 recv(children)+send(parent)，下行是 recv(parent)+send(children)。",
          "peer=-1 的根和叶空位会被自动忽略。",
          "Ring 和 Tree 若命中相同 Channel/Peer/Direction/connIndex，会复用已连接对象。",
        ],
        sources: [
          s("src/transport/generic.cc", "ncclTransportRingConnect", "Ring 连接需求"),
          s("src/transport/generic.cc", "ncclTransportTreeConnect", "Tree 双向连接需求"),
          s("src/transport.cc", "ncclTransportP2pConnect", "过滤无效和已连接 Peer"),
        ],
      },
      {
        id: "transport-selection",
        title: "Transport 选择机制",
        lead: "selectTransport 按固定顺序调用 canConnect，第一个“允许且值得使用”的实现胜出，不进行实时带宽打分排序。",
        flow: ["P2P canConnect", "SHM canConnect", "NET canConnect", "保存 transportComm", "调用 setup"],
        takeaways: [
          "canConnect 的函数返回值表示检查是否出错，*ret 才表示能否采用。",
          "P2P 和 SHM 会在 ncclTopoCheckNet 判断网络更优时主动让位给 NET。",
          "setup 失败不会自动回退到下一个 Transport；回退只发生在 canConnect 返回 false。",
        ],
        sources: [
          s("src/transport.cc", "selectTransport", "固定顺序与首个匹配"),
          s("src/transport/p2p.cc", "p2pCanConnect", "P2P 能力与策略检查"),
          s("src/transport/shm.cc", "shmCanConnect", "SHM 选择条件"),
          s("src/transport/net.cc", "canConnect", "NET 选择条件"),
        ],
      },
      {
        id: "p2p-transport",
        title: "P2P Transport",
        lead: "P2P 的核心是把 GPU 内存导出并映射给 Peer GPU；数据可由发送 GPU 远端写，或 SIMPLE 协议下由接收 GPU 远端读。",
        flow: ["P2P_DIRECT/IPC/CUMEM", "sendMem/recvMem", "handle exchange", "p2pMap", "P2P Write/Read"],
        takeaways: [
          "send setup 创建 ncclSendMem，recv setup 创建 ncclRecvMem 和主要协议 Buffer。",
          "Write 模式 Buffer 在接收侧；Read 模式把 SIMPLE Buffer 放到发送侧。",
          "初始化时 Proxy 参与内存分配和句柄管理，默认数据进度仍由 GPU load/store 推进。",
        ],
        sources: [
          s("src/transport/p2p.cc", "p2pSendSetup / p2pRecvSetup", "P2P 两侧资源创建"),
          s("src/transport/p2p.cc", "p2pMap", "同进程、IPC 与 cuMem 映射"),
          s("src/transport/p2p.cc", "p2pSendConnect / p2pRecvConnect", "填写 ncclConnInfo"),
        ],
      },
      {
        id: "shm-transport",
        title: "SHM Transport",
        lead: "当同机 GPU 不能使用理想 P2P 时，SHM 通过 GPU 可访问的共享 Host Memory 建立 FIFO；数据要穿过主机内存路径。",
        flow: ["共同 /dev/shm", "Proxy 创建 SHM", "导出 shmConnectInfo", "对端 import", "GPU 访问 host-mapped buffer"],
        takeaways: [
          "SHM 要求 hostHash 相同且 shmDev 相同，容器共享内存隔离会使其失效。",
          "SHM_LOCALITY 决定主要协议 Buffer 放在发送侧还是接收侧共享段。",
          "send/recv connect 最终仍生成与 P2P 相同形状的 ncclConnInfo。",
        ],
        sources: [
          s("src/transport/shm.cc", "shmCanConnect", "同机和共享内存命名空间判断"),
          s("src/transport/shm.cc", "shmSendSetup / shmRecvSetup", "创建共享内存段"),
          s("src/transport/shm.cc", "shmSendConnect / shmRecvConnect", "映射并填写连接"),
        ],
      },
      {
        id: "net-transport",
        title: "NET Transport",
        lead: "NET 把 GPU Kernel 的 step 请求交给 Proxy，Proxy 选择 NIC、注册内存并调用 ncclNet 插件的 isend/irecv/test 推进网络。",
        flow: ["选择 NIC/Proxy Rank", "listen handle", "connect/accept", "GPU connFifo", "Proxy isend/irecv", "NIC"],
        takeaways: [
          "跨主机 NET 默认可选，同机 NET 只有在 topology 判断更优时才启用。",
          "GDRDMA 时 NIC 可直接 DMA GPU Buffer；否则 Proxy 使用 Host staging buffer。",
          "网络 API 多为非阻塞接口，完成度由 Proxy progress 状态机持续 test。",
        ],
        sources: [
          s("src/transport/net.cc", "sendSetup / recvSetup", "选择 NIC、GDR 和 Proxy"),
          s("src/transport/net.cc", "sendConnect / recvConnect", "listen/connect/accept 与 Buffer map"),
          s("src/transport/net.cc", "sendProxyProgress / recvProxyProgress", "网络数据进度状态机"),
        ],
      },
      {
        id: "special-connect",
        title: "CollNet、NVLS 与 Runtime Connect",
        lead: "特殊算法会创建虚拟 Peer 或专属资源；Runtime Connect 则把部分 Connector 建立推迟到第一次真实需要时。",
        flow: ["算法专属拓扑", "虚拟 Peer", "专属 setup", "connIndex 0/1", "按需连接"],
        takeaways: [
          "CollNet Transport 的 canConnect 对普通 P2P 固定返回 false，它通过专门入口建立。",
          "NVLS 使用 multicast/unicast cuMem 资源，不等价于普通 Rank-to-Rank P2P。",
          "runtimeConn 依赖 cuMem 支持，初始化阶段可以跳过部分 Ring/Tree 预连接。",
        ],
        sources: [
          s("src/transport/coll_net.cc", "ncclCollNetSetup", "CollNet 专属连接流程"),
          s("src/transport/nvls.cc", "ncclNvlsSetup", "NVLS multicast 资源"),
          s("src/init.cc", "runtimeConn", "初始化阶段启用延迟连接"),
          s("src/group.cc", "ncclP2PPreconnectFunc / ncclCollPreconnect", "按需建立普通 Connector"),
        ],
      },
      {
        id: "transport-reading",
        title: "资源生命周期与阅读路线",
        lead: "沿一个具体 Connector 追踪 setup、exchange、connect、H2D copy、运行时使用和 free，可避免在多种 Transport 分支中迷失。",
        flow: ["generic.cc", "transport.cc", "具体 transport/*.cc", "device.h", "primitives", "freeChannel"],
        takeaways: [
          "优先选一个 Ring send[0] 作为贯穿样例，再横向替换 P2P/SHM/NET。",
          "检查 connector->transportResources 的具体类型和 conn 字段何时被写入。",
          "连接完成后通过 cudaMemcpyAsync 把 ncclConnInfo 写入 ncclDevChannelPeer。",
        ],
        sources: [
          s("src/transport.cc", "ncclTransportP2pSetup", "统一握手与设备拷贝"),
          s("src/include/device.h", "struct ncclConnInfo", "各 Transport 的共同输出"),
          s("src/channel.cc", "freeChannel", "按 transportComm->free 反向清理"),
        ],
      },
    ],
  },
  {
    id: "group-planner-launch",
    number: 4,
    title: "Group、Planner 与 Kernel Launch",
    english: "Group, Planner & Kernel Launch",
    summary: "公开集合通信 API 先被转换为 Task，Group 聚合跨设备调用，Planner 决定工作批次与 Proxy 操作，最终上传 Work FIFO 并启动统一 Kernel。",
    question: "一次 ncclAllReduce 调用如何从 Host API 变成某些 Channel 上的 GPU Work Batch？",
    outcome: "能够区分 Task、Plan、Work Batch、ProxyOp 和 Kernel Launch，理解 Group 语义与 CUDA Graph 捕获下的差异。",
    accent: "green",
    diagramTitle: "从 API Task 到 GPU Kernel",
    diagram: [
      { label: "Collective API", detail: "ncclInfo / Task", tone: "control" },
      { label: "Group", detail: "聚合 Comm 与 Stream", tone: "control" },
      { label: "Planner", detail: "选择通道并生成 Plan", tone: "control" },
      { label: "Work Batch", detail: "设备侧工作描述", tone: "gpu" },
      { label: "Proxy Ops", detail: "网络侧并行计划", tone: "network" },
      { label: "Kernel Launch", detail: "统一 Kernel 执行", tone: "gpu" },
    ],
    lessons: [
      {
        id: "api-to-task",
        title: "集合通信 API 到 Task",
        lead: "API 参数经过 ncclInfo 和 enqueue 检查后，被保存为 ncclTaskColl 或 ncclTaskP2p；用户 sendbuff/recvbuff 地址在这里进入 Planner。",
        flow: ["ncclAllReduce", "ncclInfo", "ncclEnqueueCheck", "ncclTaskColl", "planner task queue"],
        takeaways: [
          "ncclInfo 的 sendbuff/recvbuff 是用户提供的缓冲区，不是 NCCL 内部协议 Buffer。",
          "Task 保存 count、datatype、op、root、stream 等语义，算法和协议可以稍后计算。",
          "API 返回前是否真正 Launch 取决于 Group 深度和 nonblocking 配置。",
        ],
        sources: [
          s("src/collectives.cc", "ncclAllReduce", "公开集合 API 构造 ncclInfo 的代表入口"),
          s("src/enqueue.cc", "ncclEnqueueCheck", "参数检查并追加任务"),
          s("src/include/comm.h", "struct ncclTaskColl", "Planner 的集合任务对象"),
        ],
      },
      {
        id: "group-semantics",
        title: "ncclGroupStart/End 语义",
        lead: "Group 把线程内多个 NCCL 调用聚合成一个提交边界，使多个通信域和多设备操作能统一预连接、规划与发射。",
        flow: ["GroupStart", "追加多个 Task", "GroupDepth--", "GroupEndInternal", "统一执行 Jobs"],
        takeaways: [
          "Group 可以嵌套，只有最外层 GroupEnd 才触发真正处理。",
          "多 GPU 单线程场景依赖 Group 避免逐个调用造成初始化或握手死锁。",
          "Group 不是 GPU 上的算法 Group，也不是 NCCL Channel。",
        ],
        sources: [
          s("src/group.cc", "ncclGroupStart / ncclGroupEnd", "公开 Group 边界"),
          s("src/group.cc", "ncclGroupEndInternal", "提交、阻塞与异步状态处理"),
          s("src/group.cc", "ncclGroupDepth / groupLocalReset", "线程内 Group 状态"),
        ],
      },
      {
        id: "group-jobs",
        title: "Group Job 与预连接",
        lead: "GroupEnd 会组织 communicator 列表、异步 Job 和 preconnect 工作，在真正规划前确保需要的运行时 Connector 已存在。",
        flow: ["comm queues", "preconnect queue", "async jobs", "groupLaunch", "planner"],
        takeaways: [
          "同一 Group 内的多个 comm 可能并行执行初始化或 preconnect。",
          "Runtime Connect 模式下，P2P send/recv Task 会把待连接 comm 放入 preconnect 链表。",
          "错误会传播到 Group 内相关 communicator 的 asyncResult。",
        ],
        sources: [
          s("src/group.cc", "groupLaunch", "Group Job 的主执行函数"),
          s("src/group.cc", "ncclP2PPreconnectFunc", "按需建立 P2P Connector"),
          s("src/include/comm.h", "preconnectNext / groupNext", "Group 内 communicator 链接"),
        ],
      },
      {
        id: "planner-structures",
        title: "Planner 核心结构",
        lead: "Planner 持有 Task 队列、Stream 列表、Plan 队列和临时内存，负责把高层操作变成可发射的 ncclKernelPlan。",
        flow: ["task queues", "stream list", "schedule", "ncclKernelPlan", "plan queue"],
        takeaways: [
          "Task 描述用户意图，Plan 描述一次实际 Launch 的资源和工作组合。",
          "一个 Group 可能生成多个 Plan，以满足 Work FIFO 容量、注册资源或 Stream 约束。",
          "Plan 同时持有 GPU Work、Proxy 操作和清理回调。",
        ],
        sources: [
          s("src/include/comm.h", "struct ncclKernelPlanner", "任务与计划总容器"),
          s("src/include/comm.h", "struct ncclKernelPlan", "单次 Launch 计划"),
          s("src/enqueue.cc", "ncclLaunchPrepare", "驱动各类 Task 调度并生成 Plan"),
        ],
      },
      {
        id: "schedule-work",
        title: "Task 调度到 Channel 与 Work Batch",
        lead: "算法、协议和 nChannels 确定后，Planner 按 Channel 切分工作，编码 ncclDevWorkColl/P2p 并组成 ncclDevWorkBatch。",
        flow: ["算法参数", "选择 Channel", "DevWork", "WorkBatch", "workQueue"],
        takeaways: [
          "Work Batch 是 GPU Kernel 的调度单元，可以包含一个或多个连续 Work。",
          "Channel 决定数据分片和 blockIdx 对应关系，Task 本身不直接等于一个 CUDA block。",
          "Work 类型区分 collective、registered collective、P2P、RMA 等设备执行路径。",
        ],
        sources: [
          s("src/enqueue.cc", "scheduleCollTasksToPlan", "集合任务调度"),
          s("src/include/device.h", "ncclDevWorkBatch / ncclDevWorkColl", "设备侧工作描述"),
          s("src/include/comm.h", "ncclWorkList / ncclWorkBatchList", "Host 侧 Work 队列节点"),
        ],
      },
      {
        id: "proxy-plan",
        title: "GPU Work 与 ProxyOp 配对",
        lead: "需要网络或 CE 推进的 Connector 会为同一操作生成 ncclProxyOp；GPU 和 Proxy 通过 step、connFifo 与共享计数器协同。",
        flow: ["GPU Work", "ncclProxyOp", "proxyAppend", "shared step", "并行推进"],
        takeaways: [
          "并非所有 P2P Connector 都生成运行时 ProxyOp，纯 GPU P2P 通常不需要。",
          "ProxyOp 中的 chunkSteps、sliceSteps、nsteps 必须与 Kernel 使用的协议节奏一致。",
          "Plan 的 Proxy 操作在 Kernel Launch 前后按严格顺序提交和启动。",
        ],
        sources: [
          s("src/proxy.cc", "ncclProxySaveOp", "把操作保存为 Proxy 计划"),
          s("src/include/proxy.h", "struct ncclProxyOp", "网络/CE 进度任务"),
          s("src/enqueue.cc", "scheduleP2pTasksToPlan / ncclAddProxyOpIfNeeded", "为 P2P Task 构造 ProxyOp"),
        ],
      },
      {
        id: "launch-phases",
        title: "Launch Prepare、Kernel、Finish",
        lead: "Launch 被拆成准备、上传/启动和收尾：处理 Stream 依赖、Work FIFO、Proxy start、Kernel 参数以及 completion event。",
        flow: ["ncclLaunchPrepare", "upload Work", "Proxy Start", "cudaLaunchKernel", "ncclLaunchFinish"],
        takeaways: [
          "强 Stream 与 Event 用于在用户 Stream、Host Stream 和 Device Stream 间建立依赖。",
          "Kernel 使用统一入口，通过 devFuncId 和 Work Batch 分发到具体算法实现。",
          "Finish 阶段安排清理和完成事件，不代表同步等待 GPU 全部完成。",
        ],
        sources: [
          s("src/enqueue.cc", "ncclLaunchPrepare", "准备每个 communicator 的 Plan"),
          s("src/enqueue.cc", "ncclLaunchKernel", "提交 NCCL CUDA Kernel"),
          s("src/enqueue.cc", "ncclLaunchFinish", "完成依赖和回收安排"),
        ],
      },
      {
        id: "cuda-graph",
        title: "CUDA Graph 与持久 Plan",
        lead: "捕获模式要求 Work、注册资源和清理生命周期能跨越普通 API 返回，NCCL 会构造可被 Graph 重放的持久计划。",
        flow: ["Stream Capture", "persistent plan", "graph host node", "replay", "graph cleanup"],
        takeaways: [
          "捕获期间不能依赖每次重放都重新执行 Host 规划逻辑。",
          "Graph 注册可把用户 Buffer 映射和网络注册绑定到 Graph 生命周期。",
          "Runtime Connect 与 CUDA Graph 需要预连接或可捕获的连接策略配合。",
        ],
        sources: [
          s("src/enqueue.cc", "persistentDestructor", "捕获状态下的 Plan 生命周期"),
          s("src/register/coll_reg.cc", "ncclRegisterCollBuffers", "集合通信 Buffer 注册"),
          s("src/include/strongstream.h", "ncclStrongStream", "捕获兼容的内部 Stream 管理"),
        ],
      },
    ],
  },
  {
    id: "algo-protocol",
    number: 5,
    title: "算法与协议选择",
    english: "Algorithm & Protocol Selection",
    summary: "根据函数类型、消息大小、节点规模、图带宽、延迟模型和能力约束，在 Ring、Tree、PAT、CollNet、NVLS 与 LL/LL128/SIMPLE 组合中选择预计时间最短者。",
    question: "为什么同一个 AllReduce 在不同消息大小和机器上会选择不同算法与协议？",
    outcome: "能够解释候选组合、可用性过滤、时间模型和环境变量覆盖，并读懂 NCCL INFO 日志中的 algorithm/protocol 结果。",
    accent: "amber",
    diagramTitle: "算法 × 协议的候选筛选",
    diagram: [
      { label: "操作语义", detail: "Func / Count / Type", tone: "control" },
      { label: "能力过滤", detail: "Topo、注册、节点数", tone: "topology" },
      { label: "算法候选", detail: "Ring/Tree/PAT/NVLS/COLLNET", tone: "control" },
      { label: "协议候选", detail: "LL/LL128/SIMPLE", tone: "gpu" },
      { label: "时间模型", detail: "latency + bytes/bw", tone: "control" },
      { label: "最终参数", detail: "algo/proto/channel/thread", tone: "gpu" },
    ],
    lessons: [
      {
        id: "selection-surface",
        title: "选择发生在哪里",
        lead: "Task 进入 Planner 后，NCCL 枚举算法和协议组合，通过 ncclTopoGetAlgoTime 估算执行时间，再写回 task 的 algorithm/protocol。",
        flow: ["Task", "候选枚举", "ncclGetAlgoInfo", "ncclTopoGetAlgoTime", "最小 time", "Task 参数"],
        takeaways: [
          "拓扑搜索阶段生成各算法图，但不决定每一次用户调用必须使用哪个算法。",
          "算法选择是按操作和消息大小发生的，同一 comm 可在不同调用中选择不同组合。",
          "选择结果还会影响 nChannels、nWarps、chunkSize 和 Proxy nsteps。",
        ],
        sources: [
          s("src/enqueue.cc", "ncclGetAlgoInfo / topoGetAlgoInfo", "枚举并选择算法/协议"),
          s("src/graph/tuning.cc", "ncclTopoGetAlgoTime", "时间估算接口"),
          s("src/include/comm.h", "struct ncclTaskColl", "algorithm/protocol 字段是最终选择落点"),
        ],
      },
      {
        id: "tuning-model",
        title: "调优模型初始化",
        lead: "通信域初始化末尾根据图的带宽、节点规模、CPU 架构、网络属性和协议常量建立 latency/bandwidth 表。",
        flow: ["Graph BW", "Hardware/Net properties", "Tuner constants", "latencies[][][]", "bandwidths[][][]"],
        takeaways: [
          "模型是经验与拓扑信息的组合，不是运行每个候选算法做在线 benchmark。",
          "每个 collective × algorithm × protocol 组合都有独立可用性和性能常量。",
          "外部 Tuner Plugin 可以覆盖选择或 chunk size。",
        ],
        sources: [
          s("src/graph/tuning.cc", "ncclTopoInitTunerConstants", "初始化调优常量"),
          s("src/graph/tuning.cc", "ncclTopoTuneModel", "构建算法协议性能表"),
          s("src/plugin/tuner.cc", "ncclTunerPluginLoad", "外部调优插件适配层"),
        ],
      },
      {
        id: "algo-eligibility",
        title: "算法可用性约束",
        lead: "并不是所有集合操作都支持所有算法；节点数、CollNet/NVLS 能力、注册模式和数据类型会先过滤候选。",
        flow: ["Collective Func", "Pattern support", "Graph available", "feature flags", "eligible algorithms"],
        takeaways: [
          "Ring 与 Tree 覆盖面最广；PAT 主要服务特定 AllGather/ReduceScatter 场景。",
          "CollNet 需要插件、头节点和专属图可用，NVLS 需要 multicast/cuMem 平台支持。",
          "算法可用性和性能优劣是两层判断：先过滤，再比较时间。",
        ],
        sources: [
          s("src/enqueue.cc", "ncclGetAlgoInfo / topoGetAlgoInfo", "按函数与能力过滤候选"),
          s("src/enqueue.cc", "comm->initAlgoChannels", "运行时连接模式下按需初始化算法 Channel"),
          s("src/include/device.h", "NCCL_ALGO_RING", "设备侧算法编号枚举的起点"),
        ],
      },
      {
        id: "protocol-eligibility",
        title: "LL、LL128 与 SIMPLE",
        lead: "协议决定 Buffer 编码、线程组织和同步粒度：LL 偏低延迟，LL128 提高有效载荷比例，SIMPLE 面向大块带宽。",
        flow: ["消息大小", "架构/路径约束", "LL", "LL128", "SIMPLE"],
        takeaways: [
          "LL/LL128 通过行内 flag 或数据布局减少同步成本，但有效载荷比例和适用架构不同。",
          "SIMPLE 使用常规 Buffer 和 step 流水，适合大消息并支持 Direct、注册和网络路径。",
          "协议不是 Transport：P2P、SHM、NET Connector 都可能承载多个协议 Buffer。",
        ],
        sources: [
          s("src/device/prims_ll.h", "ProtoLL", "LL 协议 Primitive"),
          s("src/device/prims_ll128.h", "ProtoLL128", "LL128 数据与 flag 布局"),
          s("src/device/prims_simple.h", "ProtoSimple", "SIMPLE step Buffer"),
        ],
      },
      {
        id: "time-model",
        title: "时间模型与修正项",
        lead: "基本估算可以看成 latency + traffic/bandwidth，再叠加算法步数、节点间延迟、协议效率和特定平台修正。",
        flow: ["base latency", "effective bandwidth", "traffic bytes", "pattern correction", "estimated time"],
        takeaways: [
          "Ring 的带宽利用率高但步数随 nranks 增长；Tree 通常有更低的层级延迟。",
          "跨节点网络延迟、Rail 数量和 CollNet/NVLS 聚合能力会改变模型。",
          "模型用于相对选择，不应把估算值当作精确端到端 benchmark 结果。",
        ],
        sources: [
          s("src/graph/tuning.cc", "ncclTopoGetAlgoTime", "组合 latency 与 bandwidth"),
          s("src/graph/tuning.cc", "latencies / bandwidths", "模型表与修正"),
          s("src/enqueue.cc", "trafficBytes", "操作对应的通信流量估算"),
        ],
      },
      {
        id: "launch-parameters",
        title: "Channel、Thread 与 Chunk 联合选择",
        lead: "选中算法/协议后，还要根据消息大小和模型限制收缩 nChannels、确定 nWarps，并计算该协议可接受的 chunk size。",
        flow: ["selected algo/proto", "nMaxChannels", "nChannels", "nWarps", "chunkSize"],
        takeaways: [
          "使用更多 Channel 能提高并行度，但小消息会因额外 block 和同步开销而变慢。",
          "协议 Buffer 上限、step 数和算法 loop 决定单个 chunk 的最大值。",
          "最终参数被编码进 ncclDevWorkColl，而不是 Kernel 运行时重新搜索。",
        ],
        sources: [
          s("src/enqueue.cc", "ncclGetAlgoInfo", "计算集合 Work 的通道、线程和 chunk 参数"),
          s("src/enqueue.cc", "ncclGetAlgoInfo / calcCollChunking", "能力、Channel 与 chunk 修正"),
          s("src/include/device.h", "ncclDevWorkColl", "设备侧最终参数"),
        ],
      },
      {
        id: "overrides",
        title: "环境变量、Config 与 Tuner 覆盖",
        lead: "NCCL_ALGO、NCCL_PROTO、线程阈值和 Tuner Plugin 可以缩小候选或覆盖模型，适合验证问题，但也可能破坏自动调优。",
        flow: ["default model", "env filter", "comm config", "tuner callback", "final choice"],
        takeaways: [
          "强制算法或协议前应确认该组合在当前操作和平台上可用。",
          "调试时一次只改变一个维度，并保留 NCCL_DEBUG=INFO 的选择日志。",
          "生产环境长期强制参数需要跨消息大小和拓扑验证。",
        ],
        sources: [
          s("src/graph/tuning.cc", "parseList / algoEnable / protoEnable", "NCCL_ALGO 与 NCCL_PROTO 候选过滤"),
          s("src/enqueue.cc", "tuner->getCollInfo / tuner->getChunkSize", "调用 Tuner 的算法与 Chunk 回调"),
          s("src/init.cc", "parseCommConfig", "通信域配置入口"),
        ],
        caution: "强制 Ring 或 SIMPLE 并不等于一定更快；它绕过的是选择空间，不是硬件瓶颈。",
      },
    ],
  },
  {
    id: "chunk-slice-step",
    number: 6,
    title: "Chunk、Slice、Step、Buffer 机制",
    english: "Chunk, Slice, Step & Buffer",
    summary: "解释用户消息如何按 Channel 和算法 Loop 切成 Chunk，再按协议流水拆成 Slice/Step，并通过循环 Buffer、head/tail 实现背压。",
    question: "一个 Channel 内 chunk、slice、step 到底是什么关系，大小由谁决定？",
    outcome: "能够用具体数值推导单 Channel 数据分片、stepSize、chunkSteps、sliceSteps 和循环 Buffer 位置。",
    accent: "orange",
    diagramTitle: "单 Channel 内的数据层级",
    diagram: [
      { label: "User Buffer", detail: "完整消息", tone: "control" },
      { label: "Channel Part", detail: "按 Channel 分片", tone: "gpu" },
      { label: "Chunk", detail: "算法一次推进单位", tone: "gpu" },
      { label: "Slice", detail: "Primitive 流水单位", tone: "gpu" },
      { label: "Step Slot", detail: "step % NCCL_STEPS", tone: "transport" },
      { label: "head / tail", detail: "生产消费背压", tone: "transport" },
    ],
    lessons: [
      {
        id: "size-vocabulary",
        title: "概念与作用域",
        lead: "Chunk 属于算法和 Channel 的数据分块；Slice 属于 Primitive 一次等待/拷贝/发布的流水粒度；Step 是循环协议 Buffer 的逻辑序号。",
        flow: ["message", "channel partition", "chunk", "slice", "step slot"],
        takeaways: [
          "一个 Chunk 可以包含一个或多个 Slice，具体由 chunkSteps 与 sliceSteps 比例决定。",
          "Step 是单调递增计数，实际 Buffer 槽位通过 step % NCCL_STEPS 循环使用。",
          "Work Batch 是调度结构，不能和 Chunk 或 Slice 视为同一级数据单位。",
        ],
        sources: [
          s("src/include/comm.h", "chunkSteps / sliceSteps", "Task/Proxy 的流水参数"),
          s("src/device/primitives.h", "SlicePerChunk / StepPerSlice", "Primitive 编译期关系"),
          s("src/include/device.h", "NCCL_STEPS", "协议循环槽位数量"),
        ],
      },
      {
        id: "buffer-sizes",
        title: "协议 Buffer 与 stepSize",
        lead: "comm->buffSizes 为 LL、LL128、SIMPLE 分别设置总 Buffer；SIMPLE 的单 step 容量通常是 buffSize/NCCL_STEPS。",
        flow: ["NCCL_BUFFSIZE", "comm->buffSizes[proto]", "NCCL_STEPS", "stepSize", "slot address"],
        takeaways: [
          "每个 Connector 为不同协议保存独立 buffs 指针。",
          "SIMPLE stepSize 是字节容量，算法元素数还要除以 datatype size 并考虑对齐。",
          "LL/LL128 有各自的行布局和有效数据比例，不能直接套用 SIMPLE 公式。",
        ],
        sources: [
          s("src/init.cc", "computeBuffSizes", "协议 Buffer 默认值和环境变量"),
          s("src/include/device.h", "stepSize", "ncclConnInfo 中记录的 SIMPLE step 容量"),
          s("src/transport/p2p.cc", "p2pSendConnect", "写入 SIMPLE stepSize 的实例"),
        ],
      },
      {
        id: "channel-chunk",
        title: "Channel 分片与 Chunk 计算",
        lead: "算法先按 loopOffset 和 nChannels 确定当前 Channel 的数据区间，再用 chunkSize 选择本轮处理的连续元素。",
        flow: ["nBytes", "nChannels", "loopSize", "channel offset", "实际 nelem/chunkSize"],
        takeaways: [
          "不能简单认为每个 Channel 永远获得 nBytes/nChannels；最后一轮和不整除时会收缩。",
          "Ring 每个 Loop 的 nchunksPerLoop 与 nranks 相关，Tree/PAT 的 Pattern 关系不同。",
          "chunkSize 是最大计划值，Kernel 会把当前实际处理量收缩到剩余元素；源码通常用局部 nelem 或 chunkSize 表达。",
        ],
        sources: [
          s("src/enqueue.cc", "loopSize", "Host 侧 Chunk 与循环跨度计算"),
          s("src/device/all_reduce.h", "runRing / runTree", "设备侧 offset 与当前 nelem/chunkSize"),
          s("src/include/device.h", "ncclDevWorkColl", "Work 中的 chunk 字段"),
        ],
      },
      {
        id: "slice-relation",
        title: "Chunk 与 Slice 的关系",
        lead: "Primitive 模板用 SlicePerChunk、StepPerSlice 计算一个 Chunk 需要多少次协议等待和发布；Slice 是在 Chunk 内部推进的。",
        flow: ["chunkSteps", "sliceSteps", "SlicePerChunk = chunkSteps/sliceSteps", "slice loop", "post step"],
        takeaways: [
          "Ring SIMPLE 中常见关系是 SlicePerChunk = chunkSteps / sliceSteps，StepPerSlice = sliceSteps。",
          "每个 Slice 的实际元素数还受 SliceSize、剩余元素和线程对齐限制。",
          "sliceSteps 越小，流水更细；但同步和 Proxy 请求次数也可能增加。",
        ],
        sources: [
          s("src/device/prims_simple.h", "genericOp", "Chunk 内 SIMPLE Slice 循环"),
          s("src/device/prims_simple.h", "sliceSize = stepSize * StepPerSlice", "SIMPLE Slice 基准容量及其运行时收缩"),
          s("src/include/proxy.h", "chunkSteps / sliceSteps", "Proxy 与 Kernel 节奏对齐"),
        ],
      },
      {
        id: "step-fifo",
        title: "Step 循环与 head/tail 背压",
        lead: "生产者只有在 step < head + NCCL_STEPS 时才能复用槽位；发布后推进 tail，消费者完成后推进 head。",
        flow: ["等待空槽", "slot = step % STEPS", "写/读 slice", "tail 发布", "head 回收"],
        takeaways: [
          "head 表示消费者释放到哪里，tail 表示生产者提交到哪里。",
          "循环槽位复用必须以单调 step 计数防止 ABA 式混淆。",
          "网络 Proxy 和 GPU Kernel 观察的是同一逻辑 step，但地址可能位于 Host 或 Device Memory。",
        ],
        sources: [
          s("src/device/prims_simple.h", "waitPeer / postPeer", "SIMPLE GPU 等待与发布"),
          s("src/include/comm.h", "ncclSendMem / ncclRecvMem", "head、tail 与 connFifo"),
          s("src/transport/net.cc", "sendProxyProgress", "网络发送侧按 Step 同步推进"),
        ],
      },
      {
        id: "simple-buffer",
        title: "SIMPLE 协议流水",
        lead: "SIMPLE 使用常规数据 Buffer，每个 step 对应一段连续区域，适合大消息、Direct 指针和网络注册。",
        flow: ["stepSize", "slice offset", "copy/reduce", "fence", "tail/head"],
        takeaways: [
          "P2P Write、P2P Read、SHM 与 NET 会让 buffs 指向不同位置，但 Primitive 接口保持统一。",
          "Direct 模式可通过 ptrExchange 让部分路径绕过内部 SIMPLE Buffer。",
          "跨 GPU/网络发布前需要正确的 memory fence 保证数据先于进度可见。",
        ],
        sources: [
          s("src/device/prims_simple.h", "ProtoSimple", "SIMPLE 协议读写实现"),
          s("src/device/prims_simple.h", "genericOp", "SIMPLE Slice 循环"),
          s("src/include/device.h", "struct ncclConnInfo", "buffs 与 ptrExchange 给出数据地址来源"),
        ],
      },
      {
        id: "ll-buffers",
        title: "LL 与 LL128 Buffer",
        lead: "LL 将数据与 flag 编码在较小传输行中；LL128 用 128-bit 友好布局提高数据占比，并依赖更严格的对齐与架构条件。",
        flow: ["payload encode", "line flags", "remote write", "flag poll", "payload decode"],
        takeaways: [
          "LL 的 flag 让消费者逐行确认可见性，减少单独 tail 同步依赖。",
          "LL128 每个线段保留同步元素，实际有效负载不是 Buffer 字节数的 100%。",
          "协议 Buffer 大小和最大线程数在初始化常量中分别配置。",
        ],
        sources: [
          s("src/device/prims_ll.h", "LLGenericOp", "LL 数据行与 flag 的收发规约循环"),
          s("src/device/prims_ll128.h", "loadRegsBegin / storeRegs", "LL128 数据行的装载与存储"),
          s("src/init.cc", "DEFAULT_LL_BUFFSIZE / DEFAULT_LL128_BUFFSIZE", "默认 Buffer 容量"),
        ],
      },
      {
        id: "worked-example",
        title: "单 Channel 计算示例",
        lead: "假设 SIMPLE Buffer 为 4 MiB、NCCL_STEPS=8，则 stepSize=512 KiB；若 chunkSteps=4、sliceSteps=1，一个 Chunk 最多使用 4 个 step，并拆成 4 个 Slice。",
        flow: ["4 MiB / 8", "stepSize 512 KiB", "chunkSteps 4", "sliceSteps 1", "4 slices/chunk"],
        takeaways: [
          "单个 Chunk 的协议 Buffer 上限约为 stepSize × chunkSteps，即示例中的 2 MiB。",
          "最后一个 Chunk 或 Slice 可小于上限，datatype 与线程对齐还会进一步修正元素数。",
          "Channel 数改变的是每个 Channel 负责的数据区间，不直接改变单 Connector 的 stepSize。",
        ],
        sources: [
          s("src/init.cc", "DEFAULT_BUFFSIZE", "SIMPLE 默认 4 MiB"),
          s("src/include/device.h", "NCCL_STEPS", "循环槽位数量"),
          s("src/device/primitives.h", "SlicePerChunk / StepPerSlice", "示例中的模板参数关系"),
        ],
        caution: "这是用于建立数量关系的上限示例，真实 chunkSize 还会被算法、消息剩余量和 Tuner 修正。",
      },
    ],
  },
  {
    id: "gpu-kernel",
    number: 7,
    title: "GPU Kernel 与 Primitives",
    english: "GPU Kernel & Primitives",
    summary: "统一 Kernel 从 Work FIFO 读取 Batch，根据 devFuncId 分发到算法模板；Primitives 把 send/recv/reduce/copy 组合成协议无关的流水操作。",
    question: "GPU 上真正执行 AllReduce 的代码如何找到 Channel、Peer、Buffer，并推进每一步通信？",
    outcome: "能够从 ncclKernelMain 追到 Ring/Tree 算法，再进入 Primitives 与 LL/LL128/SIMPLE 协议实现。",
    accent: "rose",
    diagramTitle: "GPU 执行栈",
    diagram: [
      { label: "Kernel Entry", detail: "ncclKernelMain", tone: "gpu" },
      { label: "Work Batch", detail: "Channel + WorkType", tone: "gpu" },
      { label: "Device Func", detail: "Func/Algo/Proto 分发", tone: "gpu" },
      { label: "Algorithm", detail: "Ring/Tree/PAT/NVLS", tone: "gpu" },
      { label: "Primitives", detail: "send/recv/reduce/copy", tone: "transport" },
      { label: "ConnInfo", detail: "buffs/head/tail", tone: "transport" },
    ],
    lessons: [
      {
        id: "kernel-generation",
        title: "Kernel 生成与函数编号",
        lead: "NCCL 通过生成脚本组合 collective、datatype、reduction op、algorithm 和 protocol，建立 devFuncId 到模板实例的分发表。",
        flow: ["generate.py", "组合实例", "devFuncId", "function table", "device function"],
        takeaways: [
          "不是每次运行时都进行复杂 C++ 模板选择，许多组合在构建阶段已经实例化。",
          "devFuncId 编码后的函数由 Work 指定。",
          "减少无效组合有助于控制二进制体积和编译时间。",
        ],
        sources: [
          s("src/device/generate.py", "ncclDevFuncTable", "生成设备函数表与编译列表"),
          s("src/include/device.h", "ncclDevFuncId", "由集合、规约、类型、算法和协议计算设备函数编号"),
          s("src/device/common.h", "ncclDevFuncTable", "Kernel 内按 funcId 调用设备函数表"),
        ],
      },
      {
        id: "kernel-main",
        title: "ncclKernelMain",
        lead: "每个 CUDA block 对应一个 Channel 上的执行上下文，Kernel 加载 comm、Channel 和 Work Batch，然后循环处理当前计划中的 Work。",
        flow: ["blockIdx", "ncclKernelComm", "ncclDevChannel", "load batch", "run work", "nextJump"],
        takeaways: [
          "Channel 与 blockIdx 的映射来自 Host Planner 的 Launch 配置。",
          "KernelComm 是 ncclComm 的设备侧精简镜像。",
          "Work FIFO 允许一个 Kernel 处理多项工作并减少频繁 Launch。",
        ],
        sources: [
          s("src/device/common.h", "ncclKernelMain", "统一设备入口"),
          s("src/include/device.h", "ncclKernelComm", "设备侧通信域"),
          s("src/include/device.h", "ncclDevChannel", "设备侧 Channel"),
        ],
      },
      {
        id: "work-batch-device",
        title: "Work Batch 解码",
        lead: "Kernel 用 batch.workType、offsetBase 和 offsetBitset 找到 ncclDevWorkColl/P2p，再沿 Batch Header 数组中的 nextJump 处理本 Channel 的下一批。",
        flow: ["ncclDevWorkBatch", "workType", "work offset", "work elements", "next batch"],
        takeaways: [
          "Batch 是调度容器，Work 才携带具体用户地址、count 和算法参数。",
          "同一 Batch 内 Work 的布局经过对齐，避免设备侧动态分配。",
          "普通 FIFO 的回收由 Kernel 完成事件回调推进 workFifoConsumed，不能与 Connector 的 head/tail 混淆。",
        ],
        sources: [
          s("src/include/device.h", "ncclDevWorkBatch", "批次头与跳转信息"),
          s("src/device/common.h", "loadWorkBatchToShmem", "设备侧 Batch 与 Work 加载逻辑"),
          s("src/include/comm.h", "workFifoProduced", "Host 侧 FIFO 生产位置"),
        ],
      },
      {
        id: "algorithm-kernels",
        title: "Ring、Tree 与其他算法模板",
        lead: "算法文件决定每个 Rank 在每轮处理哪块数据，以及按什么顺序调用 Primitive；通信细节下沉到统一 Primitive。",
        flow: ["pattern loop", "offset/chunk", "recv/reduce/send", "next step", "final copy"],
        takeaways: [
          "Ring AllReduce 通常由 ReduceScatter 与 AllGather 两阶段组成。",
          "Tree 通过 up/down 邻居表达向上规约和向下广播。",
          "PAT、NVLS、CollNet 使用不同拓扑，但仍复用 Work 与部分 Primitive 抽象。",
        ],
        sources: [
          s("src/device/all_reduce.h", "runRing / runTree", "AllReduce 主要算法"),
          s("src/device/all_gather.h", "runRing", "AllGather 的 Ring 主循环以及同文件中的 PAT/NVLS 特化"),
          s("src/device/reduce_scatter.h", "runRing", "ReduceScatter 的 Ring 主循环以及同文件中的 PAT/NVLS 特化"),
        ],
      },
      {
        id: "primitives-interface",
        title: "Primitives 抽象",
        lead: "Primitives 模板绑定线程、协议、RedOp、Source/Destination 数量和 Direct 能力，对算法暴露 send、recv、copy、reduce 等组合操作。",
        flow: ["Primitives ctor", "load ConnInfo", "fan in/out", "genericOp", "destructor/barrier"],
        takeaways: [
          "算法代码只表达通信语义，不直接处理 CUDA IPC、SHM 或 NET。",
          "Fan 参数决定当前 Primitive 连接多少上游和下游 Peer。",
          "构造阶段从 Channel peer 表取得 send/recv ncclConnInfo。",
        ],
        sources: [
          s("src/device/primitives.h", "class Primitives", "设备通信抽象主体"),
          s("src/device/primitives.h", "FanAsymmetric / FanSymmetric", "连接扇入扇出"),
          s("src/include/device.h", "ncclConnInfo", "Primitive 的统一连接输入"),
        ],
      },
      {
        id: "generic-op",
        title: "genericOp 流水核心",
        lead: "genericOp 在每个 Slice 中等待 Peer、取得 src/dst 指针、执行 reduceCopy，最后发布进度并进入下一个 Slice。",
        flow: ["waitPeer", "compute pointers", "reduceCopy", "fence", "postPeer", "advance step"],
        takeaways: [
          "WaitRecv/WaitSend 模板参数在编译期裁剪不需要的分支。",
          "Src/Dst 可以同时包含用户 Buffer、本地协议 Buffer 和远端映射 Buffer。",
          "线程角色被划分为同步线程、数据线程和可能的网络 unpack 线程。",
        ],
        sources: [
          s("src/device/prims_simple.h", "genericOp", "SIMPLE Slice 级通信主循环"),
          s("src/include/nccl_device/impl/reduce_copy__impl.h", "reduceCopy", "向量化复制与规约实现"),
          s("src/device/prims_simple.h", "waitPeer / postPeer", "SIMPLE 协议进度同步"),
        ],
      },
      {
        id: "protocol-specialization",
        title: "协议特化如何接入 Primitive",
        lead: "ProtoLL、ProtoLL128 和 ProtoSimple 为 Primitive 提供 load/store、SliceSize、flag 和 fence 行为，使算法与协议实现解耦。",
        flow: ["Proto type", "protocol traits", "load/store", "sync rule", "genericOp"],
        takeaways: [
          "同一算法模板可通过不同 Proto 实例产生完全不同的 Buffer 访问方式。",
          "LL/LL128 的同步嵌入数据线，SIMPLE 更依赖 head/tail step。",
          "网络 unpack 等特殊路径也通过协议和 ConnInfo 标志接入。",
        ],
        sources: [
          s("src/device/prims_ll.h", "ProtoLL", "LL traits 与操作"),
          s("src/device/prims_ll128.h", "ProtoLL128", "LL128 traits 与操作"),
          s("src/device/prims_simple.h", "ProtoSimple", "SIMPLE traits 与操作"),
        ],
      },
      {
        id: "direct-and-errors",
        title: "Direct、同步与错误可见性",
        lead: "Direct 指针、registered buffer 和 abort flag 改变数据地址或退出路径，但必须保持 step 协议和 Rank 间一致性。",
        flow: ["ptrExchange", "direct user buffer", "memory fence", "abortFlag", "cleanup"],
        takeaways: [
          "Direct Read/Write 仍要通过 ptrExchange 协调用户地址和操作缩放参数。",
          "Kernel 轮询必须检查 abortFlag，避免对端退出后永久等待。",
          "设备错误通常在后续 CUDA/NCCL 查询点暴露，Host API 的异步语义要单独考虑。",
        ],
        sources: [
          s("src/device/prims_simple.h", "DirectWrite", "DirectRead/DirectWrite 用户 Buffer 直连分支"),
          s("src/include/device.h", "abortFlag", "ncclKernelComm 中的设备中止标志"),
          s("src/enqueue.cc", "devWork.netRegUsed", "Host 侧注册结果写入 Work"),
        ],
      },
    ],
  },
  {
    id: "proxy-network",
    number: 8,
    title: "Proxy 与网络进度线程",
    english: "Proxy & Network Progress",
    summary: "Proxy 把 GPU 不能直接完成的网络、CE 和部分共享资源操作移到 Host 进度线程，通过 connection、op、sub 和状态机批量推进。",
    question: "GPU Kernel 发出网络通信意图后，Proxy 如何让 NIC 真正发送、接收并回写完成进度？",
    outcome: "能够解释 Proxy Service 与 Progress 的职责、ProxyOp 生命周期、NET send/recv 状态机和 GPU-Proxy 同步。",
    accent: "violet",
    diagramTitle: "GPU、Proxy 与 NIC 的并行流水",
    diagram: [
      { label: "GPU Kernel", detail: "写 connFifo / step", tone: "gpu" },
      { label: "Proxy Op", detail: "op + sub + connector", tone: "control" },
      { label: "Progress Thread", detail: "Ready → Progress → None", tone: "network" },
      { label: "ncclNet Plugin", detail: "isend/irecv/test", tone: "network" },
      { label: "NIC / Fabric", detail: "DMA 与网络传输", tone: "network" },
      { label: "Completion", detail: "head/tail 回写", tone: "transport" },
    ],
    lessons: [
      {
        id: "why-proxy",
        title: "为什么需要 Proxy",
        lead: "GPU 可以直接访问映射内存，但普通网络 API、文件描述符、socket、插件上下文和 CUDA CE 控制仍需要 Host 线程。",
        flow: ["GPU request", "Host-visible FIFO", "Proxy API call", "async request", "completion"],
        takeaways: [
          "Proxy 不是所有通信的必经数据面；纯 P2P GPU load/store 通常无需持续 Proxy。",
          "NET、CollNet、P2P CE 模式和部分 SHM 资源管理依赖 Proxy。",
          "Proxy 让 Kernel 与网络插件并行推进，而不是每个 Slice 都阻塞 Host API 线程。",
        ],
        sources: [
          s("src/proxy.cc", "ncclProxyProgress", "Proxy 数据进度线程入口"),
          s("src/include/proxy.h", "ncclProxyState", "Proxy 全局状态"),
          s("src/include/device.h", "ncclConnFifo", "GPU 到 Proxy 的请求描述"),
        ],
      },
      {
        id: "service-progress",
        title: "Service 线程与 Progress 线程",
        lead: "Service 侧处理 setup/connect/free/register 等控制请求；Progress 侧轮询已提交 ProxyOp 并调用 transport 的 proxyProgress。",
        flow: ["client request", "proxyService", "connection callback", "proxyProgress", "transport progress"],
        takeaways: [
          "控制请求可以阻塞等待结果，但数据进度使用长期循环的非阻塞状态机。",
          "Proxy connection 绑定 transportResources 和对应的 progress 回调。",
          "同进程与跨进程 Rank 通过本地 IPC/socket 访问拥有资源的 Proxy。",
        ],
        sources: [
          s("src/proxy.cc", "ncclProxyService", "处理控制消息"),
          s("src/proxy.cc", "ncclProxyProgress", "推进活跃操作"),
          s("src/include/proxy.h", "ncclProxyConnection", "连接与回调上下文"),
        ],
      },
      {
        id: "proxy-connection",
        title: "ProxyConnection 建立",
        lead: "Transport setup 通过 ncclProxyConnect 找到目标 Proxy Rank，再以 MsgSetup/Connect 调用 send 或 recv 方向回调创建插件资源。",
        flow: ["ncclProxyConnect", "transport id/direction", "MsgSetup", "MsgConnect", "ProxyConnection ready"],
        takeaways: [
          "Proxy Rank 可能是当前 Rank，也可能是 PXN 中间 Rank 或更靠近 NIC 的 Rank。",
          "ProxyConnection 与 GPU ncclConnector 有关联，但两者生命周期和资源指针不同。",
          "Transport 的 proxySetup/proxyConnect 返回的信息会被主进程写入 ncclConnect 或 connectMap。",
        ],
        sources: [
          s("src/proxy.cc", "ncclProxyConnect", "创建客户端到 Proxy 的连接"),
          s("src/proxy.cc", "ncclProxyCallBlocking", "同步控制调用"),
          s("src/include/transport.h", "struct ncclTransportComm", "Transport 的 Proxy setup/connect/progress 接口"),
        ],
      },
      {
        id: "proxy-op",
        title: "ProxyOp、Args 与 Sub",
        lead: "Planner 产生逻辑 ncclProxyOp，Proxy 将可合并的操作组织成 ncclProxyArgs；每个 Peer/Connector 作为一个 Sub 独立保存 posted/transmitted/done。",
        flow: ["ncclProxyOp", "append", "group into Args", "Subs", "progress callback"],
        takeaways: [
          "Args 代表一次批量进度调用，Sub 代表其中一条 Connector 的局部状态。",
          "chunkSteps、sliceSteps、nsteps 和 protocol 决定每个 Sub 的流水节奏。",
          "共享网络通信可把多个 Channel 的 Sub 合并，提高网络插件批量效率。",
        ],
        sources: [
          s("src/include/proxy.h", "ncclProxyOp / ncclProxyArgs / ncclProxySubArgs", "进度数据结构"),
          s("src/proxy.cc", "ncclProxySaveOp", "Host Planner 保存 ProxyOp"),
          s("src/proxy.cc", "ProxyAppend", "追加并合并待执行操作"),
        ],
      },
      {
        id: "net-send-progress",
        title: "NET Send 状态机",
        lead: "Send Proxy 等待 GPU 发布 Slice，选择 Host/GPU Buffer 和 mhandle，调用 isend，并在 test 完成后推进发送侧 head。",
        flow: ["wait GPU tail/size", "post isend", "transmitted", "test request", "advance head"],
        takeaways: [
          "posted 表示准备了多少 step，transmitted 表示已提交网络，done 表示已完成回收。",
          "GDR 允许网络插件直接读取 GPU Buffer；非 GDR 路径先由 GPU 写 Host staging。",
          "网络 request 可能跨多次 progress 调用才完成。",
        ],
        sources: [
          s("src/transport/net.cc", "sendProxyProgress", "NET 发送进度状态机"),
          s("src/include/plugin/net/net_v12.h", "isend / test", "网络插件非阻塞发送与完成测试接口"),
          s("src/transport/net.cc", "sendNetResources", "发送侧插件与 Buffer 资源"),
        ],
      },
      {
        id: "net-recv-progress",
        title: "NET Recv 状态机",
        lead: "Recv Proxy 先发布 irecv，完成后按需 flush GPU 可见性，再更新 tail 或 connFifo，让 GPU Kernel 消费到达的数据。",
        flow: ["post irecv", "NIC DMA", "test completion", "optional flush", "publish tail"],
        takeaways: [
          "Recv 必须先准备 Buffer 和 request，才能让远端 Send 匹配。",
          "某些 GDR 平台需要额外 flush，确保 NIC 写入对 GPU 可见。",
          "LL/LL128 和 SIMPLE 的 Buffer 位置、size 发布方式可能不同。",
        ],
        sources: [
          s("src/transport/net.cc", "recvProxyProgress", "NET 接收进度状态机"),
          s("src/graph/paths.cc", "ncclTopoNeedFlush", "GDR 可见性与 flush 类型"),
          s("src/transport/net.cc", "recvNetResources", "接收侧插件与 Buffer 资源"),
        ],
      },
      {
        id: "shared-network",
        title: "共享 Comm、Buffer 与批量",
        lead: "多个 Channel 可以共享 netComm 和大块 Buffer，通过 offset map 与 group 机制减少连接数、内存和插件调用开销。",
        flow: ["Channel connectors", "shared proxy resource", "connectMap offsets", "grouped requests", "shared completion"],
        takeaways: [
          "NET_SHARED_COMMS 与 NET_SHARED_BUFFERS 控制共享策略。",
          "connectMap 描述 Host/Device/Shared 各内存 bank 中控制结构和协议 Buffer 的偏移。",
          "共享提高效率，但要求严格区分 Channel、step 和 offset。",
        ],
        sources: [
          s("src/transport/net.cc", "connectMap", "统一描述网络连接内存布局"),
          s("src/transport/net.cc", "NET_SHARED_COMMS / NET_SHARED_BUFFERS", "共享策略参数"),
          s("src/transport/net.cc", "proxySharedInit", "初始化共享网络资源"),
        ],
      },
      {
        id: "proxy-failure",
        title: "Abort、错误与退出",
        lead: "Progress 循环必须同时观察插件错误、abortFlag、connection 状态和异步错误，保证对端退出时不会永久轮询。",
        flow: ["progress poll", "plugin error/abort", "mark async error", "stop ops", "proxyFree"],
        takeaways: [
          "网络错误可能在 isend/irecv 之后的 test 阶段才暴露。",
          "Abort 需要唤醒或终止 Service/Progress 线程，并释放半建立连接。",
          "诊断时同时观察 NCCL_DEBUG=INFO 的 NET/PROXY 日志和 async error。",
        ],
        sources: [
          s("src/proxy.cc", "ncclProxyService", "Proxy 服务循环与 abortFlag 退出条件"),
          s("src/transport/net.cc", "sendProxyFree / recvProxyFree", "释放网络 Proxy 侧通信对象"),
          s("src/init.cc", "ncclCommAbort", "通信域异常清理入口"),
        ],
      },
    ],
  },
  {
    id: "advanced",
    number: 9,
    title: "高级能力专题",
    english: "Advanced Capabilities",
    summary: "在基础 Ring/Tree/P2P/NET 之上，理解 CollNet、NVLS、PAT、运行时建连、Buffer 注册、MNNVL、GIN/RMA 与可靠性工具。",
    question: "新硬件和大规模集群能力如何接入 NCCL 的 Graph、Planner、Transport 与 Kernel 四层？",
    outcome: "能够判断高级能力改变的是拓扑、连接、Buffer、算法还是进度引擎，并找到对应源码入口。",
    accent: "slate",
    diagramTitle: "高级能力接入 NCCL 的位置",
    diagram: [
      { label: "Topo Extension", detail: "MNNVL / Fabric Domain", tone: "topology" },
      { label: "Algorithm", detail: "PAT / CollNet / NVLS", tone: "control" },
      { label: "Memory", detail: "Registration / Multicast", tone: "transport" },
      { label: "Execution", detail: "Symmetric / RMA / GIN", tone: "gpu" },
      { label: "Progress", detail: "Proxy / Device Network", tone: "network" },
      { label: "Observability", detail: "Profiler / RAS / Debug", tone: "advanced" },
    ],
    lessons: [
      {
        id: "collnet",
        title: "CollNet Chain 与 Direct",
        lead: "CollNet 把节点内 GPU 聚合与网络插件提供的集合能力结合，Chain 和 Direct 使用不同的头节点、扇入扇出与数据分布。",
        flow: ["CollNet graph", "head ranks", "local gather/reduce", "CollNet plugin", "local scatter/broadcast"],
        takeaways: [
          "CollNet 不是普通 NET Transport 自动选择，而是算法专属初始化和虚拟 Peer。",
          "Direct 模式可同时使用多个 Head，Chain 模式通过本地树链接网络端点。",
          "插件能力、节点阈值和图搜索共同决定是否启用。",
        ],
        sources: [
          s("src/transport/coll_net.cc", "ncclCollNetSetup", "CollNet 资源和连接"),
          s("src/graph/search.cc", "NCCL_TOPO_PATTERN_COLLNET_DIRECT", "CollNet 图搜索"),
          s("src/device/all_reduce.h", "NCCL_ALGO_COLLNET_DIRECT", "CollNet Direct 与 Chain 的设备执行特化"),
        ],
      },
      {
        id: "nvls",
        title: "NVLS 与 Multicast",
        lead: "NVLS 利用 NVLink SHARP 和 CUDA multicast memory，让多个本地 GPU 对同一 multicast 地址执行硬件辅助规约与广播。",
        flow: ["NVLS graph", "multicast group", "bind physical memory", "UC/MC address", "NVLS kernel"],
        takeaways: [
          "每个 Head 同时维护 unicast 与 multicast Buffer/credit 资源。",
          "NVLS Tree 用于跨节点或连接本地 NVLS 域与网络层。",
          "能力依赖 CUDA cuMem multicast API、GPU 架构和拓扑支持。",
        ],
        sources: [
          s("src/transport/nvls.cc", "ncclNvlsSetup / ncclNvlsBufferSetup", "创建 multicast 资源"),
          s("src/include/transport.h", "ncclNvlsSharedRes", "NVLS 共享资源"),
          s("src/device/all_reduce.h", "NCCL_ALGO_NVLS", "设备端 NVLS 与 NVLS Tree 数据流"),
        ],
      },
      {
        id: "pat",
        title: "PAT 算法",
        lead: "PAT 采用并行聚合树式的伙伴通信，在特定 AllGather/ReduceScatter 与单 GPU 每节点场景减少传统 Ring 的串行步数。",
        flow: ["mask rounds", "partner rank", "ReduceScatter phase", "AllGather phase", "log-scale rounds"],
        takeaways: [
          "连接阶段按 mask 计算 prevPeer/nextPeer，并为两个方向建立 Connector。",
          "PAT 是否更优取决于消息规模和节点布局，不是 Ring 的无条件替代。",
          "Host 的 Pattern 参数和设备端 PAT 算法必须匹配。",
        ],
        sources: [
          s("src/transport/generic.cc", "ncclTransportPatConnect", "PAT 伙伴连接"),
          s("src/device/all_gather.h", "NCCL_ALGO_PAT", "AllGather 的设备端 PAT 特化"),
          s("src/device/reduce_scatter.h", "NCCL_ALGO_PAT", "ReduceScatter 的设备端 PAT 特化"),
        ],
      },
      {
        id: "runtime-connect",
        title: "Runtime Connect",
        lead: "启用 Runtime Connect 后，初始化跳过部分普通 Connector，Planner 在第一次出现相关 P2P Task 时触发 preconnect。",
        flow: ["comm->runtimeConn", "skip eager ring/tree", "task detects missing conn", "preconnect job", "reuse connector"],
        takeaways: [
          "它降低大通信域初始化时的连接爆炸，但把部分成本移动到首次使用。",
          "实现依赖 cuMem 和可安全延迟映射的连接机制。",
          "CUDA Graph 捕获前仍需确保相关连接已准备完成。",
        ],
        sources: [
          s("src/init.cc", "comm->runtimeConn", "初始化阶段开关"),
          s("src/group.cc", "ncclP2PPreconnectFunc", "运行时预连接 Job"),
          s("src/enqueue.cc", "ncclPrepareTasks", "任务侧判断算法连接是否需要按需建立"),
        ],
      },
      {
        id: "buffer-registration",
        title: "用户 Buffer 注册与 Zero-copy",
        lead: "注册机制把用户 Buffer 提前导出为 IPC、注册到 NIC 或绑定 NVLS，使运行时 Work 可直接使用注册地址，减少中间 Buffer 拷贝。",
        flow: ["user buffer", "registration cache", "IPC/NET/NVLS handle", "Work reg flags", "direct data path"],
        takeaways: [
          "注册结果与 Buffer 地址、大小、Peer、Graph 生命周期和 Transport 能力绑定。",
          "注册失败通常回退到内部协议 Buffer，而不是让整个集合通信必然失败。",
          "清理回调必须延后到 GPU/Graph 不再使用 handle 时执行。",
        ],
        sources: [
          s("src/register/register.cc", "ncclRegister", "注册缓存的记录、复用与引用计数"),
          s("src/register/coll_reg.cc", "ncclRegisterCollBuffers", "集合 Buffer 注册"),
          s("src/register/sendrecv_reg.cc", "ncclRegisterP2pNetBuffer / ncclRegisterP2pIpcBuffer", "Send/Recv 用户 Buffer 注册"),
        ],
      },
      {
        id: "mnnvl",
        title: "MNNVL 与 Fabric Domain",
        lead: "Multi-Node NVLink 把传统主机边界之外的 GPU 纳入统一 NVLink Fabric，改变 P2P 可达性、clique 和内存句柄交换。",
        flow: ["Fabric info", "clique discovery", "MNNVL domain", "cuMem handle", "cross-host P2P"],
        takeaways: [
          "hostHash 不同不再必然意味着只能走 NET，需结合 FabricInfo 和 clique 判断。",
          "MNNVL 依赖 cuMem 可共享句柄与 Fabric 安全属性。",
          "拓扑路径、Transport canConnect 和内存管理都需要感知 MNNVL。",
        ],
        sources: [
          s("src/mnnvl.cc", "ncclMnnvlCheck", "Fabric clique 与能力初始化"),
          s("src/graph/paths.cc", "ncclTopoCheckMNNVL", "跨主机 P2P 判定"),
          s("src/transport/p2p.cc", "P2P_CUMEM / MNNVL", "跨域内存映射"),
        ],
      },
      {
        id: "symmetric-rma-gin",
        title: "Symmetric、RMA 与 GIN",
        lead: "新执行路径允许设备侧或插件侧直接发起更对称的通信与远程内存操作，减少传统 Host Proxy 在部分场景中的职责。",
        flow: ["symmetric memory", "device comm requirements", "GIN/RMA context", "put/signal", "device/proxy progress"],
        takeaways: [
          "GIN 提供设备可用的网络接口上下文，RMA 提供 put/signal/wait 等远程内存语义。",
          "它们有独立插件 ABI、注册窗口和进度线程，不等同于传统 ncclNet send/recv。",
          "Planner 和 ncclKernelPlan 增加对应 Work/RMA 描述以协调 Launch。",
        ],
        sources: [
          s("src/device/symmetric/kernel.cuh", "ncclSymkRun_AllReduce_AGxLL_R", "对称集合通信设备实现入口之一"),
          s("src/gin/gin_host.cc", "ncclGinConnectOnce / ncclGinProgress", "GIN 上下文与进度"),
          s("src/rma/rma.cc", "ncclLaunchRma", "RMA Plan 执行入口"),
        ],
      },
      {
        id: "observability",
        title: "Profiler、RAS 与调试",
        lead: "NCCL_DEBUG 提供初始化与数据路径日志，Profiler 插件关联 API/Kernel/Proxy 事件，RAS 子系统收集 Peer 与通信健康信息。",
        flow: ["debug subsystems", "profiler events", "kernel/proxy timestamps", "RAS peers", "diagnosis"],
        takeaways: [
          "INFO 日志适合确认算法、协议、Channel、Transport、NIC、GDR 和 PXN 选择。",
          "Profiler 事件贯穿 Host API、Plan、Kernel Channel 和 Proxy operation。",
          "RAS 面向运行中可靠性和集群诊断，不替代 CUDA 错误与网络插件错误检查。",
        ],
        sources: [
          s("src/debug.cc", "NCCL debug logging", "日志级别与子系统"),
          s("src/plugin/profiler.cc", "ncclProfilerPluginLoad", "性能事件插件加载与适配"),
          s("src/ras/ras.cc", "ncclRasCommInit / RAS thread", "健康状态与 Peer 诊断"),
        ],
      },
    ],
  },
];

export const globalPipeline: DiagramNode[] = [
  { label: "API & Group", detail: "用户语义进入 Host 任务", tone: "control" },
  { label: "Communicator", detail: "建立通信域与 Rank 事实", tone: "control" },
  { label: "Topology", detail: "发现硬件、路径和能力", tone: "topology" },
  { label: "Graph", detail: "搜索 Ring / Tree / NVLS", tone: "topology" },
  { label: "Transport", detail: "实例化 Connector", tone: "transport" },
  { label: "Planner", detail: "选择算法并生成 Work", tone: "control" },
  { label: "Kernel", detail: "GPU Primitives 推进 step", tone: "gpu" },
  { label: "Proxy / NIC", detail: "网络与异步进度", tone: "network" },
];

export const layerMatrix = [
  {
    layer: "控制面",
    owns: "初始化、Bootstrap、Group、Planner、算法选择",
    structures: "ncclComm / ncclTaskColl / ncclKernelPlan",
    files: "init.cc · group.cc · enqueue.cc",
  },
  {
    layer: "拓扑面",
    owns: "硬件发现、路径预计算、通信图搜索",
    structures: "ncclTopoSystem / ncclTopoGraph / topoRanks",
    files: "graph/topo.cc · paths.cc · search.cc · connect.cc",
  },
  {
    layer: "连接面",
    owns: "P2P/SHM/NET 选择、资源交换、Connector",
    structures: "ncclTransport / ncclConnector / ncclConnInfo",
    files: "transport.cc · transport/*.cc",
  },
  {
    layer: "执行面",
    owns: "Work Batch、算法模板、Primitive、协议 Buffer",
    structures: "ncclKernelComm / ncclDevWorkBatch / Primitives",
    files: "device/common.h · all_reduce.h · primitives.h",
  },
  {
    layer: "进度面",
    owns: "网络插件、ProxyOp、异步 request 与完成回写",
    structures: "ncclProxyState / ncclProxyArgs / connectMap",
    files: "proxy.cc · transport/net.cc",
  },
];

export const totalLessons = topics.reduce((sum, topic) => sum + topic.lessons.length, 0);
