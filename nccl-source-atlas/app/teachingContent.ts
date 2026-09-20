import type { Lesson, Topic } from "./content";
import type { LessonDeepDive } from "./deepContent";

export type GlossaryEntry = {
  term: string;
  definition: string;
  matches: string[];
  topics: number[];
};

export type TopicScenario = {
  title: string;
  context: string;
  facts: string[];
  goal: string;
  boundary: string;
};

export type LessonGuide = {
  previous?: Lesson;
  next?: Lesson;
  contract: Array<{ label: string; value: string; note: string }>;
  glossary: GlossaryEntry[];
  scenario: TopicScenario;
  scopeBoundary: string;
  checks: Array<{ question: string; answer: string }>;
};

export type WalkthroughTracePhase = {
  label: string;
  detail: string;
  code: string;
  token: string;
};

export type WalkthroughGuide = {
  previousLabel: string;
  nextLabel: string;
  source: Lesson["sources"][number];
  contract: Array<{ label: string; value: string }>;
  readingPath: Array<{ label: string; title: string; explanation: string; evidence: string }>;
  terms: GlossaryEntry[];
  trace: WalkthroughTracePhase[];
  boundary: string;
  conclusion: string;
};

export const topicScenarios: Record<number, TopicScenario> = {
  1: {
    title: "4 个 Rank 创建一个新的通信域",
    context: "Node A 与 Node B 各有 2 张 GPU，Rank 0–3 使用同一个 ncclUniqueId 调用 ncclCommInitRank。",
    facts: ["每个进程各自执行一次进程级初始化", "4 个 Rank 各自拥有一个 ncclComm", "Bootstrap 只交换初始化元数据"],
    goal: "最终让四个 Rank 都得到一致的成员视图、Channel、Connector 与设备侧 comm 镜像。",
    boundary: "案例只跟踪一个 communicator；后续多次 AllReduce 会复用它，不会重做整套初始化。",
  },
  2: {
    title: "为 2 节点 × 4 GPU 搜索通信图",
    context: "每个节点内 GPU 通过 NVSwitch 相连，两节点通过各自 NIC 连接；NCCL 要为多个 Channel 选择 GPU 顺序和跨节点出口。",
    facts: ["硬件图先描述 GPU、CPU、NIC 与 Link", "路径表记录类型、瓶颈带宽和 Hop", "Graph Search 只选择逻辑边，不创建网络连接"],
    goal: "得到可被 Preset/Postset 转换为 Ring、Tree、NVLS 等 Channel 邻接关系的通信图。",
    boundary: "搜索得到的是逻辑图；P2P、SHM 或 NET 资源要到 Transport 阶段才会建立。",
  },
  3: {
    title: "把 Rank 1 → Rank 2 的逻辑边建成数据通路",
    context: "Rank 1 与 Rank 2 位于不同节点，Channel 已经确定它们互为发送/接收邻居，但此时 GPU 还不能访问对端 Buffer。",
    facts: ["连接键包含 Channel、Peer、Direction 与 connIndex", "setup 先创建本地资源并导出描述", "connect 拿到对端描述后完成映射或网络握手"],
    goal: "选择 NET Transport，建立 Host 私有资源，并向 GPU 发布统一格式的 ncclConnInfo。",
    boundary: "Bootstrap 交换的是 connectInfo；真正的用户数据由协议 Buffer、Proxy 与 NIC 搬运。",
  },
  4: {
    title: "一次 Group 中提交两个集合通信",
    context: "用户在 ncclGroupStart/End 之间，对同一组 communicator 提交两个 AllReduce；调用先进入 Host 规划队列。",
    facts: ["API 参数先复制为 Task", "Planner 在 GroupEnd 统一安排 Channel 与 Work", "ProxyOp 与 GPU Work 必须描述同一次操作"],
    goal: "形成可上传的 Plan、Work Batch、ProxyOp 和一次或多次有序 Kernel Launch。",
    boundary: "Group 聚合的是提交与规划，不会把两个独立集合操作错误地合成同一个语义操作。",
  },
  5: {
    title: "为 64 MiB AllReduce 选择算法与协议",
    context: "8 张 GPU 分布在 2 个节点，候选包括 Ring、Tree、CollNet、NVLS 与 LL、LL128、SIMPLE 的合法组合。",
    facts: ["先删除能力上不可用的组合", "再用带宽和延迟模型估算时间", "获胜组合还要继续确定 Channel、Warp 与 Chunk 参数"],
    goal: "从候选成本矩阵中选择预计时间最短且满足约束的算法、协议和 Launch 参数。",
    boundary: "选择结果是当前操作的计划，不会永久改变 communicator 对其他消息大小的选择。",
  },
  6: {
    title: "把 32 MiB 消息放进 4 个 Channel",
    context: "以 SIMPLE 协议、每连接 4 MiB Buffer、NCCL_STEPS=8 为观察基线，跟踪一个 Channel 内的数据分层。",
    facts: ["Channel 决定并行 Lane", "Chunk 是算法循环分给单 Channel 的工作块", "Slice 是流水动作粒度，Step 是循环槽的逻辑代际"],
    goal: "算清 Channel offset、Chunk 上限、Slice 数量、逻辑 Step 与物理 Buffer 槽之间的关系。",
    boundary: "示例数值用于建立计算方法；真实 Chunk/Slice 仍会受算法模板、协议和尾部数据自适应影响。",
  },
  7: {
    title: "一个 GPU Block 执行 Channel 2 的 Work Batch",
    context: "Host 已上传 Work FIFO 并启动统一 Kernel；当前 block 需要找到真实 Channel、解码 Work，再进入算法模板。",
    facts: ["blockIdx 映射活动 Channel", "Work Batch 决定 funcId 和数据参数", "Primitive 负责 wait、搬运/规约和发布信用"],
    goal: "完成一个或多个 Slice，并正确推进 Connector 的 Step、head/tail 与错误状态。",
    boundary: "Kernel 不重新搜索拓扑或选择 Transport；这些结果已经编码在 comm、Channel 与 Work 中。",
  },
  8: {
    title: "让一个跨节点 Slice 从 GPU 0 到达 GPU 4",
    context: "发送 GPU 已写入 NET 协议 Buffer，接收 GPU 等待数据；Host Proxy 线程和网络插件负责异步推进。",
    facts: ["GPU 与 Proxy 通过 head/tail/size 交接", "网络请求可能跨多次轮询才完成", "接收侧可能要 flush 后才能向 GPU 发布"],
    goal: "沿 posted、received、transmitted、done 等计数器完成发送和接收两条流水闭环。",
    boundary: "Proxy 不执行 GPU 规约；它推进 GPU 无法独立完成的网络、共享资源和完成通知。",
  },
  9: {
    title: "在基线通信路径上启用一种高级能力",
    context: "仍以 2 节点 × 4 GPU 为基线，观察 CollNet、NVLS、PAT、Runtime Connect、注册或 MNNVL 分别替换哪一段。",
    facts: ["有的能力改变通信图", "有的能力改变内存映射或连接建立", "有的能力改变 Kernel/Proxy 边界或只提供可观测性"],
    goal: "把每种高级机制放回控制、拓扑、连接、执行或进度层，而不是把它们当成同一类优化开关。",
    boundary: "高级能力都有平台、插件、拓扑或注册前提；不可用时 NCCL 会回到相应的基线路径。",
  },
};

