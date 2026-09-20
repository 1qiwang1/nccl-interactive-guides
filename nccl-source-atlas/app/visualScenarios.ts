export type StoryPhase = {
  label: string;
  detail: string;
  code: string;
  token: string;
};

export type TopicStoryboard = {
  title: string;
  subtitle: string;
  phases: StoryPhase[];
};

export const scalePhases: StoryPhase[] = [
  {
    label: "Scale-in：GPU 内部取数",
    detail: "线程束从用户 Buffer 取数，先在寄存器、Shared Memory 与 SM 内完成局部搬运或规约。",
    code: "thread → warp → SM",
    token: "元素",
  },
  {
    label: "Scale-in：写回设备内存",
    detail: "Block 完成当前 Slice 后，把结果写入 HBM 或 Connector 可见的协议 Buffer。",
    code: "SM → HBM / conn.buffs",
    token: "Slice",
  },
  {
    label: "Scale-up：节点内 GPU 互联",
    detail: "同机 GPU 通过 NVLink、NVSwitch 或 PCIe P2P 传递 Chunk，不需要经过跨节点网络。",
    code: "GPU0 → NVSwitch → GPU1",
    token: "Chunk",
  },
  {
    label: "Scale-up：节点内聚合",
    detail: "Ring、Tree 或 NVLS 在节点内继续规约与分发，形成交给网络层的节点级数据分片。",
    code: "local ranks → node shard",
    token: "节点分片",
  },
  {
    label: "Scale-out：进入 NIC",
    detail: "GPU 发布 tail/size 后，NET Proxy 或设备网络能力把数据交给 NIC 与网络插件。",
    code: "GPU → Proxy / GIN → NIC",
    token: "网络 Slice",
  },
  {
    label: "Scale-out：远端消费",
    detail: "远端 NIC 完成 DMA 与可选 flush，Proxy 发布 tail，远端 GPU 才能继续 Primitive。",
    code: "NIC → flush → tail → GPU",
    token: "远端 Slice",
  },
];