const glossary: GlossaryEntry[] = [
  { term: "Communicator / ncclComm", definition: "一组 Rank 的长期通信上下文，持有成员映射、Channel、连接、Planner、Proxy 与设备镜像。", matches: ["communicator", "ncclcomm", "通信域"], topics: [1, 4] },
  { term: "Rank / LocalRank", definition: "Rank 是通信域内全局编号；LocalRank 是该 Rank 在当前节点内的编号。", matches: ["rank", "localrank"], topics: [1, 2, 3, 4] },
  { term: "ncclUniqueId", definition: "由应用带外分发的 Bootstrap 会合标识，用来让各 Rank 找到同一个初始化控制域。", matches: ["uniqueid", "nccluniqueid"], topics: [1] },
  { term: "Bootstrap", definition: "正式数据连接建立前的小消息控制网络，负责成员会合、AllGather 和连接描述交换。", matches: ["bootstrap"], topics: [1, 2, 3] },
  { term: "PeerInfo", definition: "每个 Rank 汇报的 GPU、主机、进程、共享内存与 Fabric 能力事实。", matches: ["peerinfo", "fillinfo"], topics: [1, 2, 3] },
  { term: "Channel", definition: "NCCL 的并行通信 Lane，保存 Ring/Tree 等邻接关系以及每个 Peer 的 Connector。", matches: ["channel", "通道"], topics: [1, 2, 3, 4, 6, 7] },
  { term: "Device Comm", definition: "Host communicator 中供 GPU Kernel 读取的精简设备侧镜像。", matches: ["devcomm", "device comm", "设备镜像"], topics: [1, 7] },
  { term: "asyncResult", definition: "通信域异步任务对用户暴露的进行中、成功或失败状态。", matches: ["asyncresult", "异步"], topics: [1] },
  { term: "ncclTopoSystem", definition: "由 GPU、CPU、PCI、NIC、NVSwitch 节点和 Link 组成的硬件事实图。", matches: ["toposystem", "nccltoposystem", "硬件图"], topics: [2] },
  { term: "Path", definition: "两个拓扑节点之间的 Link 序列，同时记录路径类型、瓶颈带宽与 Hop。", matches: ["path", "路径"], topics: [2, 3] },
  { term: "PATH_*", definition: "LOC、NVL、PIX、PXB、PHB、SYS 等路径类别，用来表达距离和可用通信机制。", matches: ["path_", "path type", "路径类型"], topics: [2] },
  { term: "ncclTopoGraph", definition: "面向某种算法 Pattern 的搜索结果，描述各 Channel 的 GPU/NIC 排列和带宽目标。", matches: ["topograph", "nccltopograph", "graph search", "通信图"], topics: [2] },
  { term: "Preset / Postset", definition: "Preset 生成本 Rank 的局部端点；Postset 在全员交换后把局部片段拼成完整 Channel。", matches: ["preset", "postset", "toporanks"], topics: [2] },
  { term: "GDR / PXN", definition: "GDR 允许 NIC 直接访问 GPU 内存；PXN 允许借助中间 GPU/NIC 组合形成更优网络路径。", matches: ["gdr", "pxn"], topics: [2, 3, 8] },
  { term: "Transport", definition: "把 Channel 中的逻辑 Peer 边实例化为 P2P、SHM、NET 等真实数据通路的抽象层。", matches: ["transport", "传输"], topics: [3] },
  { term: "Connector", definition: "某个 Channel、Peer、方向和 connIndex 对应的发送或接收连接槽。", matches: ["connector", "连接槽"], topics: [1, 3, 7, 8] },
  { term: "ncclConnect", definition: "setup 阶段产生、经 Bootstrap 送到对端的可交换连接描述。", matches: ["ncclconnect", "connectinfo"], topics: [3] },
  { term: "ncclConnInfo", definition: "GPU Primitive 统一读取的连接视图，包含协议 Buffer、head/tail、FIFO、direct 与标志。", matches: ["ncclconninfo", "conninfo"], topics: [1, 3, 7, 8] },
  { term: "setup / connect", definition: "setup 创建本地资源并导出描述；connect 导入对端描述并完成映射或握手。", matches: ["setup", "connect 回调"], topics: [3] },
  { term: "P2P / SHM / NET", definition: "分别表示 GPU 直接访问、Host 共享内存中转和跨节点网络三类 Transport。", matches: ["p2p", "shm", "net transport"], topics: [3] },
  { term: "ncclInfo", definition: "公开 API 参数的 Host 描述，包含用户 send/recv Buffer、count、datatype、op、root、comm 与 stream。", matches: ["ncclinfo"], topics: [4] },
  { term: "Task", definition: "从 API 参数复制出的待规划操作；它尚未决定最终算法、Channel 或 Kernel Work 布局。", matches: ["task", "任务"], topics: [4] },
  { term: "Group", definition: "把多个 NCCL API 提交聚合到 GroupEnd，再统一完成连接、规划和 Launch。", matches: ["group", "ncclgroup"], topics: [4] },
  { term: "Planner / Plan", definition: "Planner 持有待处理 Task；Plan 是一次可启动执行的 Work、ProxyOp、ChannelMask 与 Kernel 参数集合。", matches: ["planner", "plan"], topics: [4] },
  { term: "Work Batch", definition: "GPU Kernel 一次解码的一批设备 Work，描述函数、Channel 范围、参数和后续 Batch 位置。", matches: ["work batch", "workbatch", "nccldevwork"], topics: [4, 7] },
  { term: "ProxyOp", definition: "与 GPU Work 配对的 Host 进度操作，记录连接、协议、Step 数和网络推进参数。", matches: ["proxyop", "proxy op"], topics: [4, 8] },
  { term: "CUDA Graph", definition: "CUDA 对 Launch 序列的捕获与重放机制，要求 NCCL 的 Plan、Work 和资源满足更长生命周期。", matches: ["cuda graph", "capture", "捕获"], topics: [4] },
  { term: "Algorithm", definition: "Ring、Tree、PAT、CollNet、NVLS 等数据组织与 Peer 交互方式。", matches: ["algorithm", "算法"], topics: [5, 7, 9] },
  { term: "Protocol", definition: "LL、LL128、SIMPLE 等 Buffer 布局、同步和传输粒度实现。", matches: ["protocol", "协议"], topics: [5, 6, 7] },
  { term: "Cost Table", definition: "算法×协议候选矩阵；无效组合被过滤，有效组合保存预计执行时间。", matches: ["cost", "成本", "time table"], topics: [5] },
  { term: "Ring / Tree", definition: "Ring 让数据沿环分块流动；Tree 通过上行规约和下行广播缩短延迟路径。", matches: ["ring", "tree"], topics: [2, 3, 5, 7] },
  { term: "LL / LL128 / SIMPLE", definition: "三种协议族：LL 偏低延迟，LL128 平衡有效载荷与同步，SIMPLE 偏大消息带宽。", matches: ["ll128", "simple", " ll"], topics: [5, 6, 7] },
  { term: "Chunk", definition: "算法循环中分给一个 Channel 的连续数据工作块；它是算法分工粒度，不等同于 Buffer 槽。", matches: ["chunk"], topics: [5, 6, 7, 8] },
  { term: "Slice", definition: "Primitive 在一次 wait/copy-or-reduce/post 流水中处理的数据片段。", matches: ["slice"], topics: [6, 7, 8] },
  { term: "Step", definition: "Connector 循环 Buffer 的单调逻辑代际；物理槽通常由 step % NCCL_STEPS 得到。", matches: ["step", "nccl_steps"], topics: [6, 7, 8] },
  { term: "stepSize", definition: "单个物理 Step 槽可容纳的数据上限，通常由协议 Buffer 大小除以 NCCL_STEPS 得到。", matches: ["stepsize", "step size"], topics: [6] },
  { term: "chunkSteps / sliceSteps", definition: "分别表示一个 Chunk 与一个 Slice 跨越多少逻辑 Step；两者共同决定每 Chunk 的 Slice 数。", matches: ["chunksteps", "slicesteps"], topics: [6] },
  { term: "head / tail", definition: "消费者信用和生产者发布位置，用来防止循环 Buffer 覆盖尚未消费的代际。", matches: ["head", "tail", "背压"], topics: [3, 6, 7, 8] },
  { term: "devFuncId", definition: "设备 Work 对应的集合函数、算法、协议和数据类型特化编号。", matches: ["devfuncid", "funcid"], topics: [7] },
  { term: "Primitives", definition: "统一封装 Peer 等待、数据搬运/规约、线程同步和 Step 发布的 GPU 侧操作层。", matches: ["primitive", "primitives"], topics: [7] },
  { term: "genericOp", definition: "Primitives 的核心流水模板，组合 waitPeer、reduceCopy、barrier 与 postPeer。", matches: ["genericop"], topics: [7] },
  { term: "Direct", definition: "满足条件时绕过中间协议 Buffer，直接在用户 Buffer 或注册内存之间读写。", matches: ["direct"], topics: [7, 9] },
  { term: "Proxy Service / Progress", definition: "Service 线程处理控制请求和连接；Progress 线程轮询并推进活跃网络操作。", matches: ["service", "progress", "proxy thread"], topics: [8] },
  { term: "Proxy Args / Sub", definition: "Args 表示一批可推进操作，Sub 表示其中一条具体连接和 Peer 的进度状态。", matches: ["proxyargs", "sub", "args"], topics: [8] },
  { term: "Network request", definition: "网络插件异步 isend/irecv/iflush 返回的请求句柄，后续通过 test 判断完成。", matches: ["request", "isend", "irecv", "iflush"], topics: [8] },
  { term: "posted / received / transmitted / done", definition: "Proxy 流水的四组单调计数器，分别表示已开放、网络到达、已发布和最终消费。", matches: ["posted", "received", "transmitted", "done"], topics: [8] },
  { term: "CollNet", definition: "使用网络插件集合能力，并与节点内 Head/Direct/Chain 路径组合的算法族。", matches: ["collnet"], topics: [5, 9] },
  { term: "NVLS", definition: "利用 NVLink SHARP 与 Multicast/Unicast 映射实现节点内硬件加速集合通信。", matches: ["nvls", "multicast", "multimem"], topics: [5, 9] },
  { term: "PAT", definition: "基于并行聚合树的 Partner 交换算法，常用于非幂次规模或特定集合模式。", matches: ["pat", "partner"], topics: [5, 9] },
  { term: "Runtime Connect", definition: "把部分 Connector 建立推迟到某算法或 Peer 第一次真正被使用时。", matches: ["runtime connect", "runtimeconn"], topics: [3, 9] },
  { term: "Buffer Registration", definition: "把用户 Buffer 注册给 NET、IPC、NVLS 或 CollNet，以支持 Direct、零拷贝或持久句柄。", matches: ["registration", "register", "ncclreg"], topics: [9] },
  { term: "MNNVL", definition: "借助 Fabric UUID、Clique 与 FABRIC cuMem handle 扩展多节点 NVLink 可达性的能力。", matches: ["mnnvl", "fabric"], topics: [9] },
  { term: "GIN / RMA", definition: "设备侧网络上下文和远程内存访问路径，改变普通 Kernel 与 Host Proxy 的边界。", matches: ["gin", "rma", "symmetric"], topics: [9] },
  { term: "RAS / Profiler", definition: "可靠性与性能事件观测能力，用于诊断状态，不参与正常数据搬运。", matches: ["ras", "profiler", "observability"], topics: [9] },
];

export function buildLessonGuide(
  topic: Topic,
  lesson: Lesson,
  lessonIndex: number,
  deep: LessonDeepDive,
): LessonGuide {
  const previous = topic.lessons[lessonIndex - 1];
  const next = topic.lessons[lessonIndex + 1];
  const firstState = deep.stateRows[0];
  const lastState = deep.stateRows[deep.stateRows.length - 1];
  const corpus = [
    lesson.title,
    lesson.lead,
    ...lesson.flow,
    ...lesson.takeaways,
    ...deep.framing,
    ...deep.mechanism.flatMap((step) => [step.label, step.detail]),
    ...deep.walkthrough.flatMap((section) => [section.title, ...section.paragraphs]),
    ...deep.stateRows.flatMap((row) => [row.phase, row.reads, row.action, row.writes]),
  ].join(" ").toLocaleLowerCase();
  const topicTerms = glossary.filter((entry) => entry.topics.includes(topic.number));
  const matchedTerms = topicTerms.filter((entry) =>
    entry.matches.some((match) => corpus.includes(match.toLocaleLowerCase())),
  );
  const glossaryTerms = [...matchedTerms];
  for (const entry of topicTerms) {
    if (glossaryTerms.length >= 8) break;
    if (!glossaryTerms.includes(entry)) glossaryTerms.push(entry);
  }

  return {
    previous,
    next,
    contract: [
      {
        label: "进入本讲前已有",
        value: `进入「${firstState.phase}」时已经能够读取：${firstState.reads}`,
        note: previous ? `这些前提建立在上一讲「${previous.title}」及更早阶段之上。` : "这是本专题的起点，先把输入对象认清。",
      },
      {
        label: "本讲核心动作",
        value: `沿状态顺序执行：${deep.stateRows.map((row) => row.action).join(" → ")}`,
        note: "先按状态变化理解动作，再进入具体函数和分支。",
      },
      {
        label: "完成后得到",
        value: `「${lastState.phase}」完成后写入或得到：${lastState.writes}`,
        note: "看到这些字段或对象就绪，才算完成本讲所描述的阶段。",
      },
      {
        label: "随后交给",
        value: next ? `下一讲：${next.title}` : "本专题的整体结果与下一个专题",
        note: next ? "下一讲会在这些结果之上继续展开。" : topic.outcome,
      },
    ],
    glossary: glossaryTerms.slice(0, 8),
    scenario: topicScenarios[topic.number],
    scopeBoundary: lesson.caution ?? deep.invariants[deep.invariants.length - 1],
    checks: [
      {
        question: "本讲从什么状态起步？",
        answer: `先确认已经存在：${firstState.reads}。随后从「${firstState.phase}」开始沿状态表向下推进。`,
      },
      {
        question: "本讲的完成标志是什么？",
        answer: `最后阶段「${lastState.phase}」完成后，应得到或写入：${lastState.writes}。`,
      },
      {
        question: "回到源码时先追哪条证据链？",
        answer: lesson.sources.map((source) => `${source.file}::${source.symbol}`).join(" → "),
      },
    ],
  };
}