export const topicStoryboards: Record<number, TopicStoryboard> = {
  1: {
    title: "通信域从 Rank 参数到设备可用状态",
    subtitle: "观察控制信息怎样逐步变成 Channel、Connector 与 comm->devComm。",
    phases: [
      { label: "分配通信域", detail: "每个 Rank 独立分配 ncclComm，并保存 rank/nranks/config。", code: "commAlloc", token: "comm" },
      { label: "定位 Bootstrap Root", detail: "UniqueId 让所有 Rank 进入同一个初始化控制域。", code: "bootstrapInit", token: "控制连接" },
      { label: "汇聚 PeerInfo", detail: "每个 Rank 广播 GPU、Host、进程与 Fabric 能力。", code: "bootstrapAllGather", token: "PeerInfo" },
      { label: "搜索图与 Channel", detail: "拓扑路径与 Graph 结果被写入 Ring、Tree、NVLS 等 Channel 结构。", code: "initTransportsRank", token: "topoRanks" },
      { label: "建立 Connector", detail: "Setup/Connect 把逻辑 Peer 边实例化为 P2P、SHM 或 NET 资源。", code: "ncclTransportP2pSetup", token: "ncclConnInfo" },
      { label: "提交设备镜像", detail: "devCommSetup 把 Kernel 需要的通信域和 Channel 视图复制到设备。", code: "devCommSetup", token: "comm->devComm" },
    ],
  },
  2: {
    title: "从硬件事实到 Ring / Tree 通信图",
    subtitle: "区分物理发现、路径计算、策略改写和图搜索四个阶段。",
    phases: [
      { label: "发现节点与链路", detail: "GPU、CPU、NIC、NVS 与 PCI/NVLink/NET Link 进入 ncclTopoSystem。", code: "ncclTopoGetSystem", token: "TopoNode" },
      { label: "计算最优路径", detail: "以 GPU/NIC 为源进行带宽优先的路径扩展，记录 bw、type 与 hop list。", code: "ncclTopoSetPaths", token: "Path" },
      { label: "应用可达性策略", detail: "P2P、SHM、GDR、PXN 与 MNNVL 能力会保留、抬高或改写路径类型。", code: "ncclTopoComputePaths", token: "PATH_*" },
      { label: "裁剪不可达域", detail: "只保留本 Rank 所在的连通通信域，然后重新计算路径。", code: "ncclTopoTrimSystem", token: "local system" },
      { label: "搜索候选图", detail: "回溯搜索在带宽、跨节点边与 Channel 复制约束下尝试 Ring/Tree 顺序。", code: "ncclTopoSearchRec", token: "candidate" },
      { label: "跨节点拼接", detail: "Preset 写局部端点，AllGather 后 Postset 把节点级片段拼成全局图。", code: "ncclTopoPostset", token: "global graph" },
    ],
  },
  3: {
    title: "逻辑 Peer 边怎样变成可用 Connector",
    subtitle: "跟踪 setup、connectInfo、connect、内存映射与设备发布。",
    phases: [
      { label: "收集连接需求", detail: "Ring/Tree/PAT 把 Channel 上需要的 send/recv Peer 写入位图。", code: "connectSend / connectRecv", token: "需求位" },
      { label: "选择 Transport", detail: "按 P2P、SHM、NET 顺序调用 canConnect，选择第一条可行路径。", code: "selectTransport", token: "transport id" },
      { label: "本端 Setup", detail: "发送端与接收端分别分配私有资源，并产生可交换的 ncclConnect。", code: "send.setup / recv.setup", token: "connectInfo" },
      { label: "Bootstrap 交换", detail: "Peer 交换 setup 结果，控制消息不承载用户数据。", code: "bootstrapSend / bootstrapRecv", token: "handle" },
      { label: "对端 Connect", detail: "connect 回调导入映射、完成插件通信对象并填 ncclConnInfo。", code: "send.connect / recv.connect", token: "mapped resource" },
      { label: "发布设备连接", detail: "Host Connector 的 conn 复制到 devPeers，Kernel 随后按 peer/connIndex 读取。", code: "devPeersHostPtr", token: "device conn" },
    ],
  },
  4: {
    title: "从 API 调用到一次 Kernel Launch",
    subtitle: "观察 Group 聚合如何变成 Task、Plan、Work Batch 与 ProxyOp。",
    phases: [
      { label: "API 任务化", detail: "ncclInfo 中的用户 Buffer 与操作语义复制为 ncclTaskColl/P2p。", code: "taskAppend", token: "Task" },
      { label: "Group 聚合", detail: "多次 API 调用先进入 communicator 的 Planner 队列，GroupEnd 才统一处理。", code: "ncclGroupEnd", token: "Task queue" },
      { label: "准备与预连接", detail: "选择实际算法，并为 runtimeConn 尚未准备的 Connector 建链。", code: "ncclPrepareTasks", token: "algoNeedConnect" },
      { label: "调度到 Channel", detail: "任务被分到 Channel 范围，并编码为 ncclDevWorkColl/P2p。", code: "scheduleCollTasksToPlan / scheduleP2pTasksToPlan", token: "Device Work" },
      { label: "形成 Plan", detail: "Work Batch、ProxyOp、channelMask、kernelFn 和线程数被固化。", code: "finishPlan", token: "Plan" },
      { label: "上传并启动", detail: "Work 进入 Args/FIFO/Persistent 存储，Proxy 先发布，再启动 GPU Kernel。", code: "uploadWork → ncclLaunchKernel", token: "Launch" },
    ],
  },
  5: {
    title: "算法与协议如何从候选集合中胜出",
    subtitle: "先做资格过滤，再填时间模型，最后比较可用组合。",
    phases: [
      { label: "建立候选矩阵", detail: "行是 Ring/Tree/PAT/CollNet/NVLS，列是 LL/LL128/SIMPLE。", code: "collCostTable", token: "candidate" },
      { label: "过滤算法资格", detail: "Collective 类型、Graph、插件、Rank 数和注册能力删除不可实现组合。", code: "updateCollCostTable", token: "IGNORE" },
      { label: "过滤协议资格", detail: "协议支持、架构、Buffer 与算法专属条件继续收窄矩阵。", code: "NCCL_ALGO_PROTO_IGNORE", token: "protocol" },
      { label: "计算预计时间", detail: "带宽、延迟、步数、流水数和消息大小组合成每个候选的预计时间。", code: "ncclTopoGetAlgoTime", token: "time" },
      { label: "选择并调参", detail: "最小非负时间成为赢家，再确定 nChannels、nWarps、chunkSize。", code: "topoGetAlgoInfo", token: "winner" },
    ],
  },
  6: {
    title: "消息怎样进入 Channel、Chunk、Slice 与 Step",
    subtitle: "每一层都回答不同问题：数据归属、流水粒度或 Buffer 代际。",
    phases: [
      { label: "完整用户消息", detail: "count×datatype 得到总数据量，此时还没有 Channel 划分。", code: "nBytes", token: "message" },
      { label: "分配 Channel 区间", detail: "Plan 给 Work 写 channelLo/channelHi 与每类 Channel count。", code: "channelLo..channelHi", token: "channel range" },
      { label: "算法 Loop 与 Chunk", detail: "nchunksPerLoop、nChannels 和 chunkSize 决定每轮覆盖范围。", code: "loopSize", token: "Chunk" },
      { label: "Primitive 切 Slice", detail: "SlicePerChunk 和 StepPerSlice 规定 wait/copy/post 的流水次数。", code: "genericOp", token: "Slice" },
      { label: "推进逻辑 Step", detail: "每个 Slice 消耗 StepPerSlice 个单调逻辑序号。", code: "step += StepPerSlice", token: "Step" },
      { label: "复用物理槽", detail: "物理地址按 step%NCCL_STEPS 循环，head/tail 防止覆盖未消费代际。", code: "slot = step % 8", token: "slot" },
    ],
  },
  7: {
    title: "GPU Kernel 怎样解码并执行一个 Work",
    subtitle: "从 block 到 Channel，再从 Batch 到算法模板和 Primitive。",
    phases: [
      { label: "Block 映射 Channel", detail: "blockIdx.x 是活动 Channel 序号，通过 channelMask 反查真实 channelId。", code: "countOneBits / popcll", token: "block" },
      { label: "加载设备上下文", detail: "前两个 warp 把 ncclKernelComm 与 ncclDevChannel 放入 shared memory。", code: "copyToShmem16", token: "comm/channel" },
      { label: "解码 Work Batch", detail: "offsetBase/offsetBitset 定位 Work，workType/funcId 决定解释方式。", code: "loadWorkBatchToShmem", token: "Work" },
      { label: "选择设备函数", detail: "专化函数直接运行，否则通过 ncclDevFuncTable 分派。", code: "RunWorkBatch", token: "funcId" },
      { label: "算法定位数据", detail: "Ring/Tree/PAT/NVLS 计算当前 offset、Peer 和 nelem。", code: "RunWorkColl", token: "Chunk" },
      { label: "Primitive 推进", detail: "waitPeer、reduceCopy、barrier、postPeer 完成一个 Slice。", code: "genericOp", token: "Slice" },
    ],
  },
  8: {
    title: "GPU、Proxy 与 NIC 的双向流水",
    subtitle: "发送和接收拥有不同计数器，head/tail 是最终的槽位承诺。",
    phases: [
      { label: "保存 ProxyOp", detail: "Planner 把连接、protocol、nsteps、chunk/slice 参数保存进 Plan。", code: "ncclProxySaveOp", token: "ProxyOp" },
      { label: "追加 Active Args", detail: "Progress 线程把共享 pool 中的 Op 转成 Args/Sub 并挂入 active。", code: "ProxyAppend", token: "Sub" },
      { label: "发送侧等 GPU", detail: "posted 释放生产窗口，tail/flag 表示 GPU Slice 已准备。", code: "posted → transmitted", token: "send Slice" },
      { label: "网络 request", detail: "isend/irecv 返回 request 后，test 在后续轮询中确认完成。", code: "isend / irecv / test", token: "request" },
      { label: "接收侧 flush", detail: "received 表示网络到达，必要时 iflush 后才允许发布给 GPU。", code: "received → transmitted", token: "recv Slice" },
      { label: "完成闭环", detail: "发送更新 head，接收更新 tail；GPU 消费后接收 done 才继续。", code: "head / tail / done", token: "credit" },
    ],
  },
  9: {
    title: "高级能力分别改变哪一层",
    subtitle: "高级路径不是一个总开关，它们分别改变图、内存、连接或进度模型。",
    phases: [
      { label: "CollNet", detail: "网络插件集合 offload 与节点内 Head 连接组合成 Direct/Chain。", code: "ncclCollNetSetup", token: "head shard" },
      { label: "NVLS", detail: "Unicast 与 Multicast 映射让 multimem 指令完成节点内硬件集合。", code: "ncclNvlsSetup", token: "MC line" },
      { label: "PAT", detail: "每轮 partner 随 mask 改变，AllGather 扩张区间、ReduceScatter 收缩区间。", code: "PatAGAlgorithm / PatRSAlgorithm", token: "range" },
      { label: "Runtime Connect", detail: "初始化保留未连接状态，首次实际选择算法或 Peer 时补建 Connector。", code: "initAlgoChannels", token: "lazy edge" },
      { label: "Buffer 注册", detail: "NET/IPC/NVLS/CollNet 句柄可同时附着在同一 ncclReg 上。", code: "regBufType", token: "handle" },
      { label: "MNNVL", detail: "Fabric UUID、clique 与 FABRIC cuMem handle 扩展跨 Host P2P 可达性。", code: "ncclMnnvlCheck", token: "fabric mapping" },
      { label: "RMA / GIN", detail: "对称地址、设备网络上下文与专属 Plan 改变普通 Proxy/Kernels 的边界。", code: "ncclGinConnectOnce / ncclLaunchRma", token: "RMA op" },
      { label: "Profiler / RAS", detail: "事件与健康网络观察执行状态，但不参与正常数据搬运。", code: "Profiler events / RAS", token: "telemetry" },
    ],
  },
};