export function buildWalkthroughGuide(
  topic: Topic,
  lesson: Lesson,
  lessonIndex: number,
  deep: LessonDeepDive,
  sectionIndex: number,
  facts: string[],
): WalkthroughGuide {
  const section = deep.walkthrough[sectionIndex];
  const sectionCount = deep.walkthrough.length;
  const rowStart = Math.floor((sectionIndex * deep.stateRows.length) / sectionCount);
  const rowEnd = Math.max(rowStart + 1, Math.floor(((sectionIndex + 1) * deep.stateRows.length) / sectionCount));
  const states = deep.stateRows.slice(rowStart, rowEnd);
  const firstState = states[0];
  const lastState = states[states.length - 1];
  const actionChain = states.map((row) => row.action).join(" → ");
  const stateChain = states.map((row) => `${row.phase}：${row.action}`).join("；");
  const previousSection = deep.walkthrough[sectionIndex - 1];
  const nextSection = deep.walkthrough[sectionIndex + 1];
  const previousLabel = previousSection?.title ?? deep.stateRows[0].reads;
  const nextLabel = nextSection?.title ?? deep.stateRows[deep.stateRows.length - 1].writes;
  const source = lesson.sources[Math.min(sectionIndex, lesson.sources.length - 1)];
  const normalizedFacts = facts.map((fact) => fact.replace(/[。；;.!！?？]+$/u, ""));
  const primaryFact = normalizedFacts[0] ?? "回到入口函数核对关键分支与状态写回";
  const ownershipFact = normalizedFacts[1] ?? primaryFact;
  const handoffFact = normalizedFacts[2] ?? ownershipFact;
  const lessonGuide = buildLessonGuide(topic, lesson, lessonIndex, deep);
  const sectionCorpus = [
    section.title,
    ...section.paragraphs,
    ...facts,
    ...states.flatMap((state) => [state.phase, state.reads, state.action, state.writes]),
    source.file,
    source.symbol,
    source.note,
  ].join(" ").toLocaleLowerCase();
  const matchedTerms = lessonGuide.glossary.filter((entry) =>
    entry.matches.some((match) => sectionCorpus.includes(match.toLocaleLowerCase())),
  );
  const terms = [...matchedTerms];
  for (const entry of lessonGuide.glossary) {
    if (terms.length >= 4) break;
    if (!terms.includes(entry)) terms.push(entry);
  }

  return {
    previousLabel,
    nextLabel,
    source,
    contract: [
      {
        label: "为什么进入这一层",
        value: section.paragraphs[0],
      },
      {
        label: "执行前已经具备",
        value: `入口代码必须已经能读取「${firstState.reads}」。这不是背景名词，而是本段分支判断和状态更新的直接输入。`,
      },
      {
        label: "源码在这里做什么",
        value: `沿源码执行 ${actionChain}。对应的关键事实是：${primaryFact}。`,
      },
      {
        label: "完成后写回什么",
        value: `完成后必须能观察到「${lastState.writes}」。只有这个结果成立，下一层才可以把本段视为已完成。`,
      },
      {
        label: "怎样从源码确认",
        value: `${ownershipFact}；${handoffFact}。阅读时同时核对写入位置、所有者与后续消费者，避免只看函数名就提前下结论。`,
      },
    ],
    readingPath: [
      {
        label: "入口与调用者",
        title: `先在 ${source.file} 定位 ${source.symbol}`,
        explanation: `${source.note}。进入函数后先找谁传入「${firstState.reads}」，再看这些输入落到参数、comm、Channel、Connector 或 Work 的哪个字段。若入口条件不成立，就继续向上追调用者，不要把缺失的前提当成函数内部会自动补齐。`,
        evidence: `代码定位：${source.file}::${source.symbol}`,
      },
      {
        label: "控制流与分支",
        title: `把「${actionChain}」当作本段主线`,
        explanation: `先忽略日志和错误清理，沿正常路径确认条件判断、循环对象与调用顺序。源码证据是：${primaryFact}。同时留意循环究竟按 Rank、Channel、Peer、Step 还是 Work 迭代，因为它决定状态更新的粒度。`,
        evidence: `状态动作：${stateChain}`,
      },
      {
        label: "数据与所有权",
        title: `追踪「${firstState.reads}」怎样变成「${lastState.writes}」`,
        explanation: `不要只问“调用了哪个函数”，还要问状态由 Host、GPU、Bootstrap、Transport 还是 Proxy 持有。继续用这条事实校验：${ownershipFact}。如果字段只写在 Host 临时对象中，还要继续寻找 H2D、句柄交换或发布动作，不能提前认为 GPU 已经可见。`,
        evidence: `数据变换：${firstState.reads} → ${lastState.writes}`,
      },
      {
        label: "完成条件与交接",
        title: `确认结果何时可以交给「${nextLabel}」`,
        explanation: `最后检查返回前的写回、发布或完成标志，并找到下游首次读取它的位置。对应证据是：${handoffFact}。如果下游仍需等待 connected、tail、done 或异步 request，则当前返回只代表阶段推进，并不代表整个通信操作完成。`,
        evidence: `交接关系：${lastState.writes} → ${nextLabel}`,
      },
    ],
    terms: terms.slice(0, 4),
    trace: [
      {
        label: "承接上一层",
        detail: `进入本段前，先确认已经理解或得到：${previousLabel}。`,
        code: "upstream",
        token: firstState.reads,
      },
      {
        label: `进入 ${source.symbol}`,
        detail: `${source.file} 中的 ${source.symbol} 负责：${source.note}。`,
        code: source.file,
        token: source.symbol,
      },
      {
        label: "执行关键机制",
        detail: `${primaryFact}。本段覆盖的状态动作是：${actionChain}。`,
        code: source.symbol,
        token: actionChain,
      },
      {
        label: "写回状态",
        detail: `完成「${actionChain}」后，写入或产出：${lastState.writes}。`,
        code: lastState.phase,
        token: lastState.writes,
      },
      {
        label: "交给下一层",
        detail: `当前结果继续交给：${nextLabel}。到这里，本段不再修改上游对象，而是把已完成状态作为后续阶段的前提。`,
        code: "downstream",
        token: nextLabel,
      },
    ],
    boundary: `边界约束：${deep.invariants[sectionIndex % deep.invariants.length]} 读到不满足这一条件的分支时，应把它视为回退、延迟完成或错误路径，而不是正常路径已经结束。`,
    conclusion: `把本段压缩成一条完整证据链：${source.symbol} 读取「${firstState.reads}」，依次执行「${actionChain}」，写出「${lastState.writes}」，再由「${nextLabel}」继续消费。`,
  };
}