const lessonGroups: Record<string, string[]> = {
  initialization: [
    "init-boundaries",
    "bootstrap-root",
    "peerinfo",
    "comm-allocation",
    "init-transports-rank",
    "async-init",
    "finalize-destroy",
    "init-reading-route",
  ],
  topology: [
    "topo-overview",
    "topo-system",
    "path-compute",
    "path-policy",
    "topo-trim",
    "graph-search",
    "preset-postset",
  ],
  transport: [
    "transport-overview",
    "transport-structures",
    "ring-tree-connect",
    "transport-selection",
    "p2p-transport",
    "shm-transport",
    "net-transport",
    "special-connect",
    "transport-reading",
  ],
  planner: [
    "api-to-task",
    "group-semantics",
    "group-jobs",
    "planner-structures",
    "schedule-work",
    "proxy-plan",
    "launch-phases",
    "cuda-graph",
  ],
  tuning: [
    "selection-surface",
    "tuning-model",
    "algo-eligibility",
    "protocol-eligibility",
    "time-model",
    "launch-parameters",
    "overrides",
  ],
  slicing: [
    "size-vocabulary",
    "buffer-sizes",
    "channel-chunk",
    "slice-relation",
    "step-fifo",
    "simple-buffer",
    "ll-buffers",
    "worked-example",
  ],
  kernel: [
    "kernel-generation",
    "kernel-main",
    "work-batch-device",
    "algorithm-kernels",
    "primitives-interface",
    "generic-op",
    "protocol-specialization",
    "direct-and-errors",
  ],
  proxy: [
    "why-proxy",
    "service-progress",
    "proxy-connection",
    "proxy-op",
    "net-send-progress",
    "net-recv-progress",
    "shared-network",
    "proxy-failure",
  ],
  advanced: [
    "collnet",
    "nvls",
    "pat",
    "runtime-connect",
    "buffer-registration",
    "mnnvl",
    "symmetric-rma-gin",
    "observability",
  ],
};

export const lessonVisualGroups = Object.fromEntries(
  Object.entries(lessonGroups).flatMap(([group, lessonIds]) =>
    lessonIds.map((lessonId) => [lessonId, group]),
  ),
) as Record<string, string>;
