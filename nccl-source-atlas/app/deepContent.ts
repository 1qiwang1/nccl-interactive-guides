export type DeepActor =
  | "api"
  | "host"
  | "control"
  | "topology"
  | "transport"
  | "gpu"
  | "network"
  | "memory";

export type DeepStep = {
  label: string;
  detail: string;
  actor: DeepActor;
};

export type DeepSection = {
  eyebrow: string;
  title: string;
  paragraphs: string[];
  facts?: string[];
};

export type StateRow = {
  phase: string;
  reads: string;
  action: string;
  writes: string;
};

export type LessonDeepDive = {
  framing: string[];
  mechanism: DeepStep[];
  walkthrough: DeepSection[];
  stateRows: StateRow[];
  invariants: string[];
};

export const deepContent: Record<string, LessonDeepDive> = {
  "init-boundaries": {
    framing: [
      "理解 NCCL 初始化，第一步不是背 ncclCommInitRank 的调用链，而是先分清资源的作用域。进程级初始化建立的是本进程共享的运行环境；通信域初始化建立的是某一组 Rank 之间可长期复用的通信上下文。",
      "用户每次调用 AllReduce 时不会重新做 Bootstrap、拓扑搜索或 Connector 建连。集合通信只把一次操作记录为 Task，并复用 ncclComm 中已经完成的 Channel、Peer、Connector 和设备侧镜像。只有新建 ncclComm_t，或延迟连接第一次被真正需要时，才会再次发生对应初始化工作。",
    ],
    mechanism: [
      { label: "进程首次进入 NCCL", detail: "一次性初始化 OS、GDRCopy、Bootstrap 网络与 NVTX", actor: "host" },
      { label: "创建通信域", detail: "为这一组 Rank 分配独立 ncclComm", actor: "api" },
      { label: "建立控制面", detail: "Bootstrap 交换 Rank 与拓扑信息", actor: "control" },
      { label: "建立数据面", detail: "生成 Channel 并连接 P2P/SHM/NET", actor: "transport" },
      { label: "重复提交原语", detail: "只生成 Task/Plan，复用通信域资源", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Scope 01",
        title: "进程级初始化解决“这个进程能使用什么”",
        paragraphs: [
          "ncclInit 通过 std::call_once 运行 initOnceFunc；在当前版本中，它明确完成 ncclOsInitialize、可选 GDRCopy、bootstrapNetInit 和 NVTX 枚举注册。ncclInitEnv 则用另一组 once_flag 初始化环境插件。这里还没有 nranks、rank 或 Channel。",
          "这里的“一次”是进程地址空间意义上的一次，而不是整个集群一次。每个参与作业的进程都会独立完成自己的全局初始化。",
        ],
      },
      {
        eyebrow: "Scope 02",
        title: "通信域初始化解决“这些 Rank 怎样共同通信”",
        paragraphs: [
          "ncclCommInitRank 及其内部 Job 为一个具体 communicator 分配状态，并使用相同 UniqueId 把 nranks 个参与者组织到同一 Bootstrap 控制域。随后每个 Rank 汇聚 PeerInfo、建立节点映射、搜索通信图并实例化连接。",
          "因此两个 communicator 即使覆盖相同 GPU，也拥有不同的 rank 编号、操作序号、Channel 状态和连接生命周期。split communicator 可以共享部分底层资源，但逻辑通信域仍然独立。",
        ],
      },
      {
        eyebrow: "Reuse",
        title: "集合通信阶段复用什么",
        paragraphs: [
          "初始化结束后，comm 中已经有算法图结果、Channel 邻接关系、Connector 的 ncclConnInfo、协议 Buffer 大小、调优表和 comm->devComm。调用 ncclAllReduce 只需把用户参数包装为 ncclInfo/ncclTaskColl，之后由 Planner 选择算法并生成 Work。",
          "Runtime Connect 是例外中的延迟执行：它不是重新初始化整个通信域，只是把尚未使用的某些 Connector 从 comm 初始化阶段推迟到第一次需要它的 GroupEnd。",
        ],
      },
    ],
    stateRows: [
      { phase: "进程级初始化", reads: "OS 环境、GDRCopy 参数、Bootstrap 网络配置", action: "call_once 执行全局准备", writes: "OS、Bootstrap 网络与 NVTX 全局状态" },
      { phase: "通信域分配", reads: "nranks、rank、config", action: "创建并初始化 ncclComm", writes: "comm 基础字段" },
      { phase: "通信域装配", reads: "全体 PeerInfo、硬件拓扑", action: "搜索图并建立连接", writes: "Channel、Connector、comm->devComm" },
      { phase: "集合通信调用", reads: "用户 Buffer 与已有 comm", action: "Task → Plan → Kernel", writes: "运行时队列和操作序号" },
    ],
    invariants: [
      "一个可用的 ncclComm 必须让所有 Rank 对 nranks、rank 映射和操作顺序形成一致认识。",
      "通信域初始化完成前，用户不能把它当作可发射集合 Kernel 的完整上下文。",
      "重复调用集合通信复用 communicator；新通信域才重新执行该通信域的初始化。",
    ],
  },

  "bootstrap-root": {
    framing: [
      "Bootstrap 是 NCCL 在正式数据连接尚不存在时使用的临时控制网络。它搬运的是初始化元数据和连接句柄，不是用户 AllReduce 的大块张量。",
      "ncclUniqueId 的作用只是让所有 Rank 找到同一个 Bootstrap Root。它不是 communicator，也不包含完整 Rank 列表；真正的成员关系是在 bootstrapInit 的握手和后续 AllGather 中建立的。",
    ],
    mechanism: [
      { label: "Root 生成地址", detail: "bootstrapGetUniqueId 编码监听地址与 magic", actor: "control" },
      { label: "UniqueId 分发", detail: "由 MPI/进程管理器等带外方式送到所有 Rank", actor: "api" },
      { label: "Rank 向 Root 报到", detail: "提交 rank、nranks 与回连地址", actor: "network" },
      { label: "形成控制环", detail: "Root 分发邻居信息并完成连接", actor: "control" },
      { label: "执行小消息交换", detail: "AllGather、Send、Recv 服务后续初始化", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Identity",
        title: "UniqueId 为什么足以让 Rank 会合",
        paragraphs: [
          "bootstrapGetUniqueId 创建 Root 监听端点，并把地址、magic 等最小识别信息编码进 ncclUniqueId。应用程序负责通过 NCCL 之外的机制把同一个 UniqueId 交给全部 Rank。",
          "magic 用来区分不同初始化会话，避免连接到了地址相同但会话不同的 Root。Rank 自己的编号和总数仍由 ncclCommInitRank 参数提供。",
        ],
      },
      {
        eyebrow: "Handshake",
        title: "bootstrapInit 建立的是控制拓扑",
        paragraphs: [
          "每个 Rank 先连接 Root，上报自身标识和用于后续连接的地址。Root 收齐成员后，向 Rank 返回所需 Peer 的地址，使 Rank 建立控制连接。",
          "Bootstrap 使用环形/点对点控制通道实现 AllGather 等操作。消息量小、阶段性强，设计目标是可靠地交换描述符，而不是追求 GPU 数据面的峰值带宽。",
        ],
      },
      {
        eyebrow: "Usage",
        title: "它在初始化中反复出现在哪里",
        paragraphs: [
          "PeerInfo 的全员汇聚、ncclTopoPreset 后的 topoRanks 汇聚，以及 Transport setup 产生的 connectInfo 交换，都需要 Bootstrap。此时 P2P/SHM/NET Connector 尚未完整连通，因此不能反过来依赖它们。",
          "数据面建立后，用户 Buffer 由 GPU Kernel、Transport Buffer 和 Proxy 共同推进。Bootstrap 仍属于 comm 的控制资源，但不进入常规集合通信的数据循环。",
        ],
      },
    ],
    stateRows: [
      { phase: "生成", reads: "Root 地址策略、网络接口", action: "监听并编码标识", writes: "ncclUniqueId" },
      { phase: "会合", reads: "UniqueId、rank、nranks", action: "Rank 向 Root 注册", writes: "成员与回连地址" },
      { phase: "组网", reads: "全体地址", action: "建立控制 Peer 连接", writes: "bootstrapState" },
      { phase: "交换", reads: "本 Rank 初始化元数据", action: "AllGather/Send/Recv", writes: "所有 Rank 一致视图" },
    ],
    invariants: [
      "同一 communicator 的所有 Rank 必须使用同一个 UniqueId，并对 nranks 保持一致。",
      "UniqueId 需要由应用安全分发；拿到它的错误参与者可能加入该 Bootstrap 会话。",
      "Bootstrap 只解决“连接如何建立”，不替代最终的高性能 Transport。",
    ],
  },

  peerinfo: {
    framing: [
      "PeerInfo 是每个 Rank 对自己的事实声明。NCCL 不应只根据 rank 数字猜测两张 GPU 是否同机、同进程或能否直接访问，而是先 AllGather 一组可比较的硬件与进程标识。",
      "后续的节点划分、P2P canConnect、SHM 可见性、GDR、MNNVL 和 cuMem 选择都建立在这张事实表上。读 PeerInfo 时要把“身份字段”和“能力字段”分开。",
    ],
    mechanism: [
      { label: "采集本地事实", detail: "GPU busId、hostHash、pidHash、shmDev", actor: "host" },
      { label: "采集能力", detail: "cuMem、GDR、Fabric 与计算能力", actor: "gpu" },
      { label: "全员 AllGather", detail: "每个 Rank 获得 peerInfo[nRanks]", actor: "control" },
      { label: "划分节点与本地序号", detail: "构造 rankToNode / localRankToRank", actor: "topology" },
      { label: "供策略消费", detail: "拓扑、Transport、Proxy 据此分支", actor: "transport" },
    ],
    walkthrough: [
      {
        eyebrow: "Collection",
        title: "fillInfo 填的是 Rank 身份，不是通信图",
        paragraphs: [
          "fillInfo 从当前 CUDA device、NVML 和操作系统环境采集 busId、cudaDev、nvmlDev、hostHash、pidHash、shmDev 等字段。它回答“这个 Rank 在哪里、属于哪个进程和命名空间”。",
          "这些字段不会直接生成 Ring。它们先作为输入进入节点去重、重复 GPU 检查、拓扑 XML 合并和 Transport 能力判断。",
        ],
      },
      {
        eyebrow: "Mapping",
        title: "全局 Rank 如何变成 Node/LocalRank",
        paragraphs: [
          "initTransportsRank 比较各 Peer 的 hostHash，并结合更细的环境信息形成节点集合。随后写入 rankToNode、rankToLocalRank 和每个 node 的 localRankToRank。",
          "这一步把用户看到的一维 rank 空间转换为 NCCL 算法常用的两级坐标：node 与 localRank。跨节点算法、代理线程归属和本地拓扑合并都依赖它。",
        ],
      },
      {
        eyebrow: "Policy",
        title: "相同 hostHash 也不等于所有能力相同",
        paragraphs: [
          "同机 GPU 仍可能受 PCI ACS、IOMMU、容器共享内存命名空间、CUDA P2P 限制或用户环境变量影响。因此 P2P/SHM/NET 的 canConnect 还会继续检查拓扑路径和策略。",
          "新平台上的 FabricInfo、MNNVL clique 与 cuMem handle 能力进一步说明：PeerInfo 是决策输入，不是最终决策结果。",
        ],
      },
    ],
    stateRows: [
      { phase: "本地采集", reads: "CUDA device、NVML、OS 身份", action: "fillInfo", writes: "本 Rank ncclPeerInfo" },
      { phase: "全员汇聚", reads: "各 Rank PeerInfo", action: "bootstrapAllGather", writes: "peerInfo[nRanks]" },
      { phase: "映射", reads: "hostHash、busId、进程标识", action: "节点去重与编号", writes: "rankToNode 等映射" },
      { phase: "能力选择", reads: "映射、能力位、路径", action: "canConnect/策略检查", writes: "Transport 与路径选择" },
    ],
    invariants: [
      "同一 communicator 中不能有两个 Rank 错误地指向同一 GPU 而未被检测。",
      "全局 Rank 与 node/localRank 映射在所有 Rank 上必须一致。",
      "PeerInfo 描述事实；最终连接类型还需结合 Topology 和配置策略。",
    ],
  },

  "comm-allocation": {
    framing: [
      "ncclComm 不是一个轻量句柄，而是 Host 控制面和 GPU 执行面之间的总状态容器。理解它的关键是按生命周期拆分：永久状态、单次 Group/Plan 状态、可共享状态和设备镜像。",
      "通信图最后必须落到 Channel，Channel 再通过 Peer Connector 指向 Transport 资源。Planner、Proxy、调优表和错误状态都由 comm 串在同一生命周期里。",
    ],
    mechanism: [
      { label: "分配 Host comm", detail: "commAlloc 建立基础字段与内存栈", actor: "memory" },
      { label: "创建共享资源", detail: "peer 表、内部 stream、Proxy 可被 split 复用", actor: "host" },
      { label: "初始化 Channel", detail: "建立 hostPeer/devicePeer 与 Ring/Tree 槽位", actor: "topology" },
      { label: "填充 Connector", detail: "Transport 写入 ncclConnInfo", actor: "transport" },
      { label: "复制设备镜像", detail: "Kernel 通过 comm->devComm/ncclDevChannel 读取", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Lifetime",
        title: "memPermanent 与 memScoped 为什么并存",
        paragraphs: [
          "memPermanent 服务 communicator 整个生命周期，适合 Channel、Peer、调优表等初始化后持续使用的对象。memScoped 面向一次规划过程中的临时节点，允许在 Plan 完成后批量回收。",
          "这种内存栈模型减少了大量细粒度 malloc/free，也让失败路径可以按作用域统一清理。阅读 enqueue.cc 时要特别注意对象来自哪个栈，因为它决定 CUDA Graph 捕获后的存活时间。",
        ],
      },
      {
        eyebrow: "Sharing",
        title: "sharedRes 共享的是资源，不是通信语义",
        paragraphs: [
          "split communicator 的 Rank 集合和操作序号是新的，但底层 Peer 表、内部 Stream、ProxyState 等昂贵资源可能与父通信域共享。sharedRes 用引用计数控制最后释放者。",
          "因此看到 child comm 指向 sharedRes 时，不能推导出它与 parent 共用同一 Ring 或同一 collective 次序；Channel 和算法状态仍按 child 的成员关系构造。",
        ],
      },
      {
        eyebrow: "Bridge",
        title: "Channel 是 Host 图到 GPU 执行的桥",
        paragraphs: [
          "每个 ncclChannel 保存 Ring、Tree 等算法邻接关系，并为每个 Peer 持有 send/recv Connector 数组。Transport connect 完成后，Connector 中统一格式的 ncclConnInfo 会被设备 Primitive 使用。",
          "Host 侧选择算法和 Channel，GPU 侧 blockIdx 选择对应 ncclDevChannel。二者通过相同 Channel 编号和 Work 描述对齐。",
        ],
      },
    ],
    stateRows: [
      { phase: "基础分配", reads: "rank、nranks、config", action: "commAlloc", writes: "ncclComm 与内存栈" },
      { phase: "共享绑定", reads: "parent/sharedRes", action: "创建或增加引用", writes: "共享 Peer/Proxy/Stream" },
      { phase: "Channel 初始化", reads: "nRanks、最大 Channel 数", action: "initChannel", writes: "hostPeer/devicePeer" },
      { phase: "设备发布", reads: "Channel 与 Connector", action: "H2D 更新镜像", writes: "ncclDevComm/ncclDevChannel" },
    ],
    invariants: [
      "Host Channel 与设备 Channel 的 Peer 索引和 Connector 语义必须一致。",
      "共享资源只能由最后一个引用者销毁。",
      "临时 Plan 内存不得早于其 CUDA 执行或 Graph 生命周期释放。",
    ],
  },

  "init-transports-rank": {
    framing: [
      "initTransportsRank 是专题 1 最重要的纵向主线。它不是单纯“初始化 Transport”，而是把 PeerInfo、Topology、Graph、Channel、Connector 和 Tuning 串成一个有严格前后依赖的装配过程。",
      "阅读这个函数时，最有效的方法是给每一段标注输入和输出：上一阶段产生的结构，正是下一阶段能够继续工作的前提。",
    ],
    mechanism: [
      { label: "汇聚 PeerInfo", detail: "建立全局 Rank 与节点视图", actor: "control" },
      { label: "构造 TopoSystem", detail: "合并 XML 并计算 GPU/NIC 路径", actor: "topology" },
      { label: "搜索 ncclTopoGraph", detail: "为 Ring/Tree/CollNet/NVLS 找通道", actor: "topology" },
      { label: "Preset + Postset", detail: "把局部端点拼成全局 Channel", actor: "control" },
      { label: "Setup + Connect", detail: "选择并实例化 P2P/SHM/NET", actor: "transport" },
      { label: "Tuning + Device", detail: "建立成本表并发布设备状态", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Topology",
        title: "先有硬件路径，后有通信图",
        paragraphs: [
          "ncclTopoGetSystem 得到 GPU、CPU、PCI、NIC、NVLink 等硬件节点和链路；ncclTopoComputePaths 再为 GPU/NIC 对计算最优路径及路径类型。裁剪后重新计算路径，保证图搜索看到的是通信域相关硬件。",
          "RingGraph、TreeGraph 等 ncclTopoGraph 只记录算法所需通道的 GPU/NIC 排列、带宽和路径类型。它们不是最终 ncclChannel，也没有 Transport 资源。",
        ],
      },
      {
        eyebrow: "Globalize",
        title: "Preset/Postset 为什么夹着一次 AllGather",
        paragraphs: [
          "每个 Rank 只知道本节点图搜索结果，ncclTopoPreset 先把本 Rank 在各 Channel 上的 ring prev/next、tree up/down 等端点写成 topoRanks 描述。",
          "Bootstrap AllGather 收齐所有节点描述后，ncclTopoPostset 才能跨节点连接首尾、统一通道数量并形成每个 Rank 完整的 ncclChannel 邻接关系。",
        ],
      },
      {
        eyebrow: "Instantiate",
        title: "图上的边怎样变成可用 Connector",
        paragraphs: [
          "generic.cc 根据 Ring/Tree 邻接关系把需要的 Peer 设置进 connectSend/connectRecv 位图。ncclTransportP2pSetup 逐边选择 Transport，调用 setup 产生 connectInfo，通过 Bootstrap 交换后调用 connect 完成映射。",
          "完成后 ncclConnector.connected 为真，conn 指向协议 Buffer、head/tail、direct 指针和 Proxy 信息。调优模型则结合图的带宽与延迟，为运行期算法选择准备成本表。",
        ],
      },
    ],
    stateRows: [
      { phase: "Rank 汇聚", reads: "本地 PeerInfo", action: "AllGather 与节点映射", writes: "peerInfo、nodeRanks" },
      { phase: "拓扑计算", reads: "XML/PeerInfo", action: "建图、算路径、裁剪", writes: "ncclTopoSystem.paths" },
      { phase: "算法图", reads: "TopoSystem 与 Pattern", action: "搜索通道", writes: "Ring/Tree/... ncclTopoGraph" },
      { phase: "Channel", reads: "全体 topoRanks", action: "Postset", writes: "ncclChannel 邻接关系" },
      { phase: "连接", reads: "Channel Peer 边", action: "Transport setup/connect", writes: "ncclConnector.conn" },
    ],
    invariants: [
      "路径计算必须先于通信图搜索，通信图必须先于 Channel 连接需求生成。",
      "跨节点 Channel 只能在收齐全体 Rank 的局部端点后完成。",
      "只有 Connector 资源和设备镜像就绪后，初始化结果才足以支撑 Kernel。",
    ],
  },

  "async-init": {
    framing: [
      "异步初始化改变的是等待方式，不是初始化内容。公开 API 可以先返回 ncclInProgress，而后台 Job 仍需完整执行 Bootstrap、拓扑、连接和设备发布。",
      "理解异步路径要同时跟踪三个状态：Job 自身是否完成、comm->asyncResult 对用户是否可见、失败时哪些部分资源已经建立并需要撤销。",
    ],
    mechanism: [
      { label: "API 校验并分配 comm", detail: "建立可承载进行中状态的对象", actor: "api" },
      { label: "ncclAsyncLaunch", detail: "主线程或后台线程执行 Job", actor: "host" },
      { label: "ncclCommInitRankFunc", detail: "运行完整 communicator 初始化", actor: "control" },
      { label: "发布 asyncResult", detail: "inProgress → success/error", actor: "host" },
      { label: "用户查询或等待", detail: "ncclCommGetAsyncError 观察结果", actor: "api" },
    ],
    walkthrough: [
      {
        eyebrow: "Submission",
        title: "nonblocking 配置怎样改变返回语义",
        paragraphs: [
          "阻塞初始化路径会在 API 内等待 Job 完成，再返回最终结果；nonblocking 配置允许初始化 Job 在后台继续，API 返回 ncclInProgress。",
          "此时 ncclComm_t 已被分配，但不能理解为已经具备完整数据面。用户需要查询 asyncResult，直到成功后再安全地依赖该 communicator。",
        ],
      },
      {
        eyebrow: "Execution",
        title: "ncclAsyncLaunch 仍然运行同一主函数",
        paragraphs: [
          "Job 保存函数指针、状态、abortFlag 和清理回调。后台线程进入 ncclAsyncJobMain，再调用 ncclCommInitRankFunc；同步模式也复用相同 Job 抽象，只是由调用线程承担等待。",
          "这种设计让初始化、Group 内预连接等耗时工作共享统一的异步错误和撤销机制。",
        ],
      },
      {
        eyebrow: "Failure",
        title: "失败不是简单 free(comm)",
        paragraphs: [
          "错误可能发生在 Bootstrap 已连接、Proxy 已启动、部分 Channel 已建连或 CUDA 内存已分配之后。失败路径必须按已完成阶段撤销，并把错误原子地发布到 asyncResult。",
          "abortFlag 让后台网络/Proxy 工作尽快停止，避免主线程已经决定失败后后台仍无限等待对端。",
        ],
      },
    ],
    stateRows: [
      { phase: "已提交", reads: "config.blocking", action: "创建并启动 Job", writes: "asyncResult=ncclInProgress" },
      { phase: "执行中", reads: "Job 参数、UniqueId", action: "完整初始化", writes: "部分 comm 资源逐步建立" },
      { phase: "成功", reads: "所有阶段结果", action: "发布完成", writes: "asyncResult=ncclSuccess" },
      { phase: "失败/中止", reads: "错误与 abortFlag", action: "反向清理", writes: "asyncResult=具体错误" },
    ],
    invariants: [
      "ncclInProgress 表示工作仍在进行，不能被当作初始化成功。",
      "asyncResult 的发布必须对查询线程可见，并且不能早于资源真正就绪。",
      "任何失败路径都要能停止后台线程并释放已经拥有的资源。",
    ],
  },

  "finalize-destroy": {
    framing: [
      "初始化是按依赖正向建立资源，销毁则必须反向拆除。Finalize、Destroy 和 Abort 的区别主要在于是否等待已有工作正常结束，以及错误场景下允许多快切断后台进度。",
      "Connector 的资源归具体 Transport 所有，Proxy 线程又可能仍在引用这些资源，因此清理顺序不能只看 ncclComm 结构体的字段排列。",
    ],
    mechanism: [
      { label: "阻止新工作", detail: "进入 finalize/abort 状态", actor: "host" },
      { label: "处理已提交 Plan", detail: "正常等待或设置 abortFlag", actor: "gpu" },
      { label: "停止 Proxy", detail: "唤醒并退出 service/progress 线程", actor: "network" },
      { label: "释放 Connector", detail: "调用 transportComm->free 私有回调", actor: "transport" },
      { label: "释放 Channel 与共享资源", detail: "按引用计数回收 Host/GPU 内存", actor: "memory" },
    ],
    walkthrough: [
      {
        eyebrow: "Graceful",
        title: "Finalize 关注“已有工作完成”",
        paragraphs: [
          "ncclCommFinalize 把 communicator 推入收尾状态，并确保已经提交的 GPU/Proxy 工作得到处理。nonblocking 模式下，Finalize 自身也可能通过 asyncResult 表示仍在进行。",
          "Finalize 完成后，通信资源已结束使用，但句柄生命周期还要由 Destroy 走完。把两个概念分开有利于异步清理和用户错误查询。",
        ],
      },
      {
        eyebrow: "Abort",
        title: "Abort 关注“尽快解除相互等待”",
        paragraphs: [
          "一旦某 Rank 失败，其他 Rank 可能正在 Bootstrap、Proxy request 或 GPU 协议循环中等待。Abort 设置共享中止标志，并让控制线程和进度线程尽快观察到它。",
          "Abort 不承诺集合操作正常完成；它的目标是让资源从错误状态可终止地退出，避免作业永久挂起。",
        ],
      },
      {
        eyebrow: "Ownership",
        title: "为什么由 Channel 调 Transport free",
        paragraphs: [
          "ncclConnector 只保存统一连接视图和 transportResources 指针，真正知道 IPC handle、共享内存段、网络 mr/request 等资源如何释放的是具体 Transport。",
          "freeChannel 遍历 send/recv Connector，调用对应 transportComm->free。最后再处理 devPeers、Channel 数组、拓扑对象和 sharedRes 引用。",
        ],
      },
    ],
    stateRows: [
      { phase: "Finalize 请求", reads: "comm 状态、未完成 Plan", action: "进入收尾并等待", writes: "finalize asyncResult" },
      { phase: "Abort 请求", reads: "错误/用户中止", action: "设置 abortFlag 并唤醒线程", writes: "全局停止信号" },
      { phase: "连接清理", reads: "connector.transportComm", action: "调用私有 free", writes: "Transport 资源释放" },
      { phase: "最终回收", reads: "sharedRes 引用计数", action: "释放独占或最后共享资源", writes: "comm 失效" },
    ],
    invariants: [
      "仍被 Proxy/GPU 使用的资源不能先于进度停止而释放。",
      "每个 Transport 私有资源必须由匹配的 free 路径处理。",
      "split communicator 的共享资源只在引用计数归零时释放。",
    ],
  },

  "init-reading-route": {
    framing: [
      "源码精读不能等于从 init.cc 第一行顺序读到最后一行。NCCL 初始化横跨 Bootstrap、Topology、Graph、Transport、Channel 和 Proxy，应该先建立一条纵向主线，再围绕关键对象做横向回访。",
      "推荐始终携带三个问题：当前函数读了什么结构、写了什么结构、它建立的资源由谁最终释放。这样能把宏、环境变量和平台分支放回正确层级。",
    ],
    mechanism: [
      { label: "第一遍：只追主线", detail: "API → Job → initTransportsRank → 完成", actor: "api" },
      { label: "第二遍：追数据结构", detail: "PeerInfo → TopoGraph → Channel → Connector", actor: "topology" },
      { label: "第三遍：追一条边", detail: "Ring next 的 setup/exchange/connect", actor: "transport" },
      { label: "第四遍：追设备镜像", detail: "Host ncclConnInfo 怎样被 Primitive 读取", actor: "gpu" },
      { label: "用日志交叉验证", detail: "INIT/GRAPH/P2P/NET 输出对应阶段", actor: "host" },
    ],
    walkthrough: [
      {
        eyebrow: "Pass 01",
        title: "纵向阅读只记录阶段边界",
        paragraphs: [
          "从 ncclCommInitRank 进入 ncclCommInitRankFunc，找到 commAlloc 和 initTransportsRank，再看成功发布与失败清理。第一遍跳过具体 XML 属性、网络插件 ABI 和每个环境变量。",
          "在纸上画出 Bootstrap、PeerInfo、TopoSystem、TopoGraph、Channel、Connector、comm->devComm 的产生顺序；只要这条链清楚，后面细节就有落点。",
        ],
      },
      {
        eyebrow: "Pass 02",
        title: "横向阅读围绕对象而不是文件",
        paragraphs: [
          "以 ncclTopoGraph 为例，它在 init.cc 中被创建，在 graph/search.cc 中被填充，在 graph/connect.cc 中转成 topoRanks，最后影响 Channel。对象的生命周期天然跨文件。",
          "同理，ncclConnector 从 channel.cc 分配，经 transport.cc 选择实现，再由 p2p.cc/shm.cc/net.cc 填资源，最终被 device primitive 和 freeChannel 使用。",
        ],
      },
      {
        eyebrow: "Experiment",
        title: "日志如何成为源码断点",
        paragraphs: [
          "启用 NCCL_DEBUG=INFO 并选择 INIT、GRAPH、P2P、SHM、NET 子系统，可以看到 Channel、路径类型、Transport 和 NIC 选择。把日志中的 rank/channel/peer 映射回源码循环变量。",
          "最小实验优先使用两个 Rank、一个 Channel 和固定协议，先验证一条 send/recv 边；多节点和高级算法应在基本对象关系稳定后再加入。",
        ],
      },
    ],
    stateRows: [
      { phase: "纵向主线", reads: "公开 API 与 init.cc", action: "标记阶段入口/出口", writes: "初始化时序图" },
      { phase: "对象追踪", reads: "结构体定义与引用点", action: "记录生产者/消费者", writes: "对象生命周期图" },
      { phase: "单边样例", reads: "一个 Channel/Peer/方向", action: "追 setup/connect/free", writes: "资源所有权表" },
      { phase: "运行验证", reads: "NCCL INFO 日志", action: "对照 rank/channel/path", writes: "源码假设的证据" },
    ],
    invariants: [
      "先掌握阶段和对象，再进入平台分支；否则很容易把局部实现误当成通用语义。",
      "每个结论至少能指回一个生产函数和一个消费函数。",
      "日志只显示最终决策，源码分析还要解释候选为何被过滤。",
    ],
  },

  "topo-overview": {
    framing: [
      "NCCL 源码里至少存在四种容易被统称为“拓扑”的对象：物理硬件图、节点间路径表、算法通信图和最终 Channel。它们依次把现实硬件压缩成 Kernel 可消费的邻接关系。",
      "这四层不能互换。TopoSystem 中存在 GPU A 到 GPU B 的路径，不代表它们一定在 Ring 中相邻；TopoGraph 找到一个 Ring 顺序，也不代表 Connector 已经选择了 P2P 或 NET。",
    ],
    mechanism: [
      { label: "物理硬件图", detail: "GPU/CPU/PCI/NIC/NVLink 节点与链路", actor: "topology" },
      { label: "路径矩阵", detail: "任意 GPU/NIC 对的 hops、bw 与 PATH_*", actor: "topology" },
      { label: "算法图", detail: "Ring/Tree/NVLS 等通道排列与质量", actor: "topology" },
      { label: "Channel 邻接", detail: "本 Rank 的 prev/next/up/down", actor: "control" },
      { label: "Connector 实例", detail: "具体边选择 P2P/SHM/NET 资源", actor: "transport" },
    ],
    walkthrough: [
      {
        eyebrow: "Layer 01",
        title: "TopoSystem 保留物理结构",
        paragraphs: [
          "ncclTopoGetSystem 把 XML 中的 CPU、PCI、GPU、NIC、NVSwitch 等节点转成 ncclTopoSystem。Link 保存直接相连关系、链路类型和带宽，因此这一层仍接近机器硬件。",
          "它回答“设备如何物理相连”，但尚未回答“集合算法应走哪条边”。",
        ],
      },
      {
        eyebrow: "Layer 02-03",
        title: "Path 与 TopoGraph 逐步加入策略",
        paragraphs: [
          "ncclTopoComputePaths 从每个目标节点反向传播最优路径，生成 hops、瓶颈带宽和 PATH_NVL/PIX/PXB/PHB/SYS 等分类；随后 P2P、GDR、PXN 策略还可能修改可用路径。",
          "ncclTopoCompute 以某种 pattern、Channel 上下限和跨 NIC 策略为约束搜索 ncclTopoGraph。输出是每个 Channel 的本地 GPU 顺序和网络端点，不再是任意两点路径表。",
        ],
      },
      {
        eyebrow: "Layer 04",
        title: "Channel 才是执行时看到的邻接关系",
        paragraphs: [
          "Preset/Postset 把各节点局部图连接成全局 Ring/Tree，并把当前 Rank 的相邻 Rank 写入 ncclChannel。generic transport 再根据这些邻接关系建立 Connector。",
          "GPU Kernel 读取的是 ncclDevChannel 和 ncclConnInfo，不会在运行时遍历 TopoSystem 重新搜索路径。",
        ],
      },
    ],
    stateRows: [
      { phase: "TopoSystem", reads: "XML、PeerInfo、系统探测", action: "构造硬件节点/链路", writes: "nodes[] 与 links[]" },
      { phase: "Path", reads: "硬件图与策略", action: "传播并分类最优路径", writes: "node.paths[type][id]" },
      { phase: "TopoGraph", reads: "路径矩阵、pattern、带宽门槛", action: "回溯搜索 Channel", writes: "intra/inter、nChannels、bw" },
      { phase: "Channel", reads: "全体局部 topoRanks", action: "连接跨节点端点", writes: "ring/tree 邻接" },
    ],
    invariants: [
      "物理可达性、算法相邻关系和 Transport 类型是三个不同决策。",
      "下一层只能消费上一层已经收敛的结果，不能绕过路径和图搜索直接构造 Channel。",
      "Kernel 运行期使用的是初始化后的设备镜像，不执行主机拓扑搜索。",
    ],
  },

  "topo-system": {
    framing: [
      "ncclTopoSystem 是带类型的硬件图。节点按 CPU、GPU、PCI、NET、NVS、DEV 等类别分组，每个节点通过 Link 指向直接邻居；路径表则在后续独立计算。",
      "NCCL 使用 XML 作为发现过程的中间表示：既可以由系统探测生成，也可以加载/导出文件。真正供搜索使用的是 XML 解析后的 ncclTopoSystem。",
    ],
    mechanism: [
      { label: "发现本机设备", detail: "sysfs、NVML、CUDA、网络插件补充 XML", actor: "host" },
      { label: "合并各 Rank XML", detail: "节点信息在本地 Rank 间去重与补全", actor: "control" },
      { label: "解析为类型化节点", detail: "ncclTopoNode 保存 CPU/GPU/NET 属性", actor: "topology" },
      { label: "建立直接 Link", detail: "PCI/NVL/NET 链路保存 type 与 width", actor: "topology" },
      { label: "交给路径计算", detail: "paths 字段由后续阶段填充", actor: "topology" },
    ],
    walkthrough: [
      {
        eyebrow: "Discovery",
        title: "XML 是事实收集层，不是最终算法图",
        paragraphs: [
          "ncclTopoGetSystem 先从本机系统树、NVML 和网络插件获得 CPU、PCI、GPU、NIC 等信息，写入 ncclXml。多个 Rank 可能观察同一节点，因此合并过程需要按 busId、设备标识去重。",
          "NCCL_TOPO_FILE 可以提供外部 XML，NCCL_TOPO_DUMP_FILE 可以导出探测结果；这对复现拓扑决策很有帮助，但文件内容仍需经过解析和路径计算。",
        ],
      },
      {
        eyebrow: "Representation",
        title: "Node 与 Link 表达什么",
        paragraphs: [
          "ncclTopoNode 的 union 保存不同类型属性，例如 GPU 的 rank/dev/compCap、NET 的 dev/bw/latency。links[] 只表示直接连接，包含远端节点、链路类型和带宽。",
          "树状 PCI 层级在这里被保留，所以同为 PCIe 的两条 GPU 路径可能经过同一交换机、跨多个交换机或上行到 CPU，后续才会分类为 PIX/PXB/PHB。",
        ],
      },
      {
        eyebrow: "Boundary",
        title: "为什么每个 Rank 最终只保留通信域相关系统",
        paragraphs: [
          "initTransportsRank 会先得到系统视图，计算路径后调用 ncclTopoTrimSystem 去掉不属于 communicator 或不再需要的节点，再重新计算路径。",
          "这样图搜索面对的是与本通信域一致的 GPU rank 集合，同时保留必要的 CPU、PCI 和 NIC 中间节点。",
        ],
      },
    ],
    stateRows: [
      { phase: "XML 发现", reads: "sysfs/NVML/CUDA/net plugin", action: "写入设备节点与属性", writes: "ncclXml" },
      { phase: "XML 合并", reads: "各本地 Rank XML", action: "按设备标识去重", writes: "节点级统一 XML" },
      { phase: "系统解析", reads: "统一 XML", action: "分配 Node 并连接 Link", writes: "ncclTopoSystem" },
      { phase: "通信域裁剪", reads: "Rank 列表与已有路径", action: "移除无关节点", writes: "裁剪后的 TopoSystem" },
    ],
    invariants: [
      "同一个物理设备不能因多个 Rank 的观察而在系统图中重复出现。",
      "Link 表示直接连接；多跳 Path 不能提前混入 Link 语义。",
      "GPU 节点与 communicator Rank 的映射必须在裁剪后仍然完整。",
    ],
  },

  "path-compute": {
    framing: [
      "路径计算把“图上可走”压缩成每对关键设备之间的一条首选路径。每条 ncclTopoLinkList 同时记录经过的 Link 序列、瓶颈带宽和路径类别。",
      "PATH_* 不是简单距离数字，而是可用于策略比较的等级：NVLink、同 PCI switch、跨 PCI switch、经 CPU、跨 NUMA 等路径具有不同语义。",
    ],
    mechanism: [
      { label: "选择基准节点", detail: "从 CPU/GPU/NET 等目标逐个出发", actor: "topology" },
      { label: "传播候选路径", detail: "沿 Link 扩展 hops 并取瓶颈带宽", actor: "topology" },
      { label: "比较并保留", detail: "优先更高带宽，再考虑 hop/类型", actor: "topology" },
      { label: "分类 PATH_*", detail: "NVL/PIX/PXB/PHB/SYS/PXN/NET", actor: "topology" },
      { label: "策略后处理", detail: "P2P/GDR/PXN 可能改写可用路径", actor: "transport" },
    ],
    walkthrough: [
      {
        eyebrow: "Propagation",
        title: "ncclTopoSetPaths 怎样形成路径表",
        paragraphs: [
          "算法从一个 baseNode 开始，把到自身设为 PATH_LOC，然后沿直接 Link 向外传播。新路径的带宽取已有路径带宽与当前 Link 带宽的较小值，因此表示整条路径的瓶颈。",
          "如果新候选带宽更好，或在同带宽下具有更合适的路径属性，就替换目标节点已有路径。最终每个 Node 都有到指定类型各节点的 path 数组。",
        ],
      },
      {
        eyebrow: "Classification",
        title: "路径类型如何随中间节点升级",
        paragraphs: [
          "连续 NVLink 得到 PATH_NVL，经过中间 GPU 的 NVLink 路径可标成 PATH_NVB；PCIe 是否经过同一交换机、多个交换机或 CPU，分别影响 PIX、PXB、PHB/SYS。",
          "PATH 类型越大通常意味着距离或限制越强，但比较时还必须看 bw、平台能力和用户阈值，不能只按枚举值断言性能。",
        ],
      },
      {
        eyebrow: "Rewrite",
        title: "为什么初算后还会修改路径",
        paragraphs: [
          "如果 CUDA P2P 不允许某 GPU 对直接访问，ncclTopoComputePaths 可以把该 GPU-GPU 路径改为 PATH_NET，迫使后续 Transport 走网络逻辑。",
          "当某 GPU 可经另一 GPU 更好地访问 NIC 时，PXN 路径会把 GPU→NET 改写为经 peer GPU 的代理路径。故路径表既包含物理事实，也包含 NCCL 的可执行策略。",
        ],
      },
    ],
    stateRows: [
      { phase: "初始化", reads: "Node/Link 图", action: "目标 path 设为 LOC，其余 DIS", writes: "空路径表" },
      { phase: "传播", reads: "当前 path 与相邻 Link", action: "扩展并计算瓶颈", writes: "候选 LinkList" },
      { phase: "分类", reads: "经过节点和 Link 类型", action: "提升 PATH 等级", writes: "path.type" },
      { phase: "策略修正", reads: "P2P/GDR/PXN 能力", action: "禁用或改道", writes: "最终可执行路径" },
    ],
    invariants: [
      "path.bw 表示整条路径瓶颈，不是各段带宽相加。",
      "PATH 类型必须反映路径经过的最强限制，而非只看起终点。",
      "被策略禁用的物理路径不能继续被图搜索当作可执行直连路径。",
    ],
  },

  "path-policy": {
    framing: [
      "P2P、GDR 和 PXN 检查把平台能力与用户策略施加到路径表上。硬件存在链路只是必要条件；CUDA 是否支持、距离是否超过阈值、网络插件是否支持 GDR，都会改变最终路径。",
      "这也是理解 canConnect 的前置知识：Transport 并非重新发现硬件，而是消费已经过策略修正的路径和 PeerInfo。",
    ],
    mechanism: [
      { label: "检查 GPU↔GPU", detail: "路径等级、CUDA P2P、MNNVL、用户阈值", actor: "gpu" },
      { label: "决定 P2P read/write", detail: "NVLink 与平台条件影响 read 模式", actor: "transport" },
      { label: "检查 GPU↔NIC", detail: "距离阈值与 net plugin GDR 能力", actor: "network" },
      { label: "寻找 PXN Peer", detail: "另一 GPU 更接近 NIC 且可 P2P", actor: "topology" },
      { label: "改写路径语义", detail: "PATH_NET 或 PATH_PXN 进入后续决策", actor: "transport" },
    ],
    walkthrough: [
      {
        eyebrow: "P2P",
        title: "ncclTopoCheckP2p 为什么不仅看 PATH_NVL",
        paragraphs: [
          "函数先比较路径与 P2P level，再结合 CUDA peer access、GPU 架构、MNNVL Fabric 信息和禁用参数决定 *p2p。不同平台默认阈值可能允许 PXB、PHB 甚至更远路径。",
          "返回值表示检查过程是否成功，真正能否 P2P 通过输出参数表达。这个模式也出现在 Transport canConnect 中。",
        ],
      },
      {
        eyebrow: "GDR",
        title: "GPU Direct RDMA 是 GPU-NIC 对属性",
        paragraphs: [
          "ncclTopoCheckGdr 同时检查网络插件是否支持 device pointer、GPU 到目标 NIC 的路径等级、读写方向以及 NCCL_NET_GDR_LEVEL 等配置。",
          "某个 Rank 支持 GDR 不代表它到所有 NIC 都支持；决策必须绑定具体 netId 和方向。",
        ],
      },
      {
        eyebrow: "PXN",
        title: "为什么 GPU 会借另一张 GPU 访问 NIC",
        paragraphs: [
          "当本 GPU 到 NIC 路径较差，而某个 Peer GPU 通过 NVLink 可达且更接近 NIC时，NCCL 可以构造 GPU→Peer GPU→NIC 的 PXN 路径。",
          "PXN 会影响 NET Proxy 的归属、网络连接共享和 Buffer 所在 GPU。它不是“额外算法”，而是某条网络 Transport 边的拓扑实现方式。",
        ],
      },
    ],
    stateRows: [
      { phase: "P2P 判定", reads: "GPU path、CUDA 能力、P2P level", action: "允许/禁用直连", writes: "p2p/read/intermediateRank" },
      { phase: "GDR 判定", reads: "GPU-NIC path、插件属性、方向", action: "比较 GDR level", writes: "useGdr" },
      { phase: "PXN 搜索", reads: "Peer GPU-NIC 与 GPU-GPU path", action: "寻找更优代理 GPU", writes: "PATH_PXN 与代理 Rank" },
      { phase: "Transport 消费", reads: "最终路径/输出位", action: "canConnect 与 setup", writes: "P2P 或 NET 资源" },
    ],
    invariants: [
      "能力必须按具体 GPU 对或 GPU-NIC 对判断，不能只用节点级布尔值。",
      "环境变量可以收紧或放宽候选，但不能创造底层 CUDA/插件不存在的能力。",
      "PXN 必须同时满足 GPU 间可达和代理 GPU 到 NIC 更合适。",
    ],
  },

  "topo-trim": {
    framing: [
      "TopoSystem 的发现范围可能大于当前 communicator。裁剪的目标是删除不属于本通信域的 GPU，并移除因这些 GPU 存在才有意义的无关路径，使后续图搜索只解决当前 Rank 集合。",
      "裁剪前后都要计算路径：第一次路径帮助判断节点关系和保留范围；删除节点后旧路径中的 Link 指针和下标已经失效，必须重新计算。",
    ],
    mechanism: [
      { label: "初始系统图", detail: "包含本机发现到的 GPU/CPU/PCI/NIC", actor: "topology" },
      { label: "第一次算路径", detail: "获得节点间可达性与归属依据", actor: "topology" },
      { label: "按 communicator 裁剪", detail: "删除没有对应 Rank 的 GPU 与冗余节点", actor: "control" },
      { label: "压缩节点/链路", detail: "修复索引和直接连接关系", actor: "memory" },
      { label: "第二次算路径", detail: "为裁剪后的图生成有效 Path 表", actor: "topology" },
    ],
    walkthrough: [
      {
        eyebrow: "Why",
        title: "不裁剪会让图搜索解决错误问题",
        paragraphs: [
          "同一主机可能有比当前 communicator 更多的 GPU。若这些 GPU 留在系统图中，Ring 搜索可能把不参与通信的设备纳入通道，或错误计算 Channel 数和带宽。",
          "communicator split 后尤其明显：父通信域的硬件事实可以复用，但子通信域的参与 GPU 集合不同。",
        ],
      },
      {
        eyebrow: "How",
        title: "ncclTopoTrimSystem 如何决定保留范围",
        paragraphs: [
          "函数遍历 GPU 节点，依据 gpu.rank 是否对应当前 comm 成员、以及 PeerInfo/路径关系判断保留。删除 GPU 后还要处理与之相连的 PCI、NIC 或中间节点是否仍有用途。",
          "裁剪不是把图直接变成 GPU 完全图；必要的 CPU、PCI switch、NIC 和 NVSwitch 仍被保留，以便路径和图搜索看到真实瓶颈。",
        ],
      },
      {
        eyebrow: "Recompute",
        title: "为什么必须第二次 ComputePaths",
        paragraphs: [
          "Path 内保存 Link 列表和按节点数组索引访问的结果。节点删除与数组压缩后，原有路径不仅可能绕过已删除 GPU，内存引用也不再是可靠结果。",
          "initTransportsRank 明确按 ComputePaths → Trim → ComputePaths 排列，第二次结果才是 ncclTopoCompute 的输入。",
        ],
      },
    ],
    stateRows: [
      { phase: "发现后", reads: "完整本机系统", action: "初算可达路径", writes: "临时 paths" },
      { phase: "成员过滤", reads: "comm Rank 与 GPU rank", action: "标记无关 GPU", writes: "保留集合" },
      { phase: "图压缩", reads: "保留集合与 Link", action: "删除/重排节点", writes: "裁剪 TopoSystem" },
      { phase: "重算", reads: "新 Node/Link 图", action: "重新传播路径", writes: "最终 paths" },
    ],
    invariants: [
      "裁剪后每个 GPU 节点都必须对应当前 communicator 的一个 Rank。",
      "支持保留 GPU 的中间硬件节点不能被误删。",
      "图搜索只能使用裁剪后重新计算的路径。",
    ],
  },

  "graph-search": {
    framing: [
      "ncclTopoCompute 的任务不是寻找任意可连通图，而是在 Channel 数、带宽、路径类型、NIC 使用和算法 pattern 约束下寻找质量尽可能高的方案。",
      "搜索采用逐步放宽目标的策略：先尝试更高带宽和更近路径，如果没有解，再降低速度门槛、放宽路径或 Channel 一致性，而不是一次性枚举所有排列后排序。",
    ],
    mechanism: [
      { label: "建立搜索目标", detail: "pattern、min/maxChannels、crossNic", actor: "topology" },
      { label: "选择速度门槛", detail: "从架构对应 speedArray 高值开始", actor: "topology" },
      { label: "递归放置 GPU/NIC", detail: "检查路径、带宽占用和 pattern 位置", actor: "topology" },
      { label: "记录更优解", detail: "更新 intra/inter 与 nChannels", actor: "memory" },
      { label: "逐级放宽并重试", detail: "降低 bw、放宽 type/sameChannels", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Objective",
        title: "ncclTopoGraph 的输入输出字段",
        paragraphs: [
          "调用方先设置 id、pattern、minChannels、maxChannels、collNet 等输入。搜索输出 nChannels、bwIntra、bwInter、latencyInter、typeIntra/typeInter，以及每个 Channel 的 intra GPU 顺序和 inter NIC 端点。",
          "同一个 TopoSystem 会分别搜索 Ring、Tree、CollNet 和 NVLS 图，因为它们对 GPU 顺序、头节点和网络端点有不同约束。",
        ],
      },
      {
        eyebrow: "Backtracking",
        title: "递归搜索在检查什么",
        paragraphs: [
          "搜索逐个为 Channel 和 pattern 位置选择 GPU/NIC，检查候选路径是否不超过当前 type 上限、带宽是否足够，以及 Link 的剩余带宽是否能同时承载已放置通道。",
          "选择一个候选后会临时占用路径带宽，递归失败再恢复。这就是回溯的资源约束核心，而不只是排列 GPU 编号。",
        ],
      },
      {
        eyebrow: "Relaxation",
        title: "没有理想解时怎样退化",
        paragraphs: [
          "ncclTopoCompute 从 speedArray 中较高目标开始，尝试相同 Channel、较近 intra/inter type 等条件。找不到满足最小 Channel 数的图时，逐步降低带宽或放宽路径。",
          "最终图表示在当前启发式和约束下找到的可用方案，不保证数学意义上的全局最优；其 bw/type 还会进入后续调优模型。",
        ],
      },
    ],
    stateRows: [
      { phase: "初始化搜索", reads: "TopoSystem、Graph 输入", action: "确定 speed/type 范围", writes: "tmpGraph 目标" },
      { phase: "递归放置", reads: "候选 path 与剩余 bw", action: "选择 GPU/NIC 并占用", writes: "部分 Channel" },
      { phase: "回溯", reads: "无解分支", action: "恢复带宽和位置", writes: "尝试下一候选" },
      { phase: "收敛", reads: "已找到方案与放宽顺序", action: "保存最佳可用图", writes: "ncclTopoGraph 输出" },
    ],
    invariants: [
      "每个 Channel 必须满足对应算法 pattern 的位置约束。",
      "共享物理 Link 的通道总占用不能超过当前搜索带宽预算。",
      "搜索失败时放宽约束必须保持可执行性，不能跳过路径可达和能力检查。",
    ],
  },

  "preset-postset": {
    framing: [
      "图搜索主要在节点内完成，而 communicator 可能跨多个节点。Preset 把本节点图投影为每个 Rank 的局部端点，AllGather 交换这些端点，Postset 再连接节点边界并写入最终 Channel。",
      "这是“局部图”变成“全局通信图”的关键桥梁。没有中间 AllGather，任何单个 Rank 都无法知道其他节点选了哪个入口 GPU 和出口 GPU。",
    ],
    mechanism: [
      { label: "Preset 本地投影", detail: "识别本 Rank 在 ring/tree intra 顺序的位置", actor: "topology" },
      { label: "生成 topoRanks", detail: "记录 ringRecv/Send/Prev/Next 与 tree 端点", actor: "memory" },
      { label: "Bootstrap AllGather", detail: "收齐所有 Rank 的局部端点描述", actor: "control" },
      { label: "Postset 跨节点拼接", detail: "connectRings/connectTrees 连接边界", actor: "topology" },
      { label: "写入并复制 Channel", detail: "当前 Rank 获得最终 prev/next/up/down", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Preset",
        title: "本 Rank 怎样从 intra 顺序得到端点",
        paragraphs: [
          "ncclTopoPreset 在每个 Channel 的 graph->intra 数组中找到当前 rank。若位于节点内首尾，就把相邻位置设为 -1，并把本节点 ringRecv/ringSend 记录为跨节点连接端点。",
          "Tree 同时记录节点内 up/down，以及用于节点间 tree 连接的 parent/child 端点；NVLS 还收集不重复的 head Rank。",
        ],
      },
      {
        eyebrow: "Postset",
        title: "connectRings 如何补齐跨节点边",
        paragraphs: [
          "AllGather 后，Postset 能按 node 取出每个 Channel 的 recvRank 和 sendRank。connectRings 把前一节点的 sendRank 设为本节点 recvRank 的 prev，把本节点 sendRank 连接到下一节点 recvRank。",
          "节点内 prev/next 已由 Preset 给出，跨节点边补齐后，每个 Rank 在每个 Channel 上都恰好有一个 Ring prev 和 next。",
        ],
      },
      {
        eyebrow: "Finalize graph",
        title: "Channel 数为何会复制和调整",
        paragraphs: [
          "Preset 先复制初始 Channel 的局部 Tree 状态，Postset 完成 Ring/Tree 后再把 nChannels 扩展到复制后的数量。后续 CollNet/NVLS 可能继续按能力增加或复用 Channel。",
          "最终 comm->channels[c] 保存当前 Rank 视角，rings 数组保存全局 Ring 顺序，供日志、建环和后续初始化使用。",
        ],
      },
    ],
    stateRows: [
      { phase: "局部定位", reads: "graph.intra 与当前 rank", action: "找节点内位置", writes: "局部 prev/next/up/down" },
      { phase: "端点导出", reads: "节点内首尾与 pattern", action: "填写 ncclTopoRanks", writes: "ring/tree/NVLS 端点" },
      { phase: "全员交换", reads: "本 Rank topoRanks", action: "bootstrapAllGather", writes: "allTopoRanks" },
      { phase: "全局拼接", reads: "每节点首 Rank 的端点", action: "connectRings/connectTrees", writes: "完整 ncclChannel" },
    ],
    invariants: [
      "同一 Channel 的每个 Rank 必须得到唯一且一致的 Ring prev/next。",
      "跨节点边只能连接各节点选定的入口/出口 Rank，不能随意连接本地 GPU。",
      "所有 Rank 对最终 nChannels 和 Channel 编号必须保持一致。",
    ],
  },

  "transport-overview": {
    framing: [
      "通信图只说明 Rank A 需要向 Rank B 发送；Transport 层负责把这条逻辑边变成可执行的数据通路。无论底层是 CUDA P2P、共享内存还是网络，最终都要填成设备 Primitive 能统一读取的 ncclConnInfo。",
      "连接过程被拆成 setup、元数据交换和 connect，是因为一端必须先创建本地资源并导出句柄，另一端拿到句柄后才能映射或建立网络连接。",
    ],
    mechanism: [
      { label: "标记逻辑边", detail: "Channel/Peer/Direction 写入 connect 位图", actor: "topology" },
      { label: "selectTransport", detail: "P2P → SHM → NET 顺序执行 canConnect", actor: "transport" },
      { label: "setup 本地资源", detail: "分配 Buffer、内存句柄或监听端点", actor: "memory" },
      { label: "Bootstrap 交换", detail: "把 ncclConnect 送到对端", actor: "control" },
      { label: "connect 完成映射", detail: "导入句柄、连接网络、填 ncclConnInfo", actor: "transport" },
      { label: "发布设备 Connector", detail: "Kernel 统一访问 buffs/head/tail/direct", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Demand",
        title: "先生成“需要连接谁”，再选择“怎样连接”",
        paragraphs: [
          "Ring/Tree 构建代码先把每个 Channel 上需要的 send/recv Peer 写进 connectSend/connectRecv 位图，最后再由 ncclTransportP2pSetup 批量处理这些连接需求。",
          "ncclTransportP2pSetup 扫描这些需求，为每个 Channel、Peer、方向和 connIndex 找到 ncclConnector。这样算法拓扑与底层实现保持解耦。",
        ],
      },
      {
        eyebrow: "Two phase",
        title: "setup 与 connect 为什么不能合并",
        paragraphs: [
          "setup 在本端分配资源并生成可交换描述。例如 P2P 导出 IPC/cuMem handle，SHM 创建共享段路径与 offset，NET Recv 创建 listen handle。",
          "这些描述经 Bootstrap 到达对端后，connect 才能导入内存、执行 listen/connect/accept 或建立映射。两端方向不同，所以 send 和 recv 具有不同 setup/connect 回调。",
        ],
      },
      {
        eyebrow: "Unification",
        title: "ncclConnInfo 屏蔽底层差异",
        paragraphs: [
          "Transport 私有资源留在 transportResources 中；设备侧只需要 buffs[protocol]、head、tail、connFifo、ptrExchange 和 flags 等统一字段。",
          "Primitives 因而可以按协议执行 wait/读写/推进 step，而不用知道 Buffer 来自 CUDA IPC、POSIX SHM 还是网络 staging。",
        ],
      },
    ],
    stateRows: [
      { phase: "需求生成", reads: "Channel 邻接与算法", action: "设置 connect 位图", writes: "connectSend/connectRecv" },
      { phase: "本地 setup", reads: "PeerInfo、Topo path、方向", action: "选择 Transport 并分配", writes: "ncclConnect + resources" },
      { phase: "描述交换", reads: "本地 ncclConnect", action: "Bootstrap send/recv", writes: "对端 connectInfo" },
      { phase: "完成连接", reads: "双方描述与本地资源", action: "映射/握手", writes: "connector.conn、connected=1" },
    ],
    invariants: [
      "每条需要的逻辑边必须同时具备匹配的发送和接收资源。",
      "setup 产生的描述必须在 connect 使用前可靠交换到正确 Peer。",
      "connected 只能在 ncclConnInfo 已完整可用后设置。",
    ],
  },

  "transport-structures": {
    framing: [
      "Transport 阅读困难的原因之一，是同一条边横跨多层结构：Channel 决定索引，ncclPeer 保存对端槽位，ncclConnector 保存 Host 所有权，ncclConnInfo 是 Host/GPU 共用的数据通路视图。",
      "最稳定的定位键是四元组 Channel + Peer + Direction + connIndex。算法名称不是 Connector 的身份；Ring 和 Tree 如果指向同一 Peer/方向/connIndex，可以复用同一连接。",
    ],
    mechanism: [
      { label: "ncclChannel", detail: "保存算法邻接和 Peer 表", actor: "topology" },
      { label: "ncclPeer", detail: "按 connIndex 保存 send[]/recv[]", actor: "host" },
      { label: "ncclConnector", detail: "connected、transportComm、resources", actor: "transport" },
      { label: "ncclConnInfo", detail: "协议 Buffer、计数器、direct 信息", actor: "memory" },
      { label: "ncclProxyConnection", detail: "需要 Host 进度时绑定 Proxy 回调", actor: "network" },
    ],
    walkthrough: [
      {
        eyebrow: "Indexing",
        title: "从 Channel 找到一条 Connector",
        paragraphs: [
          "comm->channels[c].peers[peer] 定位某 Channel 对某全局 Rank 的 ncclPeer；peer->send[connIndex] 和 recv[connIndex] 分别表示当前 Rank 向对端发送、从对端接收。",
          "connIndex 区分常规 P2P/collective、特殊算法或注册路径所需的连接集合。相同 Peer 但不同方向一定是两个 Connector。",
        ],
      },
      {
        eyebrow: "Ownership",
        title: "ncclConnector 与 ncclConnInfo 的职责边界",
        paragraphs: [
          "ncclConnector 是 Host 管理对象，记录 chosen transport、transportResources、proxyConn、connected 和统一 conn。它负责生命周期与连接状态。",
          "ncclConnInfo 只保留执行需要的数据地址与同步字段，并被复制到 device peer 表。Transport 私有 C++/插件对象不会直接暴露给通用 Primitive。",
        ],
      },
      {
        eyebrow: "Memory",
        title: "sendMem、recvMem 与协议 Buffer 不等于用户 Buffer",
        paragraphs: [
          "当前 ncclSendMem 保存 head、ptrExchange、redOpArgExchange 和 offsFifo；ncclRecvMem 保存 tail、connFifo 与 flush。协议数据地址则由 ncclConnInfo.buffs[LL/LL128/SIMPLE] 统一暴露。",
          "用户 sendbuff/recvbuff 保存在 Task/Work 中。只有 Direct、注册或特定 zero-copy 路径会让 Connector 直接引用用户 Buffer；普通路径先在用户 Buffer 与内部协议 Buffer 之间搬运。",
        ],
      },
    ],
    stateRows: [
      { phase: "Channel 建立", reads: "nranks、Channel 数", action: "分配 Peer 槽位", writes: "ncclPeer[]" },
      { phase: "选择连接", reads: "peer/direction/connIndex", action: "定位 ncclConnector", writes: "transportComm/resources" },
      { phase: "连接完成", reads: "Transport 映射结果", action: "填统一字段", writes: "ncclConnInfo" },
      { phase: "设备发布", reads: "Host peer/conn", action: "复制或映射设备表", writes: "devPeers[].send/recv" },
    ],
    invariants: [
      "Channel、Peer、Direction、connIndex 必须在 Host 与 Device 两侧使用相同索引语义。",
      "transportResources 由具体 Transport 管理，ncclConnInfo 只提供统一执行接口。",
      "内部协议 Buffer 与用户指定 sendbuff/recvbuff 默认不是同一块内存。",
    ],
  },

  "ring-tree-connect": {
    framing: [
      "Ring 和 Tree 的连接代码只负责把算法邻接转成方向明确的连接需求。对当前 Rank 而言，Ring 是 recv(prev) + send(next)；Tree 则同时包含向父节点和子节点的双向数据流。",
      "连接需求使用 Channel 位图聚合，同一个 Peer 在多个 Channel 上需要连接时可以一次交换多条 connectInfo，减少 Bootstrap 往返。",
    ],
    mechanism: [
      { label: "读取 Ring 邻接", detail: "channel.ring.prev / next", actor: "topology" },
      { label: "标记 recv(prev)", detail: "当前 Rank 从前驱接收", actor: "transport" },
      { label: "标记 send(next)", detail: "当前 Rank 向后继发送", actor: "transport" },
      { label: "读取 Tree 邻接", detail: "up 与 down[]", actor: "topology" },
      { label: "上下行分别标记", detail: "Reduce 与 Broadcast 都需要对应方向", actor: "transport" },
      { label: "P2pSetup 消费位图", detail: "逐 Channel/Peer 建 Connector", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Ring",
        title: "为什么只有 prev 接收、next 发送",
        paragraphs: [
          "Ring 算法把每个 Rank 放在一个有向环中。当前 Rank 的入边来自 prev，出边指向 next，因此 ncclTransportRingConnect 只需要这两个方向。",
          "AllReduce 的 reduce-scatter 和 all-gather 会在多个 step 中反复使用同一对 Connector；无需为每个 step 或每个 chunk 建新连接。",
        ],
      },
      {
        eyebrow: "Tree",
        title: "Tree 为什么看起来会调用两轮连接",
        paragraphs: [
          "Reduce 阶段的数据从 children 向 parent 汇聚，Broadcast 阶段又从 parent 向 children 扩散。为了让同一 Tree 支持双向阶段，需要为 up/down Peer 生成匹配 send/recv。",
          "ncclTransportTreeConnect 按 up 和 down[] 构造需求；多个 child 受 NCCL_MAX_TREE_ARITY 限制，并跳过 -1 空槽位。",
        ],
      },
      {
        eyebrow: "Aggregation",
        title: "Channel 位图如何减少控制开销",
        paragraphs: [
          "connectSend[peer] 和 connectRecv[peer] 的 bit c 表示 Channel c 需要该方向。Generic 层先收集所有 Channel，再由 ncclTransportP2pSetup 按 Peer 批量 setup 和交换。",
          "位图只是未完成需求，不是连接对象本身。成功连接后相应位被清理，connector.connected 防止重复建立。",
        ],
      },
    ],
    stateRows: [
      { phase: "Ring 需求", reads: "ring.prev/next", action: "设置方向位", writes: "recv(prev)、send(next)" },
      { phase: "Tree 需求", reads: "tree.up/down[]", action: "设置上下行位", writes: "parent/children 双向需求" },
      { phase: "批量处理", reads: "Peer 对应 Channel 位图", action: "遍历 setup/connect", writes: "多个 Connector" },
      { phase: "完成", reads: "connector.connected", action: "清除已满足位", writes: "空需求位图" },
    ],
    invariants: [
      "Ring 每个有效 Channel 必须恰有一个前驱接收和一个后继发送。",
      "Tree 的每条父子边需要满足算法上下行阶段所需的两个方向。",
      "同一 Connector 不应因多个算法引用而被重复分配。",
    ],
  },

  "transport-selection": {
    framing: [
      "selectTransport 不是性能模型搜索，而是按 ncclTransports 数组的固定优先级执行 canConnect。第一个返回“可用”的实现被选中，随后立即进入 setup。",
      "必须区分两个结果：canConnect 的 ncclResult_t 表示检查过程是否成功，输出参数 *ret 才表示该 Transport 是否适合这对 Peer。",
    ],
    mechanism: [
      { label: "P2P canConnect", detail: "同进程/IPC/cuMem、拓扑与 CUDA 能力", actor: "gpu" },
      { label: "SHM canConnect", detail: "同主机共享内存命名空间与策略", actor: "memory" },
      { label: "NET canConnect", detail: "兜底或网络更优路径", actor: "network" },
      { label: "保存 transportComm", detail: "绑定 send/recv 回调表", actor: "transport" },
      { label: "调用 setup", detail: "失败直接返回错误，不再尝试下一项", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Order",
        title: "优先级是策略的一部分",
        paragraphs: [
          "当前普通点对点选择按 P2P、SHM、NET 顺序。P2P/SHM 的 canConnect 内部会调用拓扑策略；若 ncclTopoCheckNet 判断网络更优，它们可以主动返回不可用，让 NET 获胜。",
          "CollNet Transport 虽存在于数组中，但其普通 p2p canConnect 固定不参与，它通过专用算法初始化入口建立。",
        ],
      },
      {
        eyebrow: "Contract",
        title: "canConnect 与 setup 的失败语义不同",
        paragraphs: [
          "canConnect 返回 ncclSuccess 且 *ret=0 是正常候选淘汰，selectTransport 会继续看下一个实现。若函数返回错误，则说明检查本身失败，流程终止。",
          "某实现 *ret=1 后，setup 若因分配、IPC 或插件错误失败，不会自动回退。此时已经选择并可能创建了部分资源，静默换 Transport 会破坏两端一致性与错误语义。",
        ],
      },
      {
        eyebrow: "Direction",
        title: "发送端和接收端分别选择回调",
        paragraphs: [
          "每个 ncclTransport 提供 send 与 recv 的 ncclTransportComm，两者的 setup/connect/proxySetup/proxyProgress 可以不同。selectTransport 按 direction 绑定正确回调表。",
          "两端通常会基于相同 PeerInfo/Topology 得到兼容选择，但最终仍通过 connectInfo 交换确认和建立资源。",
        ],
      },
    ],
    stateRows: [
      { phase: "候选 P2P", reads: "PeerInfo、GPU path、配置", action: "p2pCanConnect", writes: "*ret" },
      { phase: "候选 SHM", reads: "host/shm 身份与 Net 优先策略", action: "shmCanConnect", writes: "*ret" },
      { phase: "候选 NET", reads: "网络设备与插件能力", action: "net canConnect", writes: "*ret" },
      { phase: "选中", reads: "首个 *ret=1", action: "绑定回调并 setup", writes: "connector.transportComm/resources" },
    ],
    invariants: [
      "候选淘汰必须用 *ret=0 表达，检查错误必须通过返回值传播。",
      "两端必须选择能够通过交换描述兼容建立的 Transport。",
      "setup 失败不等价于 canConnect=false，不能无条件回退。",
    ],
  },

  "p2p-transport": {
    framing: [
      "P2P Transport 的核心是让一张 GPU 能直接访问另一端为 Connector 准备的内存。映射方式可能是同进程直接指针、CUDA IPC handle 或 cuMem 可分享句柄。",
      "P2P write 和 P2P read 决定 SIMPLE Buffer 放在哪一端、由谁主动访问；控制结构 sendMem/recvMem 的创建位置也因此必须结合方向阅读。",
    ],
    mechanism: [
      { label: "p2pCanConnect", detail: "检查 CUDA P2P、路径、进程和 cuMem", actor: "gpu" },
      { label: "send/recv setup", detail: "创建 sendMem、recvMem 与协议 Buffer", actor: "memory" },
      { label: "导出 handle", detail: "DIRECT、IPC 或 CUMEM 描述写入 ncclConnect", actor: "memory" },
      { label: "Bootstrap 交换", detail: "对端获得映射所需描述", actor: "control" },
      { label: "p2pMap", detail: "直接引用或导入远端分配", actor: "gpu" },
      { label: "设备 load/store", detail: "Primitive 直接推进数据与 head/tail", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Allocation",
        title: "发送侧与接收侧分别创建什么",
        paragraphs: [
          "send setup 创建包含发送侧同步字段的 ncclSendMem；recv setup 创建 ncclRecvMem，并在普通 P2P write 模式为 LL、LL128、SIMPLE 分配接收侧协议 Buffer。",
          "P2P read 只适用于满足条件的 SIMPLE 路径：SIMPLE Buffer 改放在发送侧，接收 GPU 从远端读取。不能把“send connector”简单理解为所有 Buffer 都在发送端。",
        ],
      },
      {
        eyebrow: "Mapping",
        title: "DIRECT、IPC 与 CUMEM 的差别",
        paragraphs: [
          "同进程 GPU 之间可以交换进程内可用的直接信息；跨进程传统路径通过 cudaIpcGetMemHandle/cudaIpcOpenMemHandle；cuMem 路径导出更细粒度、可跨 Fabric 管理的可分享 handle。",
          "connectInfo 保存类型、handle 和 offset。p2pMap 导入后得到本进程设备可见地址，并据此填 conn.buffs、head、tail 和 direct 指针。",
        ],
      },
      {
        eyebrow: "Progress",
        title: "为什么 P2P 通常不需要数据 Proxy",
        paragraphs: [
          "连接与资源管理阶段仍可能调用 Proxy 端 setup，因为内存分配和句柄拥有者可能位于另一进程。完成映射后，数据传输本身由 GPU Kernel 对远端映射执行 load/store。",
          "因此“P2P 使用 Proxy”要精确区分控制面代理和数据进度代理。默认 P2P 连接并不像 NET 那样需要 Host 持续调用 isend/test。",
        ],
      },
    ],
    stateRows: [
      { phase: "可用性", reads: "GPU path、进程关系、CUDA/cuMem", action: "p2pCanConnect", writes: "p2p/read/intermediate" },
      { phase: "本地分配", reads: "方向、read 模式、buffSizes", action: "创建 control/buffer 内存", writes: "p2pResources + handle" },
      { phase: "远端映射", reads: "对端 handle/type/offset", action: "p2pMap", writes: "本进程设备地址" },
      { phase: "执行", reads: "ncclConnInfo", action: "GPU 读写并推进 step", writes: "远端 Buffer 与 head/tail" },
    ],
    invariants: [
      "Buffer 所有者、导出 handle 的进程和释放者必须一致。",
      "P2P read/write 两端必须对 SIMPLE Buffer 的放置与访问方向形成同一约定。",
      "导入映射的生命周期必须覆盖所有使用该 Connector 的 GPU 工作。",
    ],
  },

  "shm-transport": {
    framing: [
      "SHM Transport 服务同一主机但无法或不应使用 GPU P2P 的 Rank。它把 Host 共享内存作为两进程都能映射的控制区和协议 staging Buffer。",
      "数据路径通常是发送 GPU 写入 Host SHM、接收 GPU 再从 SHM 读走。是否使用 CUDA Host 注册或 cuMem host allocation 取决于平台路径，但对 Primitive 暴露的仍是统一 conn.buffs。",
    ],
    mechanism: [
      { label: "shmCanConnect", detail: "确认同 host、共享 shmDev 且网络不更优", actor: "host" },
      { label: "创建共享段", detail: "一端分配文件/共享句柄与 offset", actor: "memory" },
      { label: "交换 shmConnectInfo", detail: "路径、size、offset 经 Bootstrap 发送", actor: "control" },
      { label: "双方 mmap/register", detail: "映射 Host 地址并获得 device pointer", actor: "memory" },
      { label: "GPU 经 Host Buffer 流水", detail: "head/tail 控制生产消费", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Eligibility",
        title: "同机为什么不一定使用 SHM",
        paragraphs: [
          "shmCanConnect 先比较 hostHash 和 shmDev，确保两 Rank 能看到同一共享内存命名空间。容器隔离可能让同一物理主机上的进程无法共享同一个 SHM 文件。",
          "若 P2P 已可用，SHM 不会被轮到；若拓扑判断 NET 在特定路径上更优，SHM 也会主动让位。",
        ],
      },
      {
        eyebrow: "Layout",
        title: "共享段如何同时容纳控制和数据",
        paragraphs: [
          "setup 计算 sendMem/recvMem 与各协议 Buffer 的总布局，把 offset 和共享段标识写入 ncclConnect。接收端和发送端分别映射自己需要的区域。",
          "映射后的 Host memory 还要获得 GPU 可访问地址，通常通过 CUDA host registration/mapping。conn 中保存的是设备地址，不是仅 CPU 可解引用的 mmap 指针。",
        ],
      },
      {
        eyebrow: "Pipeline",
        title: "SHM 数据为何需要两次 GPU↔Host 访问",
        paragraphs: [
          "发送 Primitive 等待空闲 step 后把数据写入 SHM Buffer，并更新 tail/size；接收 Primitive 等待数据就绪，再从 SHM 读入目标或参与归约，最后推进 head。",
          "它避免了网络协议栈，但带宽受 GPU 到 Host memory 的 PCIe/CPU 路径限制，因此通常是 P2P 不可用后的同机方案。",
        ],
      },
    ],
    stateRows: [
      { phase: "选择", reads: "hostHash、shmDev、TopoCheckNet", action: "shmCanConnect", writes: "是否可用" },
      { phase: "创建", reads: "协议 buffSizes 与控制结构", action: "分配共享段", writes: "shmConnectInfo/offset" },
      { phase: "映射", reads: "对端共享段描述", action: "mmap + CUDA 映射", writes: "Host/device pointers" },
      { phase: "执行", reads: "head/tail 与 SHM buffs", action: "GPU producer/consumer", writes: "共享 step 状态" },
    ],
    invariants: [
      "两端必须处于可共享同一 SHM 对象的命名空间。",
      "共享段 offset 和协议 Buffer 布局在两端解释必须一致。",
      "最后一个映射释放前，共享段不能被提前删除。",
    ],
  },

  "net-transport": {
    framing: [
      "NET Transport 把 GPU Kernel 的 step 流水与网络插件的异步 request 模型连接起来。GPU 只生产或消费协议 Buffer，Host Proxy 负责调用 listen/connect/accept、isend/irecv/iflush/test。",
      "GDR 决定网络插件能否直接访问 GPU Buffer；非 GDR 路径使用 Host staging。PXN 又可能让另一 GPU 所属 Proxy 代表当前 Rank 访问 NIC。",
    ],
    mechanism: [
      { label: "选择 NIC 与 Proxy", detail: "Topo path、GDR、PXN、rail 策略", actor: "topology" },
      { label: "Recv listen", detail: "网络插件生成 listenComm 与 handle", actor: "network" },
      { label: "交换 handle", detail: "Bootstrap 把监听信息送到 Send", actor: "control" },
      { label: "connect/accept", detail: "建立 sendComm/recvComm 并注册内存", actor: "network" },
      { label: "填 connFifo/Buffer", detail: "GPU 与 Proxy 共享 step 状态", actor: "memory" },
      { label: "Proxy 异步推进", detail: "isend/irecv/test/flush 循环", actor: "network" },
    ],
    walkthrough: [
      {
        eyebrow: "Connection",
        title: "为什么接收端先 listen",
        paragraphs: [
          "recv setup 选择 netDev 后调用插件 listen，得到可序列化 handle；handle 经 Bootstrap 给发送端。send connect 使用 handle 建 sendComm，接收 Proxy 再 accept 得 recvComm。",
          "连接 API 可能返回尚未完成，Proxy connect 路径会继续轮询，直到插件通信对象可用，再完成内存注册和 ncclConnInfo 发布。",
        ],
      },
      {
        eyebrow: "Buffers",
        title: "GDR 与 Host staging 改变 Buffer 所在位置",
        paragraphs: [
          "GDR 路径允许 net plugin 注册并直接 DMA GPU memory；非 GDR 路径把协议 Buffer 放在 Host memory，由 GPU 和 NIC 分别访问这块 staging。",
          "SIMPLE、LL、LL128 的 Buffer 布局和注册 handle 分开保存。发送和接收方向还可能因 flush、direct NIC 等能力使用不同控制字段。",
        ],
      },
      {
        eyebrow: "Progress",
        title: "Proxy 如何与 GPU 对齐同一个 step",
        paragraphs: [
          "GPU 与 Proxy 通过 connFifo[slot].size/offset、head、tail 表示槽位所有权和 Slice 状态。Send Proxy 看到可发送 step 后调用 isend；Recv Proxy 先 irecv，完成后必要时 iflush，再发布 tail 让 GPU 消费。",
          "网络 request 是异步对象，test 可能多次返回未完成。因此 Proxy 持续维护 posted、transmitted、done 三个单调计数。",
        ],
      },
    ],
    stateRows: [
      { phase: "路径选择", reads: "GPU-NIC path、GDR/PXN、net properties", action: "选择 netDev/proxyRank", writes: "sendNetResources/recvNetResources 策略" },
      { phase: "握手", reads: "listen handle", action: "connect/accept", writes: "sendComm/recvComm" },
      { phase: "注册", reads: "协议 Buffer 地址与类型", action: "regMr/regMrDmaBuf", writes: "mhandles" },
      { phase: "运行", reads: "GPU FIFO 与网络 request", action: "progress state machine", writes: "posted/transmitted/done、head/tail" },
    ],
    invariants: [
      "sendComm 与 recvComm 必须来自同一插件设备和兼容的 listen handle。",
      "网络 DMA 访问的 Buffer 必须在 request 完成前保持注册和存活。",
      "Proxy 只能在 GPU/网络对应 step 状态满足时推进计数。",
    ],
  },

  "special-connect": {
    framing: [
      "CollNet 和 NVLS 不只是普通 Peer 边换一种 Transport；它们需要算法专属资源、虚拟 Peer 或 multicast 语义，因此走独立初始化入口。Runtime Connect 则是连接时机优化，不是新的数据传输类型。",
      "把这三者放在一起学习的重点，是区分“特殊连接拓扑”和“延迟创建普通 Connector”。",
    ],
    mechanism: [
      { label: "算法能力检查", detail: "CollNet plugin、NVLS multicast、cuMem", actor: "topology" },
      { label: "构造专属 Channel", detail: "Head、虚拟 Peer、multicast/unicast 资源", actor: "transport" },
      { label: "专用 setup", detail: "ncclCollNetSetup / ncclNvlsSetup", actor: "network" },
      { label: "普通连接可延迟", detail: "runtimeConn 跳过暂未使用的算法边", actor: "control" },
      { label: "首次 Task 触发 preconnect", detail: "GroupEnd 补建需要的 Connector", actor: "host" },
    ],
    walkthrough: [
      {
        eyebrow: "CollNet",
        title: "为什么 CollNet 不参与普通 selectTransport",
        paragraphs: [
          "CollNet 依赖网络插件提供集合 offload，并围绕 head Rank 和虚拟 root Peer 建立连接。其普通 canConnect 返回 false，避免被误选为任意 Rank-to-Rank 通路。",
          "ncclCollNetSetup 根据 CollNet Chain/Direct 图和 Channel 专门调用插件 reduceSupport、listen/connect 等接口，并填充专用 Connector。",
        ],
      },
      {
        eyebrow: "NVLS",
        title: "NVLS 连接的是 multicast 资源",
        paragraphs: [
          "NVLS 使用 NVLink SHARP/NVSwitch multicast 能力，把多个 GPU 映射到共同 multicast 地址，同时保留 unicast 路径。它的资源单位和访问语义不同于普通 P2P Peer。",
          "ncclNvlsSetup 创建或共享 multicast object、绑定设备内存并把相应地址放入 Channel 的 NVLS 结构。",
        ],
      },
      {
        eyebrow: "Runtime",
        title: "Runtime Connect 延迟了哪一段",
        paragraphs: [
          "支持 cuMem 时，初始化可只建立当前必需连接，并用 initAlgoChannels/runtimeConn 记录哪些算法通道尚未准备。这样减少未使用算法的启动成本。",
          "ncclPrepareTasks 识别本 Group 实际选择的算法或 P2P Peer，Group 预连接 Job 再调用相同 Transport setup/connect 主线。已完成的 Bootstrap、拓扑和 Channel 不会重做。",
        ],
      },
    ],
    stateRows: [
      { phase: "能力初始化", reads: "插件/硬件/cuMem/图", action: "启用或禁用高级路径", writes: "collNetSupport/nvlsSupport/runtimeConn" },
      { phase: "专属连接", reads: "算法 Channel/Head", action: "CollNet/NVLS setup", writes: "专用 resources/Connector" },
      { phase: "延迟标记", reads: "initAlgoChannels", action: "跳过非必需普通边", writes: "未连接状态" },
      { phase: "首次使用", reads: "Task 实际算法/Peer", action: "preconnect", writes: "普通 Connector.connected" },
    ],
    invariants: [
      "CollNet/NVLS 只能在专属能力和图都有效时启用。",
      "Runtime Connect 不能让 Kernel 在 Connector 未完成时提前发射。",
      "延迟连接必须复用初始化阶段已经一致的 Rank、Channel 和拓扑信息。",
    ],
  },

  "transport-reading": {
    framing: [
      "精读 Transport 最有效的方式，是固定一条具体边并贯穿它的完整生命周期。例如选择 Channel 0、当前 Rank 的 ring.next、send[0]，然后只跟踪它从需求位到 free 的变化。",
      "横向比较 P2P/SHM/NET 时，应保持这条逻辑边不变，只替换 Transport 分支；这样底层差异不会被 Channel、方向或算法差异混在一起。",
    ],
    mechanism: [
      { label: "选择样例边", detail: "channel=0、peer=ring.next、send、connIndex=0", actor: "topology" },
      { label: "追需求产生", detail: "generic.cc 设置 connectSend bit", actor: "host" },
      { label: "追选择与 setup", detail: "transport.cc → 具体 transport/*.cc", actor: "transport" },
      { label: "追 ncclConnInfo 发布", detail: "Buffer/head/tail/direct 进入 devPeers", actor: "gpu" },
      { label: "追运行和释放", detail: "Primitive/Proxy 使用 → freeChannel", actor: "memory" },
    ],
    walkthrough: [
      {
        eyebrow: "Trace",
        title: "单边追踪应该记录哪些字段",
        paragraphs: [
          "记录 c、peer、direction、connIndex 后，观察 connector.connected、transportComm、transportResources 和 conn 在每个函数前后的值。不要只记函数名。",
          "setup 后重点看本端创建了什么和 ncclConnect 带出了什么；connect 后重点看导入了什么以及 conn.buffs/head/tail 指向哪一侧内存。",
        ],
      },
      {
        eyebrow: "Compare",
        title: "P2P、SHM、NET 的共同骨架与差异",
        paragraphs: [
          "共同骨架是 canConnect → setup → exchange → connect → device publish → free。P2P 交换 GPU handle，SHM 交换共享段描述，NET 交换 listen handle 并建立插件 comm。",
          "运行期差异更大：P2P/SHM 主要由 GPU 直接推进，NET 需要 Proxy 把 GPU step 状态翻译为网络 request。",
        ],
      },
      {
        eyebrow: "Ownership",
        title: "每次都问“谁拥有这块资源”",
        paragraphs: [
          "内部 Buffer 可能由 send setup、recv setup 或 Proxy 进程分配；映射者不一定是拥有者。IPC/cuMem/SHM/net mr 的释放函数也不同。",
          "最后沿 freeChannel 找到 transportComm->free，并确认 ProxyConnection 与共享网络资源的引用计数。资源所有权理清后，Transport 代码会明显收敛。",
        ],
      },
    ],
    stateRows: [
      { phase: "需求", reads: "算法邻接", action: "固定一条边并标位", writes: "连接键" },
      { phase: "创建", reads: "连接键与策略", action: "select/setup", writes: "本地资源与描述" },
      { phase: "映射", reads: "对端描述", action: "connect", writes: "ncclConnInfo" },
      { phase: "执行/释放", reads: "Primitive/Proxy 引用", action: "完成工作后 free", writes: "资源生命周期闭环" },
    ],
    invariants: [
      "比较不同 Transport 时必须固定相同的 Channel、Peer、方向和 connIndex。",
      "每个地址都要能回答分配者、映射者、使用者和释放者。",
      "Host Connector 与设备 ncclConnInfo 的字段映射应能逐项解释。",
    ],
  },

  "api-to-task": {
    framing: [
      "公开集合通信 API 只负责表达用户意图。它把用户传入的 sendbuff、recvbuff、count、datatype、op、root、comm 和 stream 组装为 ncclInfo，再由 enqueue 路径保存成 Planner Task。",
      "这里的 sendbuff/recvbuff 就是用户地址；Connector 中的协议 Buffer 是后续 Transport 初始化的内部资源。把两者混淆，会看不懂 Kernel 为什么还要在用户 Buffer 与 conn.buffs 之间搬运。",
    ],
    mechanism: [
      { label: "ncclAllReduce", detail: "接收用户 Buffer、count、op、comm、stream", actor: "api" },
      { label: "构造 ncclInfo", detail: "统一不同 collective 的调用语义", actor: "host" },
      { label: "ncclEnqueueCheck", detail: "校验 comm、datatype、count 与异步状态", actor: "control" },
      { label: "生成 ncclTaskColl", detail: "保存用户地址和尚待选择的执行参数", actor: "memory" },
      { label: "进入 Planner 队列", detail: "等待最外层 GroupEnd 统一处理", actor: "host" },
    ],
    walkthrough: [
      {
        eyebrow: "API",
        title: "collectives.cc 为什么大多很薄",
        paragraphs: [
          "ncclAllReduce 等 API 主要填 ncclInfo 的 func、opName、sendbuff、recvbuff、count、datatype、op、root、comm 和 stream，然后调用 ncclEnqueueCheck。不同 collective 在这里被规整为同一种 enqueue 输入。",
          "API 层不会在此处决定 Ring/Tree、LL/SIMPLE 或 Channel 数；这些依赖消息大小、拓扑和 Planner 上下文，必须稍后计算。",
        ],
      },
      {
        eyebrow: "Validation",
        title: "ncclEnqueueCheck 同时建立隐式 Group 边界",
        paragraphs: [
          "函数先检查 communicator 状态和参数，再调用 ncclGroupStartInternal，把单个 API 也包装进统一 Group 机制；末尾 ncclGroupEndInternal 在深度回到零时触发实际处理。",
          "因此无显式 ncclGroupStart 的单次调用，也会走与 Group 相同的 Task/Plan/Launch 主线。",
        ],
      },
      {
        eyebrow: "Task",
        title: "Task 保存语义，暂不绑定最终执行形态",
        paragraphs: [
          "ncclTaskColl 记录用户地址、count、datatype、reduction op、root、stream 和流量估算等。算法、协议、nWarps、nChannels、chunkSize 等字段可在 ncclPrepareTasks/ncclGetAlgoInfo 中补齐。",
          "Task 是 Host Planner 对一次用户操作的表示；设备 Kernel 不直接读取 Task，而是读取后续编码出的 ncclDevWorkColl。",
        ],
      },
    ],
    stateRows: [
      { phase: "API 输入", reads: "用户参数", action: "构造 ncclInfo", writes: "统一操作描述" },
      { phase: "检查", reads: "comm 状态与操作语义", action: "ncclEnqueueCheck", writes: "错误或可入队结果" },
      { phase: "任务化", reads: "ncclInfo", action: "复制长期所需字段", writes: "ncclTaskColl/P2p" },
      { phase: "排队", reads: "当前 Group/stream", action: "追加 Planner 队列", writes: "nTasks 与 collTaskQueue/p2pTaskQueue" },
    ],
    invariants: [
      "Task 中用户 Buffer 地址必须在对应 GPU 工作完成前保持有效。",
      "所有 Rank 对同一 collective 的 count、datatype、op 和调用顺序必须兼容。",
      "Task 是规划输入，不能把它等同于某个 CUDA block 或 Work Batch。",
    ],
  },

  "group-semantics": {
    framing: [
      "Group 是线程局部的提交事务：GroupStart 增加嵌套深度，期间 API 只积累任务；只有最外层 GroupEnd 让深度回到零，才统一预连接、规划和发射。",
      "它解决的不只是性能批处理，还解决单线程管理多 GPU 时的并发握手问题。多个 Rank 的初始化或通信必须同时向前推进，不能让第一个调用阻塞到第二个永远没有机会提交。",
    ],
    mechanism: [
      { label: "GroupStart", detail: "thread_local ncclGroupDepth++", actor: "api" },
      { label: "多个 NCCL API", detail: "Task 按 comm/类型加入线程局部队列", actor: "host" },
      { label: "嵌套 GroupEnd", detail: "depth>0 时只退出一层，不提交", actor: "control" },
      { label: "最外层 GroupEnd", detail: "depth=0，封装 ncclGroupJob", actor: "host" },
      { label: "groupLaunch", detail: "预连接、准备 Task、同步 Launch", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Nesting",
        title: "嵌套深度定义真正提交边界",
        paragraphs: [
          "ncclGroupDepth 是 thread_local，意味着不同 Host 线程有各自的 Group。ncclGroupStartInternal 只增加深度；ncclGroupEndInternal 先减少深度，非零时直接返回。",
          "NCCL API 内部也会建立隐式 Group，所以显式 Group 与单调用最终汇入同一执行路径。",
        ],
      },
      {
        eyebrow: "Aggregation",
        title: "Group 内按 communicator 和任务类型组织",
        paragraphs: [
          "Task 入队时，comm 会链接到 thread-local groupCommHead[type]。同一 comm 只需加入一次链表，但可以积累多个 collective、P2P、注册或内存管理任务。",
          "最外层 GroupEnd 把这些头指针和 asyncJobs 转移到 ncclGroupJob，使阻塞和 nonblocking 模式都可使用同一组工作。",
        ],
      },
      {
        eyebrow: "Correctness",
        title: "多 GPU 单线程为什么需要 Group",
        paragraphs: [
          "如果一个线程逐个为多个本地 Rank 调用可能握手的操作，第一个调用可能等待其他 Rank，而线程尚未提交后面的 Rank。Group 先收齐本线程操作，再让它们并行准备和协调发射。",
          "Group 不保证任意错误的跨 Rank 调用顺序都能工作；所有参与者仍必须对集合操作序列一致。",
        ],
      },
    ],
    stateRows: [
      { phase: "进入", reads: "thread_local depth", action: "depth++", writes: "打开/嵌套 Group" },
      { phase: "积累", reads: "API ncclInfo", action: "Task 入队并链接 comm", writes: "group heads + planner queues" },
      { phase: "内层结束", reads: "depth>1", action: "depth--", writes: "仍保持积累状态" },
      { phase: "外层结束", reads: "depth==1", action: "转移状态并 groupLaunch", writes: "Plan、Kernel、asyncResult" },
    ],
    invariants: [
      "只有最外层 GroupEnd 能消费 thread-local Group 状态。",
      "同一 Group 内混用捕获与非捕获 communicator 会被拒绝。",
      "Group 结束后线程局部队列必须重置，错误也必须传播到相关 comm。",
    ],
  },

  "group-jobs": {
    framing: [
      "GroupEnd 不会直接跳到 cudaLaunchKernel。groupLaunch 先执行普通异步 Job、按需 P2P preconnect、对各 comm 运行 ncclPrepareTasks，并在需要时建立算法通道连接。",
      "Job 抽象让多个 communicator 的准备工作可以并行，同时把函数、撤销、析构、abortFlag 和完成状态统一管理。",
    ],
    mechanism: [
      { label: "封装 ncclGroupJob", detail: "接管 comm heads、preconnect heads、asyncJobs", actor: "host" },
      { label: "启动已有 asyncJobs", detail: "初始化/注册等工作并行完成", actor: "control" },
      { label: "P2P preconnect", detail: "补建 Task 指向的未连接 Peer", actor: "transport" },
      { label: "ncclPrepareTasks", detail: "选算法并判断专属通道是否需连接", actor: "host" },
      { label: "doLaunches", detail: "同一 intra clique 协调 Plan 轮次", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Job model",
        title: "ncclAsyncJob 保存执行与回滚契约",
        paragraphs: [
          "每个 Job 包含 func、undo、destructor、state、abortFlag 等字段。asyncJobLaunch 可以让非主 Job 在线程中运行，主线程再统一 join 并检查结果。",
          "初始化、preconnect、对称内存注册等工作因此能复用同一种错误传播机制。",
        ],
      },
      {
        eyebrow: "Preconnect",
        title: "连接必须早于使用它的 Plan",
        paragraphs: [
          "P2P Task 入队时会标记目标 Peer/Channel 是否需要连接，并把 comm 放入 groupCommPreconnectHead。groupLaunch 创建 ncclPreconnectJob，调用 ncclP2PPreconnectFunc。",
          "collective 的 Runtime Connect 在 ncclPrepareTasks 选定算法后才能知道需要哪组算法 Channel，所以由 ncclPrepareTasksAndCollPreconnect 再建立。",
        ],
      },
      {
        eyebrow: "Clique",
        title: "doLaunches 为什么按 intraComm0 分组",
        paragraphs: [
          "同一进程内共享全局实体的 communicator 形成 clique，需要在 Group launch mode 下通过 intra barrier 协调每轮是否还有 Plan，避免某设备提前离开。",
          "每轮每个 comm 最多取一个 unlaunched plan；全部无剩余后再统一 ncclLaunchFinish。",
        ],
      },
    ],
    stateRows: [
      { phase: "Job 转移", reads: "thread-local group state", action: "装入 ncclGroupJob", writes: "独立执行上下文" },
      { phase: "异步准备", reads: "asyncJobs/preconnect lists", action: "并行执行并 join", writes: "资源就绪或错误" },
      { phase: "Task 准备", reads: "Planner Task", action: "算法选择/注册/连接需求", writes: "Task 执行参数" },
      { phase: "协调发射", reads: "各 comm planQueue", action: "按 clique 轮次 Launch", writes: "GPU/Proxy 工作" },
    ],
    invariants: [
      "任何 Plan 发射前，其需要的 Connector 和注册资源必须就绪。",
      "Job 错误必须中止后续 Launch，并触发已建立工作的清理。",
      "clique 中的 communicator 必须对 Launch 轮次形成一致进度。",
    ],
  },

  "planner-structures": {
    framing: [
      "ncclKernelPlanner 是 Group 周期内的 Host 调度器；ncclKernelPlan 是一次具体发射的封装。Task 可以很多，Plan 受 Work 参数空间、FIFO 容量、捕获模式和任务类型限制而被切成一个或多个。",
      "Plan 不只持有 GPU Work。它还保存 ProxyOp、Stream 依赖、注册引用、reclaimer 和 Kernel 参数，因此是一次发射的资源所有权边界。",
    ],
    mechanism: [
      { label: "Planner Task queues", detail: "coll/p2p/bcast/rma/symmetric 等待调度", actor: "host" },
      { label: "wipPlan", detail: "当前正在填充的临时 Plan 聚合状态", actor: "memory" },
      { label: "ncclKernelPlan", detail: "work storage、channelMask、threadPerBlock", actor: "gpu" },
      { label: "proxyOpQueue", detail: "与 GPU Work 对应的 Host 进度计划", actor: "network" },
      { label: "planQueue/unlaunched", detail: "由 doLaunches 分轮消费", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Planner",
        title: "Planner 保存跨 API 的待规划状态",
        paragraphs: [
          "planner 中的 Task 队列、stream 列表、capturingGraph、nTasks 计数和 memory stack 在 Group 内不断累积。ncclPrepareTasks 先统一分析，ncclLaunchPrepare 再消费。",
          "collective 必须先于 P2P 被排入 Plan，因为 collective 的预算切分要求所有 Rank 得出相同切点；P2P 是局部任务，提前排可能导致不同 Rank 分歧。",
        ],
      },
      {
        eyebrow: "Plan",
        title: "Plan 为什么可能有多个",
        paragraphs: [
          "非持久模式的 outArgsBytes 通常受 workFifoBytes/2 预算限制，单个 Plan 放不下全部 Work 时就继续创建下一个。P2P epoch 和特殊任务类型也会形成边界。",
          "每个 Plan 计算 channelMask、threadPerBlock、kernelFn、workStorageType 和参数地址，并将自己放入 planQueue。",
        ],
      },
      {
        eyebrow: "Lifetime",
        title: "reclaimer 把资源释放推迟到正确时点",
        paragraphs: [
          "普通 Plan 在 Host callback/event 确认发射相关工作完成后回收到 memPool。持久 Plan 则绑定 CUDA Graph 生命周期，由 graph destructor 释放。",
          "Plan 持有的注册 handle、ProxyOp 和 Work 存储不能在 API 返回时一概释放，因为 GPU/Graph 可能尚未消费。",
        ],
      },
    ],
    stateRows: [
      { phase: "积累 Task", reads: "ncclInfo/stream", action: "加入 Planner 队列", writes: "nTasks 与 stream list" },
      { phase: "创建 Plan", reads: "capture 状态与任务类型", action: "分配/初始化", writes: "wip ncclKernelPlan" },
      { phase: "填充 Plan", reads: "预算与 Task", action: "schedule + add batch", writes: "Work/Proxy/channelMask" },
      { phase: "排队与回收", reads: "完成 Plan", action: "planQueue → launch → reclaimer", writes: "资源生命周期闭环" },
    ],
    invariants: [
      "同一 Plan 内 Work 参数总量不得超过其存储预算。",
      "各 Rank 的 collective Plan 切分必须一致。",
      "Plan 的存储和注册资源必须活到最后一次 GPU/Graph 使用结束。",
    ],
  },

  "schedule-work": {
    framing: [
      "scheduleCollTasksToPlan 把一个高层 collective Task 按 Channel 分解为设备 Work，并用 ncclDevWorkBatch 描述每个 Channel 上应执行的连续 Work 区间。",
      "CUDA grid 的 blockIdx 映射到 plan->channelMask 中的活动 Channel；一个 block 可以循环处理多个 Work Batch，而不是“一次 Task 等于一个 block”。",
    ],
    mechanism: [
      { label: "读取 Task 参数", detail: "algo/proto/nChannels/nWarps/chunkSize", actor: "host" },
      { label: "选择 Channel 范围", detail: "按流量和预算设置 channelLo/Hi", actor: "topology" },
      { label: "编码 ncclDevWorkColl", detail: "用户 Buffer、count、root、CBD 参数", actor: "memory" },
      { label: "ncclAddWorkBatchToPlan", detail: "按 Channel/类型/devFuncId 聚合批次", actor: "gpu" },
      { label: "finishPlan", detail: "确定 work storage、kernelFn 与 channelMask", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Work",
        title: "ncclDevWorkColl 保存 Kernel 真正需要的字段",
        paragraphs: [
          "Host Task 中丰富的规划字段会被压缩成设备结构：sendbuff/recvbuff、count、root、redOp 参数、channelLo/Hi、chunk/slice 相关 CBD 编码和注册句柄。",
          "设备代码不再查询环境变量或性能表；算法和协议已通过 devFuncId/kernelFn 固化到分发路径。",
        ],
      },
      {
        eyebrow: "Batch",
        title: "为什么需要 Work Batch",
        paragraphs: [
          "同一 Channel 上连续、同 workType 和兼容 devFuncId 的 Work 可以由一个 ncclDevWorkBatch 指向，Batch 记录 nextJump、workType、funcId、offset 等解码信息。",
          "这样一个常驻式通用 Kernel block 能从 Work 存储中顺序取任务，减少每个小操作单独发 Kernel 的成本。",
        ],
      },
      {
        eyebrow: "Channel mask",
        title: "Channel 与 CUDA grid 如何对齐",
        paragraphs: [
          "Plan 只为实际有 Work 的 Channel 设置 channelMask。Launch 时 nChannels=countOneBits(mask)，设备入口再把紧凑 blockIdx 映射回真实 Channel id。",
          "每个 Work 还可用 channelLo/channelHi 控制它在哪些 Channel 上生效，因此 Plan 全局 mask 与 Work 局部范围是两层约束。",
        ],
      },
    ],
    stateRows: [
      { phase: "Task 取出", reads: "Planner coll queue", action: "检查预算与聚合", writes: "当前聚合 Task" },
      { phase: "Work 编码", reads: "最终算法参数与用户地址", action: "填 ncclDevWorkColl", writes: "workNode" },
      { phase: "Batch 聚合", reads: "Channel/workType/funcId", action: "ncclAddWorkBatchToPlan", writes: "batch list + channelMask" },
      { phase: "Plan 完成", reads: "所有 batch/work", action: "选择存储和 kernel", writes: "可 Launch Plan" },
    ],
    invariants: [
      "Work 的 Channel 范围必须与 plan channelMask 和算法 nChannels 一致。",
      "Batch 中的 workType/devFuncId 必须能让设备端正确解释后续字节。",
      "设备 Work 只引用在执行期间有效的用户和注册资源。",
    ],
  },

  "proxy-plan": {
    framing: [
      "当某条 Connector 需要 Host 或网络插件推进时，Planner 除了生成 GPU Work，还要生成同一操作的 ncclProxyOp。两条计划通过 opCount、Channel、Peer、protocol 和 step 参数对齐。",
      "ProxyOp 不是 GPU Work 的副本：它只描述网络/CE 需要做的部分，并持有 ProxyConnection、nsteps、chunkSteps、sliceSteps、dtype、redOp 等进度信息。",
    ],
    mechanism: [
      { label: "调度 GPU Work", detail: "确定 Channel、Peer、协议和 chunk 节奏", actor: "gpu" },
      { label: "检查 Connector", detail: "transportComm 是否提供 proxyProgress", actor: "transport" },
      { label: "构造 ncclProxyOp", detail: "绑定 connection 与 nsteps 等字段", actor: "host" },
      { label: "ncclProxySaveOp", detail: "放入 Plan/Proxy 发送队列", actor: "network" },
      { label: "Launch 时提交", detail: "Proxy 与 GPU 围绕同一 FIFO 并行推进", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Creation",
        title: "哪些 Connector 需要 ProxyOp",
        paragraphs: [
          "NET send/recv 明确需要 Proxy 调插件；某些 P2P/SHM 只在 setup 阶段用 Proxy，运行时没有 proxyProgress，就不会为每次数据操作创建进度 Op。",
          "调度器沿算法 pattern 枚举相关 send/recv Connector，并调用 ncclProxySaveOp 判断是否需要、计算每个 Peer 的 nsteps。",
        ],
      },
      {
        eyebrow: "Alignment",
        title: "Kernel 与 Proxy 为什么必须共享 step 参数",
        paragraphs: [
          "Kernel 按 chunkSteps/sliceSteps 在 NCCL_STEPS 环形 Buffer 中生产或消费，Proxy 也用相同粒度决定何时提交网络 request、何时推进 head/tail。",
          "两边若对 nsteps 或 protocol 理解不同，会出现覆盖未消费 Buffer、等待永不发布 step 或大小不匹配。",
        ],
      },
      {
        eyebrow: "Submission",
        title: "Proxy 操作何时真正进入进度线程",
        paragraphs: [
          "规划期 ncclProxySaveOp 把逻辑 Op 关联到 Plan。Host launch task 再把 Op append 到共享 Proxy pool，并通过控制连接通知 Proxy Progress。",
          "Proxy 可以把相同 opCount/共享 connection 的多个 Op 合并为 Args/Sub 批次；GPU Kernel 与 Proxy 随后独立但受 FIFO 状态约束地推进。",
        ],
      },
    ],
    stateRows: [
      { phase: "判定", reads: "算法边与 connector tcomm", action: "检查 proxyProgress", writes: "needed" },
      { phase: "构造", reads: "Work 协议与步数", action: "填 ncclProxyOp", writes: "connection/nsteps/chunkSteps" },
      { phase: "保存", reads: "Plan 与 opCount", action: "ncclProxySaveOp", writes: "proxyOpQueue" },
      { phase: "运行", reads: "FIFO 与网络 request", action: "append/progress", writes: "head/tail 和 done" },
    ],
    invariants: [
      "ProxyOp 的协议、方向、Channel、Peer 和 step 节奏必须与 GPU Work 匹配。",
      "不需要 Host 数据进度的 Connector 不应无故生成运行时 ProxyOp。",
      "Plan 销毁前必须处理或取消其所有 Proxy 操作。",
    ],
  },

  "launch-phases": {
    framing: [
      "一次 Group 发射被拆成 Prepare、每轮 Kernel 前后处理和 Finish。Prepare 把 Task 变成 Plan 并建立 Stream 依赖；Kernel 阶段上传 Work 并调用 CUDA；Finish 记录完成事件并安排异步回收。",
      "Finish 并不等价于 cudaStreamSynchronize。NCCL 依靠 Stream 顺序、Event、Host callback 和 reclaimer 保证资源稍后在正确时点回收。",
    ],
    mechanism: [
      { label: "ncclLaunchPrepare", detail: "Task → Plan，设置 capture/stream/order", actor: "host" },
      { label: "uploadWork", detail: "FIFO 或持久参数上传到设备可见存储", actor: "memory" },
      { label: "ncclLaunchKernel", detail: "channelMask→grid，threadPerBlock→block", actor: "gpu" },
      { label: "Host plan task", detail: "提交 Proxy start 与 Plan reclaim 工作", actor: "network" },
      { label: "ncclLaunchFinish", detail: "记录 Event、恢复用户 Stream 依赖", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Prepare",
        title: "准备阶段同时解决规划和 Stream 顺序",
        paragraphs: [
          "ncclLaunchPrepare 循环创建 Plan，按预算调度 Task，设置 unlaunchedPlansHead。它还检查 capturingGraph、persistentRefs 和 launchOrder，选择内部 launch stream。",
          "多个用户 Stream 通过 ncclStrongStream 与 Event 汇聚到 launch stream，保证 Kernel 在所有前置用户工作之后执行。",
        ],
      },
      {
        eyebrow: "Kernel",
        title: "上传 Work 与 CUDA Launch 的边界",
        paragraphs: [
          "ncclLaunchKernelBefore_NoUncapturedCuda 调用 uploadWork，把 FIFO/Args/Persistent 存储准备好；名字中的约束说明进入进程内 barrier 后，非捕获 CUDA 调用受到严格限制。",
          "ncclLaunchKernel 根据 channelMask 设置 grid.x，根据 threadPerBlock 设置 block.x，取 plan->kernelFn，并通过 cuLaunchKernelEx 或 cuLaunchKernel 发射。",
        ],
      },
      {
        eyebrow: "Finish",
        title: "完成事件怎样驱动资源回收",
        paragraphs: [
          "Kernel 后的 hostStreamPlanTask 负责 Proxy 与回收提交。ncclLaunchFinish 在 launch stream 记录 finishedEvent，并把 callback 放入 eventCallbackQueue。",
          "用户 Stream 通过 strong stream 依赖恢复正确顺序；Host API 可以返回，而后台回调在 Event 完成后更新 workFifoConsumed、回收 Plan。",
        ],
      },
    ],
    stateRows: [
      { phase: "Prepare", reads: "Planner Task/streams/capture", action: "生成 Plan 与依赖", writes: "planQueue/unlaunchedPlans" },
      { phase: "Upload", reads: "Plan Work 存储", action: "复制到 FIFO/Args", writes: "设备可见 Kernel args" },
      { phase: "Launch", reads: "kernelFn/channelMask/threadPerBlock", action: "CUDA driver launch", writes: "GPU 排队工作" },
      { phase: "Finish", reads: "launch stream 与 Plan queues", action: "记录 Event/安排 callback", writes: "异步完成和回收状态" },
    ],
    invariants: [
      "Kernel 发射前，所有用户 Stream 前置依赖和 Work 上传必须完成排序。",
      "Finish 只能安排异步回收，不能提前复用 GPU 尚未消费的 FIFO 区域。",
      "同一 clique 的 Plan 轮次与 capture 状态必须协调一致。",
    ],
  },

  "cuda-graph": {
    framing: [
      "CUDA Graph 捕获后，重放只执行图中记录的设备和 Host 节点，不会重新走普通 NCCL API 规划。因此 NCCL 必须把 Work 参数、注册资源和清理动作提升到 Graph 生命周期。",
      "Planner 用 persistent 标记区分捕获 Plan：Work 存储不依赖会循环覆盖的普通 FIFO，sharedRes 的 persistentRefs 也阻止捕获期间相关共享资源被重新配置。",
    ],
    mechanism: [
      { label: "检测 Stream Capture", detail: "planner.capturingGraph 有效", actor: "gpu" },
      { label: "构建 persistent Plan", detail: "Work 存入持久 Args/Buffer", actor: "memory" },
      { label: "捕获 Kernel/Host 节点", detail: "Launch、Proxy 提交与依赖进入 Graph", actor: "control" },
      { label: "Graph 多次 replay", detail: "复用固定 Plan 与已注册资源", actor: "gpu" },
      { label: "Graph destructor", detail: "最后释放 persistent Plan/registration", actor: "memory" },
    ],
    walkthrough: [
      {
        eyebrow: "Storage",
        title: "为什么普通 Work FIFO 不适合直接重放",
        paragraphs: [
          "普通 FIFO 由 workFifoProduced/Consumed 循环管理，每次 API 调用都会写入新位置。Graph replay 没有 Host Planner 重新填 FIFO，位置也可能已被后续操作覆盖。",
          "persistent Plan 使用持久存储或把小 Work 提升到 Kernel args，确保每次 replay 看到相同有效描述。",
        ],
      },
      {
        eyebrow: "Resources",
        title: "Buffer 注册如何绑定 Graph 生命周期",
        paragraphs: [
          "注册路径可能把用户 Buffer 映射给 Peer/NIC，并保存 IPC/cuMem/net mhandle。捕获后 replay 仍会使用这些句柄，所以不能在首次捕获 API 返回时释放。",
          "Plan 和 Graph destructor 持有注册引用，直到 Graph 销毁。用户也必须保证被捕获地址在所有 replay 期间有效。",
        ],
      },
      {
        eyebrow: "Constraints",
        title: "捕获与连接时机为什么敏感",
        paragraphs: [
          "首次使用某算法若还需要不可捕获的 Host 网络握手，直接在 Graph replay 中无法补做。NCCL 会在捕获前准备连接，或限制不兼容组合。",
          "同一 Group 中所有相关 communicator 必须要么都处于 capture，要么都不处于 capture，避免 barrier 与 launch 顺序产生不可表达的混合状态。",
        ],
      },
    ],
    stateRows: [
      { phase: "捕获检测", reads: "用户 Stream capture graph", action: "设置 planner.persistent", writes: "Plan 存储策略" },
      { phase: "持久规划", reads: "Task/Work/注册结果", action: "分配持久资源", writes: "persistent Plan" },
      { phase: "图实例化", reads: "Kernel/Host 节点与依赖", action: "结束 capture", writes: "可 replay Graph" },
      { phase: "销毁", reads: "Graph destructor 回调", action: "降低引用并回收", writes: "释放 Plan/注册资源" },
    ],
    invariants: [
      "Graph replay 使用的 Work、用户地址和注册句柄必须在整个 Graph 生命周期稳定。",
      "捕获期间不能引入无法被图表达或预先完成的动态连接握手。",
      "persistentRefs 必须阻止共享 FIFO/资源被不兼容地重置。",
    ],
  },

  "selection-surface": {
    framing: [
      "拓扑初始化为每类算法准备图和性能常量，但每一次 collective 的最终算法/协议是在 Task 准备阶段选择的。输入消息大小不同，同一 communicator 可以连续选择 Tree/LL 和 Ring/SIMPLE。",
      "ncclGetAlgoInfo 先建立算法×协议成本表，过滤不支持项，再让 Tuner 插件可选地修改，最后由 topoGetAlgoInfo 取最小非负时间并计算 Channel/线程上限。",
    ],
    mechanism: [
      { label: "计算 nBytes", detail: "按 collective 语义换算最大收发元素数", actor: "host" },
      { label: "初始化成本表", detail: "全部设为 NCCL_ALGO_PROTO_IGNORE", actor: "memory" },
      { label: "填候选时间", detail: "能力过滤后调用 ncclTopoGetAlgoTime", actor: "topology" },
      { label: "Tuner 可选修改", detail: "插件调整表或建议 nMaxChannels", actor: "control" },
      { label: "选最小值", detail: "写 algorithm/protocol 并调整 nWarps", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Input",
        title: "选择使用的是算法通信字节，不总等于 count×typeSize",
        paragraphs: [
          "ncclGetAlgoInfo 通过 ncclFuncMaxSendRecvCount 根据函数语义计算 nBytes。例如 AllGather 的发送、接收规模与 AllReduce 不同，成本模型需要使用能代表该算法阶段的数据量。",
          "同时计算 sendbuffSize/recvbuffSize，用于查询用户 Buffer 是否已注册；注册状态可能影响高级路径和 Tuner。",
        ],
      },
      {
        eyebrow: "Cost table",
        title: "IGNORE、负值和非负时间的含义",
        paragraphs: [
          "initCollCostTable 把所有项设为 IGNORE。updateCollCostTable 只对能力允许的组合调用 ncclTopoGetAlgoTime；被禁用组合继续保持不可选。",
          "topoGetAlgoInfo 遍历非 IGNORE 且时间非负的项，选择最小值。若没有候选，环境变量强制导致时返回 invalid usage，否则说明内部能力表异常。",
        ],
      },
      {
        eyebrow: "Output",
        title: "选择结果不止 algorithm/protocol",
        paragraphs: [
          "选中组合后，topoGetAlgoInfo 根据消息大小、threadThreshold 和算法规则收缩 Channel 数与线程数，写入 nMaxChannels 和 nWarps。",
          "随后 calcCollChunking 才结合实际 nChannels 计算 chunkSize、pattern、direct flags 和 Proxy 步数，形成完整 Task 执行参数。",
        ],
      },
    ],
    stateRows: [
      { phase: "规模换算", reads: "func/count/datatype/nRanks", action: "计算 nBytes", writes: "模型输入字节数" },
      { phase: "候选填表", reads: "能力与调优模型", action: "updateCollCostTable", writes: "cost[a][p]" },
      { phase: "插件修正", reads: "成本表与注册状态", action: "getCollInfo", writes: "修改成本/nMaxChannels" },
      { phase: "最终选择", reads: "有效成本表", action: "取最小并调线程", writes: "algorithm/protocol/nWarps/nMaxChannels" },
    ],
    invariants: [
      "只有能力过滤通过的组合才能进入最小时间比较。",
      "选择必须按本次操作的函数、大小和注册状态执行，不能从上次 Task 继承。",
      "所有 Rank 必须对同一 collective 得出兼容的算法与规划参数。",
    ],
  },

  "tuning-model": {
    framing: [
      "NCCL 的默认调优不是在每次操作前运行 benchmark，而是在 communicator 初始化时把硬件图、节点规模和经验常量转换为 bandwidths[collective][algo][proto] 与 latencies 表。",
      "运行期 ncclTopoGetAlgoTime 只是查表并施加与消息大小、聚合操作数相关的修正，因此选择开销很低。",
    ],
    mechanism: [
      { label: "Tuner constants", detail: "初始化不同硬件/算法/协议基础延迟", actor: "host" },
      { label: "读取 TopoGraph", detail: "bwIntra/bwInter/latencyInter/nChannels", actor: "topology" },
      { label: "应用算法效率", detail: "Ring/Tree/PAT/CollNet/NVLS 修正", actor: "control" },
      { label: "生成性能表", detail: "bandwidths 与 latencies 按 collective 填充", actor: "memory" },
      { label: "运行期查表", detail: "nBytes 与 numPipeOps 得到 estimated time", actor: "host" },
    ],
    walkthrough: [
      {
        eyebrow: "Constants",
        title: "ncclTopoInitTunerConstants 初始化经验基线",
        paragraphs: [
          "函数根据 CPU 架构、GPU 代际、网络属性等选择硬件延迟常量。常量区分 PCI/NET、Ring/Tree 和 LL/LL128/SIMPLE。",
          "这些值是模型参数，不是当前作业现场测得的精确延迟；它们与图搜索给出的实际带宽共同决定结果。",
        ],
      },
      {
        eyebrow: "Model",
        title: "ncclTopoTuneModel 怎样把图变成表",
        paragraphs: [
          "函数先建立 maxThreads/threadThresholds，再遍历 collective、algorithm、protocol。它根据函数支持矩阵过滤组合，用 graph bw、Channel 数、节点/Rank 数和算法步数计算 busBw 与实际算法带宽。",
          "Ring LL 的有效带宽折半、Tree LL/LL128 的效率、PAT 系数、CollNet/NVLS 上限和跨节点延迟都在这里显式修正。",
        ],
      },
      {
        eyebrow: "Meaning",
        title: "模型值适合比较，不等于真实执行时间",
        paragraphs: [
          "bandwidth/latency 表旨在让同一环境下的候选排序合理。实际时间还受 GPU 并发、网络拥塞、时钟、应用计算重叠等影响。",
          "因此 estimated time 适合解释“为何选择 A 而非 B”，但不应作为性能 SLA 或替代 nccl-tests 的实测结果。",
        ],
      },
    ],
    stateRows: [
      { phase: "常量初始化", reads: "CPU/GPU/NET 属性", action: "选择经验参数", writes: "tunerConstants" },
      { phase: "组合遍历", reads: "collective/algo/proto 支持矩阵", action: "过滤不可用项", writes: "空或候选槽位" },
      { phase: "模型计算", reads: "TopoGraph bw/lat 与规模", action: "效率/步数修正", writes: "bandwidths/latencies" },
      { phase: "运行查询", reads: "nBytes/numPipeOps", action: "ncclTopoGetAlgoTime", writes: "候选 time" },
    ],
    invariants: [
      "不可支持组合的 bandwidth 必须保持不可选，而不是用极小正数伪装。",
      "图带宽和经验效率必须使用与算法/协议匹配的维度。",
      "模型是相对选择器，最终性能结论仍应由运行测量验证。",
    ],
  },

  "algo-eligibility": {
    framing: [
      "算法选择先判断“能不能用”，再判断“哪个更快”。支持矩阵来自 collective 语义、图是否存在、插件/硬件能力、节点数、本地 Rank 数、归约操作和注册状态。",
      "updateCollCostTable 的 continue 分支是精读重点：它们解释某算法为什么从成本表中完全消失。",
    ],
    mechanism: [
      { label: "函数支持矩阵", detail: "Broadcast/Reduce、AG/RS、AllReduce 允许集合不同", actor: "api" },
      { label: "图与能力", detail: "CollNet/NVLS/PAT 初始化状态", actor: "topology" },
      { label: "规模约束", detail: "localRanks、arity、nNodes", actor: "control" },
      { label: "操作/精度约束", detail: "ncclDevPreMulSum/ncclDevSumPostDiv、FP8 修正", actor: "gpu" },
      { label: "保留候选", detail: "仅有效组合进入时间表", actor: "memory" },
    ],
    walkthrough: [
      {
        eyebrow: "Semantics",
        title: "不同 collective 的算法集合本来就不同",
        paragraphs: [
          "调优模型限制 Broadcast/Reduce 主要使用 Ring；AllGather/ReduceScatter 可使用 Ring、PAT、NVLS、CollNet Direct；AllReduce 不使用 PAT，并可考虑 Tree、CollNet、NVLS。",
          "原因不是命名偏好，而是算法模板是否实现了该数据流和归约语义。",
        ],
      },
      {
        eyebrow: "Capability",
        title: "高级算法需要多层能力同时成立",
        paragraphs: [
          "CollNet 需要插件支持、专属图和本地 arity 限制；NVLS 需要 NVSwitch multicast/cuMem 能力与有效 nvlsSupport，多节点纯 NVLS 还依赖 CollNet 组合。",
          "initAlgoChannels 表示对应算法 Channel 是否已经建立，Runtime Connect 可在 Task 选中后触发补建，但不能绕过硬件能力。",
        ],
      },
      {
        eyebrow: "Data semantics",
        title: "归约操作和数据类型也会改变候选",
        paragraphs: [
          "PAT ReduceScatter 对 ncclDevPreMulSum/ncclDevSumPostDiv 有实现限制，会被过滤。FP8 在深 Ring 上可能因累积精度损失被乘以巨大惩罚，从而优先选择更合适路径。",
          "这说明“可运行”与“数值上更适合”也可以是两层策略，成本表既表达硬禁用，也表达强烈降级。",
        ],
      },
    ],
    stateRows: [
      { phase: "函数过滤", reads: "info.func", action: "匹配算法支持矩阵", writes: "基础候选" },
      { phase: "能力过滤", reads: "collNetSupport/nvlsSupport/Graph", action: "禁用高级算法", writes: "能力候选" },
      { phase: "规模过滤", reads: "nNodes/maxLocalRanks/arity", action: "检查实现上限", writes: "规模候选" },
      { phase: "语义修正", reads: "redOp/datatype/注册", action: "过滤或惩罚", writes: "最终可计时组合" },
    ],
    invariants: [
      "硬件、插件、图和实现支持缺一时，高级算法必须从候选中移除。",
      "算法支持必须按具体 collective 和归约语义判断。",
      "被过滤项不能被环境变量或 Tuner 强行恢复为不可执行状态。",
    ],
  },

  "protocol-eligibility": {
    framing: [
      "协议定义 Connector Buffer 的数据编码、flag/synchronization 方式和有效载荷比例，不定义 Rank 拓扑。Ring/Tree 是算法，P2P/NET 是 Transport，LL/LL128/SIMPLE 是协议，三者位于不同维度。",
      "LL 追求低延迟，LL128 以 128-byte 行提高 payload 比例，SIMPLE 使用常规数据 Buffer 和 step 流水追求大消息带宽。并非每个算法都实现全部协议。",
    ],
    mechanism: [
      { label: "LL", detail: "数据与 flag 成对编码，低延迟小消息", actor: "gpu" },
      { label: "LL128", detail: "128B line 中数据元素与 flag 协同", actor: "gpu" },
      { label: "SIMPLE", detail: "普通 Buffer、slice/step 与 Direct 支持", actor: "memory" },
      { label: "能力/路径过滤", detail: "算法实现、拓扑路径、平台可靠性", actor: "topology" },
      { label: "时间模型比较", detail: "不同延迟与有效带宽决定交叉点", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "LL",
        title: "LL 用额外编码换更轻同步",
        paragraphs: [
          "LL 将数据和 flag 放在 ncclLLFifoLine 中，发送方写入带 step flag 的行，接收方轮询 flag 判断数据是否可见。减少了独立控制内存往返，适合延迟敏感路径。",
          "代价是每行并非全是有效 payload，Ring LL 模型也会降低有效带宽估计。",
        ],
      },
      {
        eyebrow: "LL128",
        title: "LL128 提高 payload 比例但约束更强",
        paragraphs: [
          "LL128 以固定 128-byte line 组织数据和同步标记，NCCL_LL128_DATAELEMS 与 LINEELEMS 的差异决定有效 chunk 数据量。",
          "它依赖特定内存顺序和平台路径可靠性，调优初始化会按 path type、计算能力和协议启用状态过滤。",
        ],
      },
      {
        eyebrow: "SIMPLE",
        title: "SIMPLE 是大块流水与 Direct 的基础",
        paragraphs: [
          "SIMPLE 的 conn.buffs 指向普通字节 Buffer，Primitive 以 stepSize、sliceSteps、chunkSteps 控制生产消费。数据不需要转成 LL 行格式，因此大消息有效载荷率高。",
          "注册 Buffer、P2P read、direct send/recv、GDR 等路径主要围绕 SIMPLE 展开。它通常带来更高启动延迟，但更适合吞吐阶段。",
        ],
      },
    ],
    stateRows: [
      { phase: "协议能力", reads: "algorithm/func/path/platform", action: "启用或禁用 proto", writes: "protoEnable" },
      { phase: "模型建表", reads: "协议延迟与效率", action: "计算 bw/lat", writes: "候选成本" },
      { phase: "Buffer 解释", reads: "selected protocol", action: "选择 Primitive 特化", writes: "LL/LL128/SIMPLE 访问方式" },
      { phase: "执行流水", reads: "protocol grain/step", action: "编码、等待、推进", writes: "协议 Buffer 状态" },
    ],
    invariants: [
      "发送端、接收端、Proxy 必须对同一 Connector 的协议和 Buffer 布局一致。",
      "协议选择不能绕过算法模板和平台可靠性限制。",
      "Transport 类型与协议维度正交，不能把 NET 等同于 SIMPLE。",
    ],
  },

  "time-model": {
    framing: [
      "ncclTopoGetAlgoTime 的核心形式是 `lat × latCount + nBytes / (1000 × bw)`，但 lat/bw 已经包含初始化期算法、协议、图和平台修正，运行期还会按消息大小再调整。",
      "时间模型的价值是让候选在小消息启动成本和大消息传输成本之间产生合理交叉点，而不是预测到微秒级绝对值。",
    ],
    mechanism: [
      { label: "查基础 latency", detail: "latencies[coll][algo][proto]", actor: "memory" },
      { label: "查有效 bandwidth", detail: "bandwidths[coll][algo][proto]", actor: "memory" },
      { label: "消息大小修正", detail: "Tree/NVLS Tree/Ring SIMPLE 特定区间", actor: "control" },
      { label: "聚合流水修正", detail: "numPipeOps 决定 latency 计数", actor: "host" },
      { label: "计算 estimated time", detail: "延迟项 + 字节/带宽项", actor: "topology" },
    ],
    walkthrough: [
      {
        eyebrow: "Latency",
        title: "算法步数和聚合操作数怎样进入延迟",
        paragraphs: [
          "初始化期已经按 Ring、Tree、CollNet、NVLS、PAT 的网络和节点步骤计算基础延迟。运行期 latCount 对 Ring 使用 numPipeOps，而其他算法按每个 Work Batch 可聚合的 collective 数折算。",
          "这使连续小 collective 的聚合效果进入选择：某算法可把多个操作更好地流水时，固定启动延迟不会简单线性叠加。",
        ],
      },
      {
        eyebrow: "Bandwidth",
        title: "bandwidth 已是算法有效带宽",
        paragraphs: [
          "表中的 bw 不是原始 NVLink/PCIe/NIC 线速。它已经乘除 Rank 步数、协议 payload 比例、Channel 数和算法效率，并受图的 intra/inter 瓶颈限制。",
          "因此公式直接用 nBytes/bw，而不需要在运行期再次展开完整 Ring 或 Tree 通信量。",
        ],
      },
      {
        eyebrow: "Corrections",
        title: "为什么还要按 logSize 做修正",
        paragraphs: [
          "Tree AllReduce、NVLS Tree 和跨节点 Ring SIMPLE 在特定消息区间有经验修正，反映简单线性模型无法捕获的流水、协议和硬件行为。",
          "这些修正只改变候选排序。日志中的 estimated time 应与源码版本和机器模型绑定理解。",
        ],
      },
    ],
    stateRows: [
      { phase: "基础读取", reads: "comm latencies/bandwidths", action: "按 coll/a/p 查表", writes: "lat/bw" },
      { phase: "大小修正", reads: "nBytes/logSize/节点数", action: "应用经验系数", writes: "修正 lat/bw" },
      { phase: "流水修正", reads: "numPipeOps/algorithm", action: "计算 latCount", writes: "延迟次数" },
      { phase: "估算", reads: "lat/bw/nBytes", action: "相加固定项和传输项", writes: "time" },
    ],
    invariants: [
      "bw<=0 或不可支持组合不能产生可选的正时间。",
      "nBytes 必须使用 collective 语义下的模型字节数。",
      "估算时间只能用于本模型候选比较，不能冒充实测端到端延迟。",
    ],
  },

  "launch-parameters": {
    framing: [
      "选出算法和协议后，NCCL 还要决定真正使用多少 Channel、每个 block 多少线程以及每个 chunk 多大。它们共同平衡并行度、同步开销和协议 Buffer 容量。",
      "参数选择分两段：topoGetAlgoInfo 给出 nMaxChannels/nWarps，calcCollChunking 根据最终 nChannels、算法 pattern 和协议 grain 计算 chunkSize、directFlags 与 Proxy nsteps。",
    ],
    mechanism: [
      { label: "初始 Channel 上限", detail: "comm nChannels 或算法专属 channels", actor: "topology" },
      { label: "小消息收缩", detail: "nBytes 与 nc×nt×threshold 比较", actor: "control" },
      { label: "线程调整", detail: "按算法/协议加 sync warp 或固定最大线程", actor: "gpu" },
      { label: "计算 step/chunk", detail: "buffSize/NCCL_STEPS 与协议有效载荷", actor: "memory" },
      { label: "算法特例", detail: "CollNet/NVLS/Tree/PAT 修正", actor: "control" },
      { label: "写入 Work", detail: "nWarps、Channel 范围与 CBD 编码", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Channels",
        title: "小消息为什么减少 Channel",
        paragraphs: [
          "topoGetAlgoInfo 从 comm->nChannels 或算法专属 Channel 数开始。当 nBytes 小于 nc×nt×threadThreshold 时逐步减少 nc，避免太多 block 分摊极少数据。",
          "CollNet Direct 还考虑 head 数，NVLS 使用 nvlsChannels 上限；这些算法不能套用普通 Ring/Tree 的同一收缩规则。",
        ],
      },
      {
        eyebrow: "Threads",
        title: "nWarps 不只是带宽线程数",
        paragraphs: [
          "maxThreads[algo][proto] 来自调优模型。小消息可继续减半线程，但 SIMPLE Ring 需要额外同步 warp，Tree 使用分裂线程模型并在当前版本固定最大线程，PAT 也使用最大线程。",
          "最终 nt 至少保持三个 warp，再以 nWarps 写入 Task/Work，Launch 取 Plan 中所有 Work 所需的 threadPerBlock 上限。",
        ],
      },
      {
        eyebrow: "Chunk",
        title: "chunkSize 受协议 Buffer 与算法循环共同约束",
        paragraphs: [
          "基础 stepSize=comm->buffSizes[proto]/NCCL_STEPS，Ring SIMPLE 的 chunkSteps/sliceSteps 进一步决定一个 chunk 占几个 step。LL/LL128 需换算编码后的有效数据量。",
          "CollNet、NVLS、Tree LL128、PAT 具有专门 chunk 公式；Tuner getChunkSize 还可在最终阶段给出建议。",
        ],
      },
    ],
    stateRows: [
      { phase: "Channel 上限", reads: "algo、comm channels、消息大小", action: "按 threshold 收缩", writes: "nMaxChannels" },
      { phase: "线程数", reads: "maxThreads 与协议规则", action: "减半/加同步 warp/固定", writes: "nWarps" },
      { phase: "基础 chunk", reads: "buffSizes/proto/NCCL_STEPS", action: "换算有效 payload", writes: "stepSize/chunkSize" },
      { phase: "算法修正", reads: "pattern/nNodes/注册/Tuner", action: "特例调整并对齐 grain", writes: "最终 Work 参数" },
    ],
    invariants: [
      "chunk 占用的 step 数不能超过协议环形 Buffer 的安全窗口。",
      "所有活动 Channel 的线程数必须能由同一 Kernel block 配置承载。",
      "最终 chunkSize 必须按协议 grain 和数据类型对齐。",
    ],
  },

  overrides: {
    framing: [
      "环境变量和 Tuner 不是在选择后简单改一个枚举，而是改变候选表或 Channel 建议。正确使用方式是把它们看作对默认模型的约束，并确认约束后仍至少存在一个合法组合。",
      "强制某个算法/协议适合做因果实验：验证性能差异是否来自选择。但长期生产配置必须覆盖消息大小、Rank 数、节点拓扑和软件版本。",
    ],
    mechanism: [
      { label: "解析 NCCL_ALGO", detail: "支持按函数包含/排除算法列表", actor: "host" },
      { label: "解析 NCCL_PROTO", detail: "按函数过滤 LL/LL128/SIMPLE", actor: "host" },
      { label: "应用 comm config", detail: "CTA policy、Channel 上下限等约束", actor: "control" },
      { label: "调用 Tuner plugin", detail: "修改 cost table 和 nMaxChannels", actor: "topology" },
      { label: "合法性检查", detail: "无候选时返回 invalid usage", actor: "api" },
    ],
    walkthrough: [
      {
        eyebrow: "Environment",
        title: "ALGO/PROTO 表达的是候选过滤器",
        paragraphs: [
          "graph/tuning.cc 支持逗号列表、`^` 排除和按 collective 的分号规则。解析结果写入 algoEnable/protoEnable，并在建模阶段将禁用组合保持为不可选。",
          "若用户同时过滤掉所有支持项，topoGetAlgoInfo 会打印包含环境变量提示的警告并返回 ncclInvalidUsage。",
        ],
      },
      {
        eyebrow: "Plugin",
        title: "Tuner 如何介入而不重写 NCCL 执行",
        paragraphs: [
          "ncclGetAlgoInfo 把当前成本表、函数、nBytes、numPipeOps、注册状态交给 tuner->getCollInfo。插件可调整各组合时间并返回 nMaxChannels 建议。",
          "最终仍由 NCCL topoGetAlgoInfo 选有效最小值，并由 Planner/Kernel 使用既有算法实现。插件不能提供源码中不存在的新算法。",
        ],
      },
      {
        eyebrow: "Practice",
        title: "怎样做可解释的强制实验",
        paragraphs: [
          "先记录默认 NCCL_DEBUG=INFO 的 Algo/Proto/Channel，再一次只固定一个维度。例如先固定 Ring 保留协议自动，再固定 SIMPLE 对比。",
          "同时用 nccl-tests 覆盖多个字节区间；若只看单一大消息，可能错过小消息延迟回归或高级算法失效。",
        ],
      },
    ],
    stateRows: [
      { phase: "解析", reads: "NCCL_ALGO/NCCL_PROTO 字符串", action: "按函数展开规则", writes: "enable arrays" },
      { phase: "模型约束", reads: "enable arrays/config", action: "屏蔽组合/限制通道", writes: "默认 cost table" },
      { phase: "插件修改", reads: "表、大小、注册状态", action: "getCollInfo/getChunkSize", writes: "修改成本与建议" },
      { phase: "验证", reads: "最终可选项", action: "最小值或报错", writes: "Task 参数/invalid usage" },
    ],
    invariants: [
      "覆盖配置只能在底层实现支持范围内缩小或重排候选。",
      "无合法组合必须显式报错，不能静默回到用户已禁用的默认项。",
      "性能结论需要跨消息大小和拓扑复测，不能由单点结果外推。",
    ],
  },

  "size-vocabulary": {
    framing: [
      "Chunk、Slice、Step 描述的是三个不同层次。Chunk 是算法在一个 Channel 上一次推进的最大数据块；Slice 是 Primitive 在 Chunk 内一次 wait/copy-or-reduce/post 的数据块；Step 是协议循环 Buffer 的逻辑时间槽。",
      "Work Batch 完全不在这条数据层级中。它是 Kernel 调度描述，可以包含多个 Work；一个 Work 在运行时又会产生多个 loop、chunk 和 slice。",
    ],
    mechanism: [
      { label: "完整消息", detail: "用户 count×datatype 对应的全局数据", actor: "api" },
      { label: "算法 Loop", detail: "按 pattern 决定每轮包含多少 Chunk", actor: "topology" },
      { label: "Channel Chunk", detail: "当前 Channel 本轮负责的连续数据块", actor: "gpu" },
      { label: "Primitive Slice", detail: "一次等待、搬运/归约和发布", actor: "gpu" },
      { label: "逻辑 Step", detail: "Slice 消耗 StepPerSlice 个单调序号", actor: "control" },
      { label: "物理槽位", detail: "step % NCCL_STEPS 复用协议 Buffer", actor: "memory" },
    ],
    walkthrough: [
      {
        eyebrow: "Chunk",
        title: "Chunk 由算法与 Channel 共同定义",
        paragraphs: [
          "Host 的 calcCollChunking 给出最大 chunkSize。设备算法根据 loopOffset、Channel id、Rank 位置和剩余元素计算当前处理量，源码通常落在局部 nelem 或 chunkSize，因此尾块可以小于上限。",
          "Ring AllReduce 一轮包含与 nranks 相关的多个 chunk 位置；Tree、PAT、NVLS 的 nchunksPerLoop 不同，所以 chunk 不能脱离算法 pattern 单独理解。",
        ],
      },
      {
        eyebrow: "Slice",
        title: "Slice 是 Chunk 内 Primitive 的流水单位",
        paragraphs: [
          "ProtoSimple 模板携带 SlicePerChunk 和 StepPerSlice。genericOp 在一个 Chunk 内循环最多 SlicePerChunk 次，每次 waitPeer、reduceCopy、barrier、postPeer。",
          "Slice 的实际元素数由 nelem、SlicePerChunk、stepSize 和 16 元素对齐动态收缩，并不保证每个 Slice 完全等大。",
        ],
      },
      {
        eyebrow: "Step",
        title: "逻辑序号与物理槽位必须分开",
        paragraphs: [
          "step 是单调递增 64 位逻辑位置，用于判断生产者是否领先消费者太多。Buffer 地址则使用 `(step % NCCL_STEPS) * stepSize` 周期复用。",
          "保留单调序号可避免仅看槽位编号时无法区分“本轮槽位 0”和“八轮后的槽位 0”。",
        ],
      },
    ],
    stateRows: [
      { phase: "规划", reads: "nBytes/algo/proto/nChannels", action: "计算 chunkSize/loopSize", writes: "Work 与 Proxy 参数" },
      { phase: "算法定位", reads: "loopOffset/channel/rank", action: "定位本 Channel chunk", writes: "offset/当前 nelem" },
      { phase: "Primitive 流水", reads: "nelem/SlicePerChunk", action: "切分并处理 Slice", writes: "每 Slice 数据结果" },
      { phase: "协议同步", reads: "step/head/tail", action: "等待并发布", writes: "step 单调前进、槽位复用" },
    ],
    invariants: [
      "Chunk 是算法数据单位，Slice 是 Primitive 流水单位，Step 是同步/Buffer 单位。",
      "一个 Chunk 的所有 Slice 处理总元素数不能超过该轮传给 Primitive 的 nelem。",
      "物理槽位复用必须受单调 step 与 head/tail 背压保护。",
    ],
  },

  "buffer-sizes": {
    framing: [
      "comm->buffSizes[protocol] 表示每条 Connector 为对应协议准备的总 Buffer 容量。对 SIMPLE，基础 `stepSize = buffSize / NCCL_STEPS`；每个 step 槽位对应一段连续字节区域。",
      "LL/LL128 的总 Buffer 也分槽，但有效用户数据量受行内 flag/布局影响，不能直接把字节容量当作 payload。",
    ],
    mechanism: [
      { label: "computeBuffSizes", detail: "读取默认值与 NCCL_BUFFSIZE 等参数", actor: "host" },
      { label: "Transport 分配", detail: "按协议总容量布局 buffs[]", actor: "memory" },
      { label: "设置 stepSize", detail: "SIMPLE 总 Buffer / NCCL_STEPS", actor: "transport" },
      { label: "选择槽位", detail: "buff + (step % STEPS) × stepSize", actor: "gpu" },
      { label: "按协议换算 payload", detail: "LL 减半、LL128 按 DATAELEMS 比例", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Initialization",
        title: "Buffer 大小何时确定",
        paragraphs: [
          "computeBuffSizes 在 communicator 初始化中设置 LL、LL128、SIMPLE 容量，并接受相应环境变量覆盖。Transport setup 根据启用协议和连接模式计算实际分配布局。",
          "每条 Connector 的 conn.buffs[p] 指向该协议 Buffer；某协议不支持时可以为 null，P2P 调度会据此避免选择它。",
        ],
      },
      {
        eyebrow: "Simple",
        title: "SIMPLE stepSize 怎样变成元素容量",
        paragraphs: [
          "conn.stepSize 和 Host 侧基础 stepSize 以字节计。Primitive 构造时除以 sizeof(T) 得到 connStepSize 元素数，再按 step 计算当前指针。",
          "实际 Slice 还可能只使用 step 容量的一部分；connFifo[slot].size 告诉网络或接收端本次有效字节数。",
        ],
      },
      {
        eyebrow: "Encoded protocols",
        title: "LL/LL128 为什么需要有效负载换算",
        paragraphs: [
          "LL 每个数据单元伴随 flag，Host 计算 chunkSize 时通常将基础容量除以 2。LL128 每行只有 NCCL_LL128_DATAELEMS 属于有效数据。",
          "因此同样 512 KiB 物理槽位，不同协议能承载的用户元素数不同；模型和 chunk 计算必须按协议 grain 对齐。",
        ],
      },
    ],
    stateRows: [
      { phase: "配置", reads: "默认常量/环境变量", action: "computeBuffSizes", writes: "comm->buffSizes[]" },
      { phase: "分配", reads: "Transport/协议/方向", action: "布局内部 Buffer", writes: "conn.buffs[]" },
      { phase: "分槽", reads: "buffSize/NCCL_STEPS", action: "计算 stepSize", writes: "conn.stepSize" },
      { phase: "执行", reads: "protocol/type/step", action: "换算 payload 并定位槽", writes: "本 Slice 指针与容量" },
    ],
    invariants: [
      "stepSize 必须与实际分配的协议 Buffer 布局一致。",
      "任何 Slice 物理写入都不能越过其占用的 step 槽位。",
      "LL/LL128 的 payload 必须按编码比例换算，不能套用 SIMPLE 字节公式。",
    ],
  },

  "channel-chunk": {
    framing: [
      "Channel 并不是先把消息平均切成固定的 `nBytes/nChannels` 后各自独立完成。算法按 loopSize 前进，每轮为每个 Channel 和算法 chunk 位置计算 offset；最后一轮根据剩余量收缩当前 nelem/chunkSize。",
      "Host 规划最大 chunkSize，设备端决定当前真实 chunk。两层配合既保证 Buffer 上限，又处理消息不整除和算法 Rank 步骤。",
    ],
    mechanism: [
      { label: "Host 最大 chunkSize", detail: "协议 Buffer 上限与算法/消息修正", actor: "host" },
      { label: "计算 nchunksPerLoop", detail: "由 Ring/Tree/PAT/NVLS pattern 决定", actor: "topology" },
      { label: "loopSize", detail: "nChannels × nchunksPerLoop × chunkSize", actor: "control" },
      { label: "Channel offset", detail: "loopOffset + channel × ... + rank chunk", actor: "gpu" },
      { label: "当前 nelem/chunkSize", detail: "min(计划上限, 本轮剩余与分片边界)", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Host",
        title: "calcCollChunking 先计算每轮几块",
        paragraphs: [
          "函数根据 collective 和 algorithm 选择 pattern，并设置 nstepsPerLoop/nchunksPerLoop。例如 Ring pattern 的 chunk 数与 nRanks 有关，NVLS 与 head 数相关，Tree/Pipeline 通常每轮一个。",
          "随后 `loopSize = nChannels * nchunksPerLoop * chunkSize`，nLoops=DIVUP(nBytes, loopSize)。这些字段也用于计算 Proxy nsteps。",
        ],
      },
      {
        eyebrow: "Device",
        title: "设备算法如何定位自己的数据",
        paragraphs: [
          "以 Ring AllReduce 为例，Channel id 先决定大分片起点，chunk index 又随 Rank 和 step 旋转。runRing 中根据 gridOffset、chunkSize、channelId 和 rank position 得到 offset。",
          "每一轮末尾 gridOffset 增加 loopSize，直到覆盖总 count。不同 Channel 可以处理不同连续区间，但共同组成完整消息。",
        ],
      },
      {
        eyebrow: "Tail",
        title: "尾块为什么要重新计算",
        paragraphs: [
          "当剩余元素少于完整 loop 或 chunk，设备用 min/DIVUP 等逻辑收缩局部 nelem/chunkSize，并保证线程/协议对齐。某些 CBD 编码还区分 countLo/Mid/Hi 对应不同 chunk grains。",
          "所以 chunkSize 是上限和步幅，不能看到它就断言每次 Primitive 都处理同样多字节。",
        ],
      },
    ],
    stateRows: [
      { phase: "规划上限", reads: "buff/proto/algo/nBytes", action: "calcCollChunking", writes: "chunkSize/nchunksPerLoop" },
      { phase: "Loop", reads: "nChannels 与 chunkSize", action: "计算 loopSize/nLoops", writes: "Work/Proxy 循环参数" },
      { phase: "Channel 定位", reads: "channelId/rank/loopOffset", action: "计算 chunk offset", writes: "当前数据起点" },
      { phase: "尾块收缩", reads: "剩余 count 与对齐", action: "收缩局部 chunkSize/nelem", writes: "Primitive nelem" },
    ],
    invariants: [
      "所有 Channel/loop/chunk 覆盖的有效区间应无遗漏且不越过用户消息。",
      "设备本轮实际 nelem/chunkSize 不能超过 Host 规划的 Buffer 安全上限。",
      "同一算法所有 Rank 必须对 chunk 轮转和 offset 形成一致映射。",
    ],
  },

  "slice-relation": {
    framing: [
      "在 SIMPLE 协议中，若 `chunkSteps` 表示一个 Chunk 占用的 step 数，`sliceSteps` 表示一个 Slice 占用的 step 数，则名义 Slice 数为 `chunkSteps / sliceSteps`，并有 `sliceSize = chunkSize / chunkSteps * sliceSteps`。",
      "设备模板以 `SlicePerChunk` 和 `StepPerSlice` 表达同一节奏；Ring SIMPLE 中二者乘积对应 Host 侧 `chunkSteps`。但每个 Slice 的实际元素数仍会因尾块和对齐缩小。",
    ],
    mechanism: [
      { label: "chunkSize", detail: "一个 Channel 本次算法推进的最大数据量", actor: "gpu" },
      { label: "chunkSteps", detail: "该 Chunk 预留的逻辑 step 总数", actor: "control" },
      { label: "sliceSteps", detail: "每个 Slice 消耗的 step 数", actor: "control" },
      { label: "SlicePerChunk", detail: "chunkSteps / sliceSteps", actor: "gpu" },
      { label: "动态 sliceSize", detail: "按 nelem、对齐和 step 容量收缩", actor: "memory" },
      { label: "逐 Slice post", detail: "每次推进 StepPerSlice", actor: "transport" },
    ],
    walkthrough: [
      {
        eyebrow: "Host formula",
        title: "计划层怎样让 Proxy 与 Kernel 对齐",
        paragraphs: [
          "calcCollChunking 把 proxyOp->chunkSteps、sliceSteps、chunkSize 和 `sliceSize = chunkSize/chunkSteps*sliceSteps` 一起写出。Proxy 用这些值决定 request 分片和 nsteps。",
          "Ring SIMPLE 才使用 Task 的可配置 chunkSteps/sliceSteps；其他组合通常在此处按 1 step 处理或使用协议专属逻辑。",
        ],
      },
      {
        eyebrow: "Device loop",
        title: "genericOp 不会机械平均 nelem",
        paragraphs: [
          "ProtoSimple 先取 `stepSize * StepPerSlice` 作为容量基线，再用 `max(ceil(nelem/(16*SlicePerChunk))*16, capacity/32)` 选择 sliceSize，兼顾均分、16 元素对齐和最小流水粒度。",
          "循环每次再执行 `min(sliceSize, nelem-offset)`，所以最后一个 Slice 可更小；空 Slice 仍需执行 wait/post 以保持所有线程和 Peer 的 step 一致。",
        ],
      },
      {
        eyebrow: "Tradeoff",
        title: "更细 Slice 为什么不是永远更快",
        paragraphs: [
          "较小 sliceSteps 能更早把前一部分数据交给下一跳或网络，实现更深流水；但每 Slice 都有 wait、barrier、fence、post 和可能的网络 request 开销。",
          "chunkSteps/sliceSteps 是延迟与吞吐折中，必须与协议 Buffer、算法步数和 Proxy 批量能力一起调。",
        ],
      },
    ],
    stateRows: [
      { phase: "Host 规划", reads: "chunkSize/chunkSteps/sliceSteps", action: "求名义 sliceSize", writes: "proxyOp 流水参数" },
      { phase: "模板实例", reads: "SlicePerChunk/StepPerSlice", action: "确定循环和 step 增量", writes: "编译期 Primitive 节奏" },
      { phase: "运行时切分", reads: "nelem/stepSize/对齐", action: "动态算 sliceSize", writes: "本 Slice workSize" },
      { phase: "同步推进", reads: "当前 step", action: "wait/copy/post", writes: "step += StepPerSlice" },
    ],
    invariants: [
      "计划层与设备模板对一个 Chunk 的总 step 消耗必须一致。",
      "所有 Slice 的有效 workSize 之和必须等于该轮传给 Primitive 的 nelem。",
      "即使尾部 Slice 为空，同步角色也必须按模板约定推进 step。",
    ],
  },

  "step-fifo": {
    framing: [
      "NCCL_STEPS 个物理槽位构成循环 Buffer，但 head/tail/step 使用不断增长的逻辑序号。发送方只有在消费者 head 足够前进时才能复用槽位，接收方只有在生产者 tail 发布后才能消费。",
      "在 GPU↔Proxy 路径中，GPU 和 Host 观察同一逻辑协议，但 send/recv 方向对 head/tail 的拥有者不同。精读时必须先确定当前角色是生产者还是消费者。",
    ],
    mechanism: [
      { label: "发送等待空位", detail: "head + NCCL_STEPS ≥ step + StepPerSlice", actor: "gpu" },
      { label: "计算物理槽", detail: "slot = step % NCCL_STEPS", actor: "memory" },
      { label: "写入数据/size", detail: "先写 payload，再发布进度", actor: "gpu" },
      { label: "接收等待 tail", detail: "tail ≥ step + StepPerSlice", actor: "control" },
      { label: "消费并推进 head", detail: "释放槽位供生产者再次使用", actor: "transport" },
    ],
    walkthrough: [
      {
        eyebrow: "Wait",
        title: "waitPeer 的不等式表达背压",
        paragraphs: [
          "发送角色读取远端/共享 head，并将 NCCL_STEPS 加到可用窗口：只要消费者没有落后超过环大小，就能继续写。接收角色则直接等待 tail 达到所需 step。",
          "循环中持续检查 abort，避免对端失败后 GPU 无限自旋。connStepCache 减少每次都访问系统内存的成本。",
        ],
      },
      {
        eyebrow: "Publish",
        title: "数据可见必须先于 tail/head 更新",
        paragraphs: [
          "生产者写数据和 connFifo size 后，通过 barrier/fence 确保 payload 对对端可见，再由 postPeer 推进 tail。消费者完成读取后推进 head。",
          "如果先发布计数再写数据，对端可能看到“已就绪”却读取旧内容；这是协议最重要的不变量之一。",
        ],
      },
      {
        eyebrow: "Proxy",
        title: "网络 Proxy 如何加入同一个环",
        paragraphs: [
          "Send Proxy 等 GPU 发布 size/tail 后取对应 slot 发网络，完成后推进 GPU 可见 head；Recv Proxy 先把网络数据放入 slot，必要时 flush，再推进 tail 让 GPU 读取。",
          "posted/transmitted/done 是 Proxy 自身的细化状态，但最终仍受 Connector step 环约束。",
        ],
      },
    ],
    stateRows: [
      { phase: "预留", reads: "head/tail 与当前 step", action: "等待安全窗口", writes: "获得 slot 使用权" },
      { phase: "定位", reads: "step 与 stepSize", action: "取模并计算地址", writes: "slot pointer" },
      { phase: "生产", reads: "用户/上游数据", action: "写 payload + fence", writes: "Buffer/size" },
      { phase: "发布/回收", reads: "完成状态", action: "推进 tail 或 head", writes: "下一逻辑 step 可用" },
    ],
    invariants: [
      "生产者不能覆盖消费者尚未释放的槽位。",
      "进度计数的可见性必须晚于对应 payload 的可见性。",
      "step 单调增长；取模只用于地址，不用于比较新旧进度。",
    ],
  },

  "simple-buffer": {
    framing: [
      "SIMPLE Primitive 围绕一组可变数据指针工作：默认指向内部 step Buffer，Direct/注册/offset 模式可以把它替换为用户 Buffer 或 connFifo 指定位置。genericOp 的主体不需要知道具体 Transport。",
      "一次 Slice 的固定骨架是 waitPeer → 建立 src/dst 指针 → reduceCopy → barrier/fence → postPeer。",
    ],
    mechanism: [
      { label: "waitPeer", detail: "等待 step 并解析 Direct/FIFO/内部 Buffer 指针", actor: "control" },
      { label: "设置用户 src/dst", detail: "Input/Output 加当前 offset", actor: "memory" },
      { label: "reduceCopy", detail: "线程协作加载、归约并写多个目的地", actor: "gpu" },
      { label: "同步与 fence", detail: "保证所有 worker 完成且数据可见", actor: "gpu" },
      { label: "postPeer", detail: "推进连接 step/head/tail", actor: "transport" },
    ],
    walkthrough: [
      {
        eyebrow: "Pointer selection",
        title: "同一 Primitive 为什么能覆盖 P2P、SHM 和 NET",
        paragraphs: [
          "waitPeer 根据 flags 选择 ptrs：普通模式使用 connEltsFifo + slot×connStepSize；ConnFifo offset 模式使用每 step offset；DirectRead/Write 使用 directBuff；NetReg 可直接指向注册输出。",
          "Transport 初始化只需正确填 ncclConnInfo 和 flags，算法代码继续调用相同 send/recv/reduceCopy API。",
        ],
      },
      {
        eyebrow: "Data path",
        title: "reduceCopy 把拷贝和归约统一",
        paragraphs: [
          "模板参数描述源和目的数量、是否使用输入/输出 Buffer、是否 pre-op/post-op。worker 线程以向量化 load/store 处理当前 workSize，可同时从多个 recv Peer 归约并发往多个 send Peer。",
          "某些 Direct 场景 src 与 dst 已是同一地址，代码会识别并跳过冗余复制，但仍保持必要的发送或同步。",
        ],
      },
      {
        eyebrow: "Visibility",
        title: "Barrier 与系统级可见性各管一层",
        paragraphs: [
          "subBarrier/barrier 协调同一 block 中 worker 与等待/发布角色，防止部分线程尚未完成数据访问就推进 step。",
          "跨 GPU、Host memory 或 NIC 的可见性还需 volatile/system fence 或协议特定操作，单纯 block barrier 不能替代设备间内存顺序。",
        ],
      },
    ],
    stateRows: [
      { phase: "等待/选址", reads: "conn flags、step、FIFO", action: "waitPeer 并解析 ptr", writes: "srcs/dsts" },
      { phase: "本地地址", reads: "userInput/userOutput/offset", action: "设置本 Slice 指针", writes: "group shared pointers" },
      { phase: "计算", reads: "多源数据与 redOp", action: "reduceCopy", writes: "一个或多个目的 Buffer" },
      { phase: "发布", reads: "barrier/fence 完成", action: "postPeer", writes: "连接进度" },
    ],
    invariants: [
      "指针模式必须与 Connector flags、注册资源和算法 Direct 参数一致。",
      "所有 worker 完成数据访问前不能发布 Slice 完成。",
      "genericOp 的 step 推进必须与 Proxy 对相同 Slice 的解释一致。",
    ],
  },

  "ll-buffers": {
    framing: [
      "LL 和 LL128 把同步标记嵌入传输行，让接收方按行确认数据到达，而不是主要依赖 SIMPLE 的独立 tail 发布。它们用部分物理带宽换取更细的可见性和较低启动延迟。",
      "两者都不是“小号 SIMPLE”。行布局、flag 生成、读写指令和有效载荷换算都由各自 Primitive 特化实现。",
    ],
    mechanism: [
      { label: "将 payload 分成行", detail: "LL line 或 LL128 128-byte line", actor: "gpu" },
      { label: "生成 step flag", detail: "逻辑 step 编码为本轮可见标记", actor: "control" },
      { label: "写数据与 flag", detail: "协议特定 store 保证顺序", actor: "gpu" },
      { label: "接收方轮询 flag", detail: "逐行确认属于当前 step", actor: "transport" },
      { label: "解码/归约 payload", detail: "跳过 flag 元素并写用户结果", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "LL",
        title: "LL 行为何只有约一半有效数据",
        paragraphs: [
          "LL 使用 ncclLLFifoLine 一类数据/flag 对组织，每次发送把 payload 与当前 flag 一起写入。接收端持续检查 flag，匹配后才读取数据。",
          "Host chunkSize 对 LL 除以 2，正是为了把物理 Buffer 容量换算成可承载的用户数据量。",
        ],
      },
      {
        eyebrow: "LL128",
        title: "LL128 如何改善有效载荷率",
        paragraphs: [
          "LL128 以固定行宽组织多个数据元素和少量同步元素，有效比例由 NCCL_LL128_DATAELEMS/NCCL_LL128_LINEELEMS 决定，高于 LL。",
          "它对对齐、内存路径和架构更敏感，因而 tuning 中会根据 path type 和计算能力决定是否启用。",
        ],
      },
      {
        eyebrow: "Progress",
        title: "行 flag 与 head/tail 的关系",
        paragraphs: [
          "行内 flag 负责当前行数据是否属于预期 step，连接级 step/head 仍用于 Buffer 窗口和长期进度管理。二者不是互斥的同步系统。",
          "协议完成一个 chunk 后同样要使发送和接收逻辑 step 前进，避免循环 Buffer 覆盖。",
        ],
      },
    ],
    stateRows: [
      { phase: "编码", reads: "payload 与当前 step", action: "构造数据/flag 行", writes: "协议行" },
      { phase: "传输", reads: "行与远端 Buffer", action: "协议 store", writes: "远端物理行" },
      { phase: "确认", reads: "行内 flag", action: "轮询匹配预期 step", writes: "该行可消费" },
      { phase: "解码", reads: "有效数据元素", action: "copy/reduce 并推进", writes: "用户/下游数据与 step" },
    ],
    invariants: [
      "接收方只有在 flag 匹配当前逻辑 step 时才能消费该行。",
      "chunkSize 必须按协议有效载荷比例换算和对齐。",
      "启用 LL128 前必须满足其平台路径和内存顺序要求。",
    ],
  },

  "worked-example": {
    framing: [
      "下面固定一个 Connector 和一个 Channel，只演示数量关系：SIMPLE 总 Buffer=4 MiB、NCCL_STEPS=8、chunkSteps=4、sliceSteps=1。于是 stepSize=512 KiB，计划最大 chunkSize=2 MiB，名义每 Chunk 4 个 Slice。",
      "这只是 Buffer 上限样例。真实代码仍会按消息大小、算法、协议 grain、Tuner、剩余元素和线程对齐收缩。",
    ],
    mechanism: [
      { label: "4 MiB 总 Buffer", detail: "一个 SIMPLE Connector 的协议容量", actor: "memory" },
      { label: "÷ 8 slots", detail: "NCCL_STEPS=8", actor: "control" },
      { label: "512 KiB / step", detail: "每个物理槽位基础容量", actor: "memory" },
      { label: "× 4 chunkSteps", detail: "最大 Chunk 占 4 个 step", actor: "gpu" },
      { label: "2 MiB / Chunk", detail: "规划层 Buffer ceiling", actor: "gpu" },
      { label: "÷ 4 Slices", detail: "sliceSteps=1，名义 512 KiB/Slice", actor: "transport" },
    ],
    walkthrough: [
      {
        eyebrow: "Arithmetic",
        title: "先计算 Buffer 能容纳的上限",
        paragraphs: [
          "`stepSize = 4 MiB / 8 = 512 KiB`。Ring SIMPLE 使用 `chunkSize = stepSize × chunkSteps = 2 MiB`。`sliceSize = chunkSize/chunkSteps×sliceSteps = 512 KiB`。",
          "`SlicePerChunk = chunkSteps/sliceSteps = 4`，所以处理一个满 Chunk 时最多执行四轮 wait/reduceCopy/post，每轮逻辑 step 加一。",
        ],
      },
      {
        eyebrow: "Tail case",
        title: "若当前真实 Chunk 只有 600 KiB",
        paragraphs: [
          "ProtoSimple 不会强制写满四个 512 KiB 槽。它根据 nelem 和 SlicePerChunk 计算更合适的 sliceSize，并以 16 元素对齐；前几个 Slice 分担有效数据，最后可为空。",
          "空 Slice 仍可能执行同步推进，以保证模板规定的总 step 数在所有 Peer/线程角色上相同。",
        ],
      },
      {
        eyebrow: "Channels",
        title: "增加 Channel 改变什么、不改变什么",
        paragraphs: [
          "若从 1 个 Channel 增加到 4 个，loopSize 约按 Channel 数扩大，消息区间分给更多 block 并行处理。",
          "单条 Connector 的 4 MiB 总 Buffer 和 512 KiB stepSize 不会因此自动变成四分之一；变化的是每个 Channel 分到多少 chunk 以及需要多少 loop。",
        ],
      },
    ],
    stateRows: [
      { phase: "分槽", reads: "4 MiB 与 8 steps", action: "相除", writes: "512 KiB stepSize" },
      { phase: "Chunk 上限", reads: "512 KiB 与 chunkSteps=4", action: "相乘", writes: "2 MiB chunkSize" },
      { phase: "Slice 名义值", reads: "2 MiB/4×1", action: "换算", writes: "512 KiB sliceSize、4 slices" },
      { phase: "运行收缩", reads: "真实剩余量/对齐", action: "动态切 Slice", writes: "每轮 workSize" },
    ],
    invariants: [
      "示例中的 2 MiB 是协议 Buffer ceiling，不保证每个算法 Chunk 都达到该值。",
      "四个 Slice 消耗四个逻辑 step，但只占循环 Buffer 八个槽中的一个滑动窗口。",
      "Channel 数影响数据并行分片，不直接改变单 Connector stepSize。",
    ],
  },

  "kernel-generation": {
    framing: [
      "NCCL 设备代码包含 collective、归约操作、datatype、algorithm、protocol 等多个模板维度。若完全运行时分支，Kernel 会臃肿；若实例化笛卡尔积，编译时间和二进制又不可控。",
      "生成脚本选择实际支持的组合，建立 devFuncId 与已编译模板实例之间的稳定映射。Host Planner 把选择结果编码进 Work，GPU 再通过该编号分发。",
    ],
    mechanism: [
      { label: "枚举支持组合", detail: "collective × op × type × algo × proto", actor: "host" },
      { label: "生成实例列表", detail: "generate.py 裁剪无效或可归并组合", actor: "control" },
      { label: "编译模板函数", detail: "生成 RunWorkBatch/RunWorkColl/Primitive 实例", actor: "gpu" },
      { label: "分配 devFuncId", detail: "Host 与 Device 共享编号语义", actor: "memory" },
      { label: "Kernel 运行分发", detail: "Work funcId 定位设备函数", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Generation",
        title: "构建阶段先裁剪组合空间",
        paragraphs: [
          "src/device/generate.py 读取 collective/algorithm/protocol 支持关系，生成设备源文件、函数声明与构建列表。某些操作或类型可以通过通用实现共享实例。",
          "这样运行时无需动态实例化 C++ 模板；CUDA 编译器只为生成列表中的组合产出代码。",
        ],
      },
      {
        eyebrow: "Identity",
        title: "devFuncId 必须同时被 Host 和 Device 理解",
        paragraphs: [
          "Host 的 ncclDevFuncId 根据 func、redOp、datatype、algorithm、protocol 得到编号，schedule 阶段把它写入 Batch/Plan。设备 common 代码用同一编号规则定位函数表或分发分支。",
          "若某组合没有生成实体，调优和支持矩阵就必须保证它永远不会成为可选 Work。",
        ],
      },
      {
        eyebrow: "Launch",
        title: "kernelFn 与 devFuncId 是两级选择",
        paragraphs: [
          "Plan 会根据 Work 组合选择可执行的 kernelFn，常见为统一 Kernel 入口或特化入口；进入 Kernel 后，Batch 的 funcId 再决定具体 RunWorkBatch 模板。",
          "这种两级结构允许一个 Kernel 处理多个兼容 Work，同时为某些高级路径使用专属 Kernel。",
        ],
      },
    ],
    stateRows: [
      { phase: "代码生成", reads: "支持矩阵与模板定义", action: "枚举/裁剪组合", writes: "生成源与函数列表" },
      { phase: "编译", reads: "生成实例", action: "NVCC 编译", writes: "设备函数/符号" },
      { phase: "Host 编码", reads: "Task algo/proto/type/op", action: "ncclDevFuncId", writes: "Batch funcId" },
      { phase: "Device 分发", reads: "funcId/kernelFn", action: "调用对应实例", writes: "算法执行" },
    ],
    invariants: [
      "Host 编码和 Device 解码必须使用同一 devFuncId 枚举规则。",
      "未生成的组合必须在调优/规划阶段被过滤。",
      "一个 Batch 的 work layout 必须与其 funcId 期待的设备类型一致。",
    ],
  },

  "kernel-main": {
    framing: [
      "ncclKernelMain 是通用 GPU 执行入口。每个 CUDA block 被映射到一个活动 Channel，先把 ncclKernelComm、ncclDevChannel 和 Work Batch 元数据装入共享内存，再循环执行该 Channel 的 Work。",
      "blockIdx.x 并不总是等于真实 Channel id；Plan 的 channelMask 可能稀疏，设备入口需要把紧凑 block 索引映射到被置位的 Channel。",
    ],
    mechanism: [
      { label: "读取 Kernel args", detail: "comm、Work 存储、channelMask 等", actor: "gpu" },
      { label: "映射 block→Channel", detail: "从 mask 找第 blockIdx 个置位 bit", actor: "topology" },
      { label: "初始化 shared comm/channel", detail: "加载 Rank、Peer、abortFlag 和 Work", actor: "memory" },
      { label: "循环 Work Batch", detail: "按 workType/funcId 调 RunWorkBatch", actor: "gpu" },
      { label: "推进 Batch 链", detail: "沿 Header 数组的 nextJump 加载下一批", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Context",
        title: "KernelComm 是 ncclComm 的设备精简镜像",
        paragraphs: [
          "Host ncclComm 包含大量线程、队列和插件对象，不能直接给 GPU。ncclKernelComm 只保留 rank/nRanks、Channel 表、abortFlag、profiling 和设备执行需要的配置。",
          "ncclDevChannel 再提供当前 Channel 的 Peer Connector、Ring/Tree/NVLS 结构和 workCounter；Kernel 会在执行中更新 Channel 级 profiling 进度。",
        ],
      },
      {
        eyebrow: "Block mapping",
        title: "为什么 grid.x 只等于活动 Channel 数",
        paragraphs: [
          "ncclLaunchKernel 用 countOneBits(plan->channelMask) 作为 grid.x，避免为空 Channel 启动 block。Kernel 按 mask 把 blockIdx 映射回真实 channelId。",
          "随后整个 block 固定处理该 Channel 的 Batch，因此 Connector、Ring index 和 offset 都以 channelId 为边界。",
        ],
      },
      {
        eyebrow: "Loop",
        title: "一个 Kernel 如何处理多个操作",
        paragraphs: [
          "共享内存加载当前 ncclDevWorkBatch 后，设备入口检查 workType 和 funcId，调用相应 RunWorkBatch。完成后沿 Header 数组的 nextJump 获取下一 Batch，直到 nextJump=0。",
          "这使 Host 可以把多个小 collective 聚合在一次 Kernel 发射中，减少 Launch 延迟，同时保持每个 Channel 的执行顺序。",
        ],
      },
    ],
    stateRows: [
      { phase: "入口", reads: "ncclDevKernelArgs", action: "加载 comm/work 元数据", writes: "shared ncclShmem" },
      { phase: "Channel 映射", reads: "blockIdx/channelMask", action: "选择真实 channelId", writes: "shared channel" },
      { phase: "Batch 执行", reads: "workType/funcId/work offset", action: "RunWorkBatch", writes: "用户数据与连接 step" },
      { phase: "前进/结束", reads: "nextJump/终止标记", action: "加载下一批或退出", writes: "workCounter/Kernel 完成" },
    ],
    invariants: [
      "一个 block 的所有线程必须对当前 Channel 和 Batch 保持一致。",
      "Channel mask 映射必须与 Host Launch grid 和 Plan 编码完全对应。",
      "Batch 切换前，前一个 Work 的 block 级同步和连接进度必须完成。",
    ],
  },

  "work-batch-device": {
    framing: [
      "ncclDevWorkBatch 是设备调度头，告诉 Kernel 后面的字节应按哪种 Work 类型和哪个函数解释；ncclDevWorkColl/P2p 才保存用户地址、count 和具体操作参数。",
      "Work 存储可能在 Kernel args、普通 FIFO 或 persistent Buffer 中。offsetBase/offsetBitset 定位 Work 字节，nextJump 则只链接同一 Channel 的 Batch Header。",
    ],
    mechanism: [
      { label: "加载 Batch header", detail: "workType、funcId、offset、nextJump", actor: "memory" },
      { label: "选择 Work 布局", detail: "Coll/RegColl/P2p/Rma 等设备结构", actor: "control" },
      { label: "遍历 Work elements", detail: "按 Batch count/边界读取连续描述", actor: "gpu" },
      { label: "调用 RunWorkBatch", detail: "把 Work 交给 RunWorkColl/算法模板", actor: "gpu" },
      { label: "跳到下一 Batch", detail: "沿 Header 数组的 nextJump 继续本 Channel", actor: "memory" },
    ],
    walkthrough: [
      {
        eyebrow: "Header",
        title: "Batch 为什么保存 workType 和 funcId",
        paragraphs: [
          "workType 决定字节布局和入口类别，funcId 决定 collective 模板实例。Host 只有在两者兼容时才把连续 Work 聚进同一 Batch。",
          "P2P 还带 epoch 等防挂信息；注册 collective 的 Work 类型需要额外解释 handle/offset。",
        ],
      },
      {
        eyebrow: "Storage",
        title: "三种 Work 存储的读取方式",
        paragraphs: [
          "小 Plan 可把 Work 直接放进 Kernel args；普通非捕获 Plan 使用循环 FIFO；CUDA Graph 使用 persistent 存储。finishPlan 选择最终类型并填 Kernel args。",
          "设备加载函数根据 storage type 选择参数区或 workBuf，再用 offsetBase、offsetBitset 与 workMask 定位 Work。nextJump 的单位是 Batch Header 索引，只负责连接当前 Channel 的下一批。",
        ],
      },
      {
        eyebrow: "Reclaim",
        title: "FIFO 完成位置如何回到 Host",
        paragraphs: [
          "当前版本由 ncclLaunchFinish 记录 Kernel 完成事件；事件回调执行时，才把 comm->workFifoConsumed 推进到此前已提交的 workFifoProduced。结构体里的 workFifoDone 在这条路径中没有被读写。",
          "这与连接协议的 head/tail 不同：前者管理 Work 描述 FIFO，后者管理每条 Connector 的数据 Buffer。",
        ],
      },
    ],
    stateRows: [
      { phase: "Host 编码", reads: "Work 类型与 funcId", action: "聚合 Batch 并对齐", writes: "Batch + Work bytes" },
      { phase: "设备定位", reads: "workStorageType/base/offset", action: "loadWorkBatchToShmem", writes: "当前 Batch 指针" },
      { phase: "解释执行", reads: "workType/funcId", action: "解析连续 Work", writes: "算法调用参数" },
      { phase: "完成回收", reads: "FIFO 结束位置/Event", action: "发布 consumed", writes: "Host 可复用区间" },
    ],
    invariants: [
      "Batch header 与后续 Work 字节布局必须一致。",
      "设备读取期间 Host 不能覆盖 FIFO 或释放 persistent Work。",
      "Work FIFO 进度与数据 Connector step 是独立的两套循环状态。",
    ],
  },

  "algorithm-kernels": {
    framing: [
      "算法模板决定“哪一块数据在第几步从哪个 Peer 到哪个 Peer”；Primitive 决定“这次收发/归约怎样用线程和协议完成”。把两层分开后，Ring、Tree、PAT、NVLS 的差异会集中在 offset 和调用顺序。",
      "AllReduce Ring 是最好的贯穿样例：ReduceScatter 让每块数据绕环归约到拥有者，AllGather 再绕环传播最终分块。",
    ],
    mechanism: [
      { label: "Work 初始化", detail: "读取 count、chunk、Channel、Rank 与算法结构", actor: "gpu" },
      { label: "计算本轮 offset", detail: "loop/channel/rank position 决定数据块", actor: "topology" },
      { label: "ReduceScatter", detail: "recvReduceSend 多步，最后 recvReduceCopy", actor: "gpu" },
      { label: "AllGather", detail: "send/recvCopySend 多步，最后 recv", actor: "transport" },
      { label: "进入下一 Loop", detail: "gridOffset += loopSize 直到覆盖消息", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Ring",
        title: "Ring AllReduce 两阶段的数据所有权",
        paragraphs: [
          "每个 Channel 的 userRanks 定义环顺序。ReduceScatter 中，Rank 先发送一个 chunk，随后每步接收前驱 chunk、与本地对应片段归约并发给后继；最后一步把归约完成的 chunk 写入自己的输出。",
          "AllGather 再发送自己的最终 chunk，并逐步接收其他 Rank 已完成 chunk 写入输出，直到所有分片齐全。",
        ],
      },
      {
        eyebrow: "Tree",
        title: "Tree 用 up/down 表达层级阶段",
        paragraphs: [
          "Tree AllReduce 向上阶段从 children 接收并归约，向 parent 发送；root 得到结果后向下广播，非 root 从 parent 接收并向 children 转发。",
          "Tree 深度约为对数级，降低小消息步数，但每个节点可能有多源/多目的，Primitive Fan 和线程同步更复杂。",
        ],
      },
      {
        eyebrow: "Other algorithms",
        title: "PAT、NVLS、CollNet 改变拓扑而非 Work 总框架",
        paragraphs: [
          "PAT 根据位模式选择 partner 和数据范围；NVLS 使用 multicast/multimem primitive；CollNet 把一部分归约交给网络插件。",
          "它们仍从 ncclDevWorkColl 获得用户地址和 chunk 参数，并在设备入口下调用对应模板或专属 Kernel。",
        ],
      },
    ],
    stateRows: [
      { phase: "数据定位", reads: "Work/Channel/Rank/loop", action: "计算 offset/nelem", writes: "当前算法块" },
      { phase: "通信步骤", reads: "prev/next 或 up/down", action: "按 pattern 调 Primitive", writes: "中间协议 Buffer" },
      { phase: "本地归约", reads: "接收数据与本地输入", action: "RedOp reduceCopy", writes: "部分/最终结果" },
      { phase: "完成循环", reads: "gridOffset/count", action: "前进到下一 loop", writes: "完整用户输出" },
    ],
    invariants: [
      "所有 Rank 必须使用同一算法步骤和 chunk 轮转，否则 Connector step 会错位。",
      "每个输出元素必须恰好包含 collective 定义要求的所有输入。",
      "算法只调用与 Channel 已建立 Peer 关系兼容的 Primitive。",
    ],
  },

  "primitives-interface": {
    framing: [
      "Primitives 是算法与 Transport/协议之间的设备抽象。模板参数绑定 T、RedOp、Fan、Direct、Proto 和 P2P/Net offload 能力；构造函数从当前 Channel 的 Peer 表取得 ncclConnInfo。",
      "算法看到的是 send、recv、copySend、recvReduceSend、recvReduceCopy 等语义操作，而不是 IPC handle、SHM 地址或网络 request。",
    ],
    mechanism: [
      { label: "构造 Fan", detail: "确定 recvPeers/sendPeers 与扇入扇出", actor: "topology" },
      { label: "加载 Connector", detail: "channel.peers[peer].send/recv[connIndex]", actor: "transport" },
      { label: "分配线程角色", detail: "WaitRecv/WaitSend/Post/Worker", actor: "gpu" },
      { label: "暴露组合操作", detail: "send/recv/reduce/copy 映射 genericOp", actor: "api" },
      { label: "析构同步", detail: "对齐 step 并保证 block 退出一致", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Fan",
        title: "Fan 描述一个 Primitive 的连接形状",
        paragraphs: [
          "FanSymmetric/FanAsymmetric 保存 recv/send Peer 数与 Rank。Ring 通常一收一发，Tree 可能多 child 收、一个 parent 发，或反向。",
          "模板上限允许编译器为源/目的数组和 reduceCopy 展开优化，运行时 fan.nrecv/nsend 决定实际有效数。",
        ],
      },
      {
        eyebrow: "Roles",
        title: "为什么线程不都做相同事情",
        paragraphs: [
          "少量线程负责轮询 head/tail、发布 step 或解析连接指针，worker 线程负责向量化 reduceCopy。Net device unpack 等路径还可能保留专门角色。",
          "角色通过 flags 和 group/barrier 编排；算法只需给出 nthreads 和 Peer 列表。",
        ],
      },
      {
        eyebrow: "API",
        title: "组合操作如何落到统一模板",
        paragraphs: [
          "send 等公开设备方法最终为 genericOp 选择 Recv/Send/Src/Dst、DirectRecv/DirectSend 模板布尔值。例如 recvReduceSend 同时从 Peer 读、加本地源并向下游写。",
          "大量分支因此在编译期消失，同一 genericOp 骨架支撑多种算法语义。",
        ],
      },
    ],
    stateRows: [
      { phase: "构造", reads: "Channel Peer/connIndex/Fan", action: "加载 ncclConnInfo 与初始 step", writes: "Primitive 线程共享状态" },
      { phase: "角色划分", reads: "nthreads/recv/send 数", action: "设置 flags/group/index", writes: "wait/post/worker 角色" },
      { phase: "语义调用", reads: "算法调用类型与 offset", action: "实例化 genericOp 参数", writes: "Slice 流水" },
      { phase: "退出", reads: "各连接 step", action: "对齐并同步", writes: "可进入下一算法步骤" },
    ],
    invariants: [
      "Primitive 加载的 Connector 必须与算法 Peer、方向和 connIndex 匹配。",
      "所有线程角色必须通过配对 barrier 保持控制流一致。",
      "构造和析构后的 step 必须与对端和 Proxy 对同一操作的步数一致。",
    ],
  },

  "generic-op": {
    framing: [
      "genericOp 是 Slice 级数据通路核心。模板布尔值决定是否从 Peer 接收、向 Peer 发送、包含用户源/目的和启用 Direct；运行时循环负责每个 Slice 的等待、地址选择、归约复制与发布。",
      "读它时应分成控制线程路径和 worker 数据路径，而不是从第一行按所有模板分支展开。",
    ],
    mechanism: [
      { label: "计算 Slice", detail: "从 nelem、SlicePerChunk 和 step 容量得到 workSize", actor: "control" },
      { label: "waitPeer", detail: "同步线程等待并设置 Peer src/dst", actor: "transport" },
      { label: "设置用户指针", detail: "Input/Output + srcIx/dstIx + offset", actor: "memory" },
      { label: "reduceCopy", detail: "worker 多源加载、RedOp、写多目的", actor: "gpu" },
      { label: "barrier + postPeer", detail: "全 block 完成后发布并推进 step", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Control",
        title: "waitPeer 先确保地址和数据状态有效",
        paragraphs: [
          "等待角色检查连接 step 窗口，必要时轮询 head/tail。随后根据 Direct、NetReg、ConnFifo offset 和内部 Buffer 模式设置 ncclShmem.groups[group].srcs/dsts。",
          "这些指针写入共享内存后，subBarrier 确保 worker 看到一致地址。",
        ],
      },
      {
        eyebrow: "Workers",
        title: "reduceCopy 是真正的数据计算热点",
        paragraphs: [
          "worker 对一个 Slice 的多个源执行向量化 load，按 RedOp 做预处理/归约/后处理，并写一个或多个目的地址。模板参数提供最大源/目的数量，运行时传入实际 fan 数。",
          "Direct 接收与目的相同等场景可跳过某次本地 copy；abort 后 workSize 置零，但控制协议仍需安全退出。",
        ],
      },
      {
        eyebrow: "Post",
        title: "发布进度前为何有多层同步",
        paragraphs: [
          "worker 完成后 barrier 让发布角色等待整个组；协议实现再执行必要 fence/flag store。postPeer 更新连接 step 和 head/tail。",
          "空 Slice 也走配对 wait/barrier/post 循环，保证 SlicePerChunk 固定时线程与对端不发生 step 分歧。",
        ],
      },
    ],
    stateRows: [
      { phase: "切片", reads: "nelem/offset/模板参数", action: "求本轮 workSize", writes: "Slice 范围" },
      { phase: "同步选址", reads: "conn step/flags/FIFO", action: "waitPeer", writes: "共享 srcs/dsts" },
      { phase: "数据计算", reads: "源指针/RedOp", action: "reduceCopy", writes: "目的数据" },
      { phase: "发布", reads: "barrier/fence", action: "postPeer", writes: "连接 step/head/tail" },
    ],
    invariants: [
      "worker 使用地址前必须等待同步线程完成指针发布。",
      "数据写入和必要 fence 完成前不能推进对端可见进度。",
      "所有线程必须执行匹配的 barrier 数量，包括空 Slice 路径。",
    ],
  },

  "protocol-specialization": {
    framing: [
      "Primitives 不是一个巨大的运行时 `switch(protocol)`。Proto 类型通过模板特化选择 prims_simple.h、prims_ll.h 或 prims_ll128.h 中不同的等待、Buffer 布局、load/store 和发布实现。",
      "算法与 RedOp 结构保持不变，协议特化改变数据怎样进入和离开 Peer Buffer。",
    ],
    mechanism: [
      { label: "Host 选择 protocol", detail: "Task 写 LL/LL128/SIMPLE 与 devFuncId", actor: "host" },
      { label: "分发模板实例", detail: "调用对应 Proto 特化 Primitives", actor: "gpu" },
      { label: "协议地址/编码", detail: "普通 step Buffer 或带 flag 行", actor: "memory" },
      { label: "协议同步", detail: "head/tail、行 flag、fence 规则", actor: "transport" },
      { label: "统一算法结果", detail: "最终仍写用户输出并推进逻辑 step", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Compile time",
        title: "Proto 参数怎样进入生成实例",
        paragraphs: [
          "设备函数生成时，algorithm/protocol 组合确定 `Primitives<..., ProtoSimple<...>>` 或 LL/LL128 对应特化。编译器看到完整模板参数，可以裁剪不需要路径。",
          "Host devFuncId 必须选择同一实例；设备运行时不会再把 SIMPLE Work 解释成 LL。",
        ],
      },
      {
        eyebrow: "Behavior",
        title: "三种特化最核心的行为差异",
        paragraphs: [
          "SIMPLE 使用 conn.buffs 中的连续 step 槽和 head/tail，适合 Direct/注册；LL 把数据与 flag 成对写；LL128 用固定行布局和更高 payload 比例。",
          "SliceSize、StepPerSlice、读写向量宽度和 memory fence 随特化改变，算法循环的通信语义不变。",
        ],
      },
      {
        eyebrow: "Extensions",
        title: "网络设备解包等能力如何接入",
        paragraphs: [
          "ConnInfo flags 和 devicePlugin handle 可以让 SIMPLE genericOp 在 reduceCopy 前调用 net device unpack；multimem 源/目的也通过模板参数进入。",
          "这些扩展仍必须遵循相同 wait/post 和 Slice 计数，避免破坏上层算法。",
        ],
      },
    ],
    stateRows: [
      { phase: "选择", reads: "算法成本结果", action: "固定 protocol", writes: "Task/devFuncId" },
      { phase: "实例化", reads: "生成组合", action: "选择 Proto 特化", writes: "设备函数" },
      { phase: "执行", reads: "ncclConnInfo 与协议 Buffer", action: "协议 load/store/sync", writes: "Slice 数据" },
      { phase: "统一完成", reads: "协议完成状态", action: "推进 logical step", writes: "算法下一步可执行" },
    ],
    invariants: [
      "Work protocol、Connector Buffer 和 Primitive 特化必须三者一致。",
      "协议内部优化不能改变算法观察到的元素顺序和归约语义。",
      "扩展路径必须保持既有 step、barrier 和错误检查契约。",
    ],
  },

  "direct-and-errors": {
    framing: [
      "Direct/registered 路径改变数据指针来源，允许 GPU 跳过内部 SIMPLE Buffer；它不取消同步协议。ptrExchange、connFifo mode、DirectRead/Write flags 和注册 handle 必须在两端一致。",
      "GPU 通信常在循环中等待远端进度，错误若只停留在 Host 状态，Kernel 会永久自旋。因此 abortFlag 被放进设备可见 comm，wait 循环定期检查。",
    ],
    mechanism: [
      { label: "Host 注册/判断 Direct", detail: "生成 regUsed、directFlags 与 handle", actor: "host" },
      { label: "交换用户指针语义", detail: "ptrExchange/offset 让对端定位 Buffer", actor: "memory" },
      { label: "Primitive 选择 Direct", detail: "DirectRead/Write 绕过内部 buff", actor: "gpu" },
      { label: "仍执行 wait/fence/post", detail: "保持 step 与数据可见性", actor: "transport" },
      { label: "轮询 abortFlag", detail: "错误时退出等待并传播异步状态", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Direct",
        title: "Direct Write 与 Direct Read 改变谁访问用户地址",
        paragraphs: [
          "Direct Write 让发送侧直接写接收用户 Buffer；Direct Read 让接收侧直接读发送用户 Buffer。双方通过连接初始化和 Work flags 确定模式。",
          "注册路径还可用 connFifo offset 指向已注册区域，避免每 Slice 交换裸指针。地址生命周期必须覆盖全部 GPU/Proxy 使用。",
        ],
      },
      {
        eyebrow: "Synchronization",
        title: "绕过 staging 不等于绕过协议",
        paragraphs: [
          "即使数据直接落到用户 Buffer，发送方仍要等待对端允许当前 step，数据写完后执行必要 fence，再发布进度。接收方也必须等完成标志。",
          "否则用户 Buffer 可能被下一轮覆盖，或下游算法在数据尚未全局可见时读取。",
        ],
      },
      {
        eyebrow: "Errors",
        title: "abort 如何打断设备等待",
        paragraphs: [
          "waitPeer 和网络等待循环维护 spins，并调用 checkAbort 读取 ncclShmem.comm.abortFlag。Host ncclCommAbort 或异步错误会设置相应标志。",
          "Kernel 观察到 abort 后将 workSize 置零或退出协议循环，Host 在后续 async error/CUDA 查询点获得错误；这不是普通同步返回模型。",
        ],
      },
    ],
    stateRows: [
      { phase: "Host 准备", reads: "Buffer 注册与连接能力", action: "选择 Direct 模式", writes: "Work flags/handle" },
      { phase: "设备选址", reads: "flags/ptrExchange/FIFO offset", action: "设置 directBuff", writes: "src/dst 指针" },
      { phase: "通信", reads: "direct pointer 与 step", action: "wait/read-write/fence/post", writes: "用户 Buffer 与进度" },
      { phase: "中止", reads: "abortFlag/async error", action: "打断自旋并安全退出", writes: "Kernel/comm 错误状态" },
    ],
    invariants: [
      "Direct 地址必须在所有 Rank/进程中以支持的方式映射并保持有效。",
      "Direct 只能消除中间复制，不能跳过 step 背压和内存可见性。",
      "所有潜在无限等待循环必须具有可观察的 abort 退出路径。",
    ],
  },

  "why-proxy": {
    framing: [
      "GPU 能直接执行 load/store 和轮询设备内存，但不能通用地调用用户态网络插件、管理 socket/file descriptor、创建插件 request 或执行 Host CUDA 控制 API。Proxy 把这些工作移到长期运行的 Host 线程。",
      "Proxy 不是所有数据路径的中转站。纯 P2P 映射通常由 GPU 直接搬数据；NET、CollNet、CE 和部分共享资源路径才需要持续 Host progress。",
    ],
    mechanism: [
      { label: "GPU 产生/等待 Slice", detail: "通过 connFifo、size、head/tail 表达意图", actor: "gpu" },
      { label: "Proxy 读取共享状态", detail: "定位本 step 的 Buffer 与有效长度", actor: "host" },
      { label: "调用插件异步 API", detail: "isend/irecv/iflush 等返回 request", actor: "network" },
      { label: "轮询 test", detail: "不阻塞 API 线程地推进多个 request", actor: "network" },
      { label: "回写完成进度", detail: "更新 head/tail 解除 GPU 背压", actor: "transport" },
    ],
    walkthrough: [
      {
        eyebrow: "Boundary",
        title: "哪些能力天然需要 Host",
        paragraphs: [
          "ncclNet 插件 ABI 由 Host 函数指针组成，通信对象和 request 是插件侧指针；listen/connect/accept、内存注册和 test 都不能由通用 CUDA Kernel 直接调用。",
          "Proxy 还承担跨进程资源所有权、PXN 代理 Rank、共享 netComm 和连接控制消息处理。",
        ],
      },
      {
        eyebrow: "Concurrency",
        title: "为什么不用用户 API 线程同步发送",
        paragraphs: [
          "若每个 Slice 都由调用 ncclAllReduce 的线程等待 GPU、执行网络 API、再等待完成，Host API 无法异步返回，也不能与 GPU 计算重叠。",
          "Progress 线程长期轮询多个活跃 Args/Sub，把等待拆成非阻塞状态机，GPU 与 NIC 可以流水并行。",
        ],
      },
      {
        eyebrow: "Non-universal",
        title: "如何判断一次操作是否真的走数据 Proxy",
        paragraphs: [
          "检查 connector.transportComm->proxyProgress 是否存在，以及 Planner 的 ncclProxySaveOp 是否返回 needed。P2P setup 可能通过 Proxy 分配内存，但运行时没有 ProxyOp。",
          "因此日志或源码中看到 proxySetup 不能直接推导数据经 Host staging；还要看 progress 回调和 Buffer 类型。",
        ],
      },
    ],
    stateRows: [
      { phase: "规划", reads: "Connector tcomm/proxyProgress", action: "判断是否需要 ProxyOp", writes: "Plan proxy queue" },
      { phase: "GPU 发布", reads: "用户数据与 conn step", action: "写 Buffer/size/tail", writes: "Host 可见请求" },
      { phase: "Host 进度", reads: "FIFO 与插件状态", action: "异步网络/CE 调用", writes: "request 状态" },
      { phase: "完成反馈", reads: "test/flush 结果", action: "推进 head/tail", writes: "GPU 可继续" },
    ],
    invariants: [
      "只有提供运行时 progress 回调的连接才需要每次操作的 ProxyOp。",
      "Proxy 不得阻塞用户 API 线程等待单个网络 request。",
      "GPU 与 Proxy 必须通过同一 step 和 Buffer 布局解释操作。",
    ],
  },

  "service-progress": {
    framing: [
      "Proxy 有两类线程职责：Service 线程处理低频控制 RPC，如 setup/connect/free/register；Progress 线程处理高频数据操作，持续调用 Transport proxyProgress。",
      "分离后，可能阻塞的连接握手不会污染数据状态机，数据进度也不需要为每个控制请求创建新线程。",
    ],
    mechanism: [
      { label: "Client 建本地控制连接", detail: "Rank 进程连接资源拥有者 Proxy", actor: "control" },
      { label: "Service 收 Msg", detail: "Setup/Connect/Free/RegMr 等消息", actor: "host" },
      { label: "执行 Transport callback", detail: "创建或修改 ProxyConnection resources", actor: "transport" },
      { label: "Progress 接收 Ops", detail: "从共享 pool 取出并合并 Args/Sub", actor: "memory" },
      { label: "循环 progressOps", detail: "Ready/Progress/None 状态推进", actor: "network" },
    ],
    walkthrough: [
      {
        eyebrow: "Service",
        title: "控制线程围绕 ProxyConnection 工作",
        paragraphs: [
          "ncclProxyService 从 UDS/socket 接收消息头和 payload，定位 connection pool 中的 ncclProxyConnection，再按消息类型调用 transport 的 proxySetup/proxyConnect/proxyFree 等回调。",
          "需要返回 handle、offset 或错误时，Service 将响应写回客户端；ncclProxyCallBlocking 在调用端同步等待该控制结果。",
        ],
      },
      {
        eyebrow: "Progress",
        title: "数据线程围绕 ProxyArgs 工作",
        paragraphs: [
          "ncclProxyProgress 从 nextOps pool 取新 Op，通过 ProxyAppend 组织成 Args/Sub，并把 Args 放入 active 列表。progressOps 调用 args->progress。",
          "回调必须非阻塞：一次只推进当前可做阶段，若 request 未完成就保留 ncclProxyOpProgress，下轮继续。",
        ],
      },
      {
        eyebrow: "Wakeup",
        title: "没有工作时如何避免永久忙轮询",
        paragraphs: [
          "Progress 根据 active Ops、idle 轮次和 condition variable 在忙轮询与休眠间切换；追加新 Op 时控制路径唤醒线程。",
          "Abort/stop 也必须唤醒休眠线程，否则销毁路径会等待一个永远不再检查退出标志的 Proxy。",
        ],
      },
    ],
    stateRows: [
      { phase: "控制请求", reads: "消息类型/connection id/payload", action: "Service dispatch", writes: "资源与响应" },
      { phase: "数据提交", reads: "共享 op pool/nextOps", action: "取出并 ProxyAppend", writes: "active Args" },
      { phase: "进度", reads: "Args state/Sub/request", action: "调用 proxyProgress", writes: "Progress/None 与计数" },
      { phase: "空闲/退出", reads: "active 数、stop/abort", action: "休眠、唤醒或销毁", writes: "线程生命周期状态" },
    ],
    invariants: [
      "Service 回调可以完成控制握手，但不能代替长期数据 progress。",
      "proxyProgress 单次调用不得无限阻塞，否则其他 Connector 会饿死。",
      "停止和新工作都必须能唤醒休眠线程。",
    ],
  },

  "proxy-connection": {
    framing: [
      "ncclProxyConnection 是 Proxy 侧某条 Transport 方向连接的控制对象，保存 tcomm、transportResources、shared 标志、append 指针和连接状态。它与 GPU 侧 ncclConnector 相关但不等同。",
      "PXN 情况下，目标 Proxy Rank 可能不是当前 Rank 所在进程；客户端先找到负责 NIC/资源的 Proxy，再把返回的连接描述写回本地 Connector。",
    ],
    mechanism: [
      { label: "确定 proxyRank", detail: "本 Rank、Peer 或 PXN 中间 Rank", actor: "topology" },
      { label: "ncclProxyConnect", detail: "建立到目标 Proxy 的本地 IPC 控制通道", actor: "control" },
      { label: "MsgSetup", detail: "创建 ncclProxyConnection 与本端 resources", actor: "transport" },
      { label: "交换 connectInfo", detail: "Bootstrap 在通信 Peer 间传递 handle", actor: "control" },
      { label: "MsgConnect", detail: "完成插件 comm/映射并返回 conn 结果", actor: "network" },
    ],
    walkthrough: [
      {
        eyebrow: "Routing",
        title: "为什么 proxyRank 可能变化",
        paragraphs: [
          "普通 NET 路径通常由本地 Rank 的 Proxy 使用所选 NIC。PXN 中，数据先经 P2P 到更靠近 NIC 的 GPU，其进程 Proxy 负责网络通信；共享模式也可能集中资源拥有者。",
          "ncclProxyConnect 根据 tpRank/proxyRank 建立或复用控制连接，使调用者无需与目标在同一进程。",
        ],
      },
      {
        eyebrow: "Callbacks",
        title: "setup/connect 如何在 Proxy 侧执行",
        paragraphs: [
          "Transport 的 Host connector setup 通过 MsgSetup 请求目标 Proxy 调 proxySetup。回调分配 sendNetResources/recvNetResources、listen handle 或共享 Buffer，并返回可交换描述。",
          "对端描述到达后 MsgConnect 再调 proxyConnect，可能多次尝试插件 connect/accept，最终形成数据 progress 所需资源。",
        ],
      },
      {
        eyebrow: "Linkage",
        title: "GPU Connector 与 ProxyConnection 怎样关联",
        paragraphs: [
          "本地 ncclConnector 保存 proxyConn 客户端句柄和设备 ncclConnInfo；ProxyConnection 保存插件/Host 私有 resources 与 progress 回调。",
          "两者通过 connection id、共享 FIFO/Buffer 地址和 op 中的 connection 指针对齐，销毁时必须分别释放并处理共享引用。",
        ],
      },
    ],
    stateRows: [
      { phase: "定位", reads: "Topo/PXN/PeerInfo", action: "选择 proxyRank", writes: "目标 Proxy" },
      { phase: "Setup RPC", reads: "transport/direction/参数", action: "创建 ProxyConnection", writes: "resources + response" },
      { phase: "Peer 交换", reads: "setup response", action: "Bootstrap 传递", writes: "对端描述" },
      { phase: "Connect RPC", reads: "对端描述", action: "proxyConnect", writes: "ready connection" },
    ],
    invariants: [
      "ProxyConnection 必须绑定正确 Transport 方向和资源拥有者。",
      "连接 id 在客户端和目标 Proxy 之间必须稳定唯一。",
      "GPU Connector 只能在 Proxy connect 结果和共享地址都有效后标记完成。",
    ],
  },

  "proxy-op": {
    framing: [
      "Planner 产生的 ncclProxyOp 是单条逻辑连接操作；ProxyAppend 将兼容 Op 合并成 ncclProxyArgs；Args 中每个 ncclProxySubArgs 保留一条 Connector 的独立 step 计数和 request 数组。",
      "合并的目的不是让不同 Connector 共用进度计数，而是让一次 progress 回调批量处理多个 Sub、共享 netComm 或 opCount。",
    ],
    mechanism: [
      { label: "ncclProxyOp", detail: "connection、opCount、nsteps、protocol 等", actor: "host" },
      { label: "写入共享 op pool", detail: "按目标 Peer 链接 nextOps", actor: "memory" },
      { label: "ProxyAppend", detail: "在同一 connection append 链上检查 shared/opCount", actor: "control" },
      { label: "形成 Args + Subs", detail: "共同回调，独立局部进度", actor: "network" },
      { label: "progress → None", detail: "全部 Sub done 后移除和回收", actor: "transport" },
    ],
    walkthrough: [
      {
        eyebrow: "Op",
        title: "逻辑 Op 从哪里获得步数",
        paragraphs: [
          "calcCollChunking 或 P2P 调度填写 nsteps、chunkSteps、sliceSteps、chunkSize、pattern、protocol 和 direction；ncclProxySaveOp 再绑定实际 ProxyConnection。",
          "opCount 把同一 collective 的不同 Channel/Peer 关联起来，也用于防止跨操作错误合并。",
        ],
      },
      {
        eyebrow: "Append",
        title: "ProxyAppend 的合并条件为何严格",
        paragraphs: [
          "当前源码的显式合并条件很窄：在同一 connection 的 append 链上，只有 connection->shared 为真且已有 args->opCount 等于新 op->opCount，才追加 Sub。",
          "protocol、pattern、chunk 节奏并不是 ProxyAppend 中逐项比较的条件；它们由同一逻辑操作和连接的调度不变量保证一致。条件不满足时会创建新 Args 并链接 nextPeer。",
        ],
      },
      {
        eyebrow: "Sub state",
        title: "发送与接收计数各表示哪一段",
        paragraphs: [
          "发送侧 posted 表示槽位已交给 GPU，transmitted 表示 isend 已成功取得 request，done 表示 test 已确认发送完成并可释放槽位。",
          "接收侧另有 received：posted 表示 irecv 已提交，received 表示网络到达，transmitted 表示可选 flush 完成且 tail 已发布，done 表示 GPU 已消费。",
        ],
      },
    ],
    stateRows: [
      { phase: "规划", reads: "Work/Connector/chunk 参数", action: "创建 ncclProxyOp", writes: "逻辑网络操作" },
      { phase: "跨进程提交", reads: "Op 与目标 peer pool", action: "链接 nextOps/通知", writes: "共享 pool 项" },
      { phase: "批量化", reads: "兼容 Args", action: "ProxyAppend/OpToArgs", writes: "Args/Sub" },
      { phase: "进度回收", reads: "Sub 计数/request", action: "progress/removeOp", writes: "完成与 free pool" },
    ],
    invariants: [
      "只有进度语义兼容的 Op 才能进入同一 Args。",
      "每个 Sub 的计数必须单调且不超过 nsteps。",
      "Args 不能在任一 Sub 尚有未完成 request 时回收。",
    ],
  },

  "net-send-progress": {
    framing: [
      "NET Send Proxy 是从 GPU 生产者到 NIC 消费者的桥。它先等待 GPU 发布某 step 的 size/Buffer，再调用 isend；request test 完成后才推进 head，让 GPU 复用槽位。",
      "状态机把“Buffer 已准备”“网络已提交”“网络已完成”分开，因此 posted、transmitted、done 不会总是同步增长。",
    ],
    mechanism: [
      { label: "向 GPU 发布槽位", detail: "posted 受 done+depth 控制", actor: "control" },
      { label: "等待 GPU Slice", detail: "读取 tail/connFifo.size 或协议 flag", actor: "gpu" },
      { label: "选择 Buffer/mhandle", detail: "Host staging、GDR、注册或 shared offset", actor: "memory" },
      { label: "调用 isend", detail: "成功返回 request 后 transmitted 前进", actor: "network" },
      { label: "test 后推进 head", detail: "done 前进并释放 GPU step 槽位", actor: "transport" },
    ],
    walkthrough: [
      {
        eyebrow: "Ready",
        title: "Send 何时认为一个 Slice 可发送",
        paragraphs: [
          "非 Direct 路径由 GPU 把有效字节写入 connFifo[slot].size 或更新 tail；Proxy 比较 posted/transmitted 与这些共享字段。size=-1/0 等值还可能表达未准备或空 Slice。",
          "注册/Direct 模式可从 offset/mhandle 定位用户 Buffer，但仍要等待 GPU 按 step 发布所有权。",
        ],
      },
      {
        eyebrow: "Request",
        title: "isend 返回不等于发送完成",
        paragraphs: [
          "插件 isend 可能暂时无法接受请求或返回异步 request。只有成功得到 request 才记录到 requests[slot] 并推进 transmitted。",
          "后续 test 返回 done 后，才能认为 NIC 不再访问 Buffer。若插件报错，状态机立即传播错误。",
        ],
      },
      {
        eyebrow: "Release",
        title: "为什么最后更新的是 head",
        paragraphs: [
          "发送 Buffer 的消费者是 NIC/插件，GPU 是生产者。网络完成后 Proxy 更新发送连接 head，告诉 GPU 环形槽已释放。",
          "若在 request 完成前更新 head，GPU 可能覆盖仍在 DMA 的数据，产生静默数据损坏。",
        ],
      },
    ],
    stateRows: [
      { phase: "发布生产窗口", reads: "posted/done/maxDepth", action: "给 GPU 预留 Slice", writes: "posted" },
      { phase: "等待生产", reads: "GPU tail/size/flag", action: "确认 Slice ready", writes: "可提交 Buffer" },
      { phase: "提交网络", reads: "Buffer/mhandle/size", action: "isend", writes: "request、transmitted" },
      { phase: "完成与释放", reads: "request", action: "test 后更新 head", writes: "done、GPU 可复用窗口" },
    ],
    invariants: [
      "GPU 未发布的 Slice 不能交给网络插件。",
      "request 完成前 Buffer 和 mhandle 必须保持有效且不可覆盖。",
      "head 只能按连续完成顺序单调推进。",
    ],
  },

  "net-recv-progress": {
    framing: [
      "NET Recv Proxy 的方向相反：先为未来 step 准备 Buffer 并调用 irecv，NIC 完成写入后可能执行 iflush，最后推进 tail 让 GPU 消费。",
      "Recv 必须尽早 posted 才能与远端 Send 匹配，但又不能领先 GPU head 超过 NCCL_STEPS 而覆盖未消费槽位。",
    ],
    mechanism: [
      { label: "等待空接收槽", detail: "根据 GPU head 控制 posted 窗口", actor: "gpu" },
      { label: "选择 Buffer/mhandle", detail: "Host/GDR/注册/shared 映射", actor: "memory" },
      { label: "调用 irecv", detail: "发布接收 request 并推进 posted", actor: "network" },
      { label: "test + optional iflush", detail: "确认 NIC 写入与 GPU 可见性", actor: "network" },
      { label: "发布 tail", detail: "GPU 获得可消费 Slice", actor: "transport" },
    ],
    walkthrough: [
      {
        eyebrow: "Posting",
        title: "接收请求为何在数据到达前创建",
        paragraphs: [
          "Proxy 在窗口允许时为 step 选择目标 Buffer，调用 irecv 并保存 request。插件可据此把远端 Send 匹配到正确 tag/size/Buffer。",
          "posted 不能超过 GPU 已释放 head + NCCL_STEPS，否则 NIC 可能写入 GPU 尚未处理的循环槽。",
        ],
      },
      {
        eyebrow: "Visibility",
        title: "test 完成后为什么有时还要 flush",
        paragraphs: [
          "某些 GDR 路径上，NIC DMA 完成对 Host/插件可见，不一定立即满足 GPU 读取的内存顺序。ncclTopoNeedFlush/插件能力决定是否调用 iflush。",
          "非 GDR Host staging 通常由 GPU 后续从 Host Buffer 读取，也需保证写入完成和 size 发布顺序。",
        ],
      },
      {
        eyebrow: "Publish",
        title: "tail 是对 GPU 的最终承诺",
        paragraphs: [
          "test 返回的实际长度保存在 sub->transSize，接收槽的 connFifo.size sentinel 被重置；flush 完成后 Proxy 通过顺序 fence 推进 tail。GPU waitPeer 观察 tail 后才执行 reduceCopy。",
          "空消息/尾 Slice也要以协议约定发布，确保双方 step 数一致。",
        ],
      },
    ],
    stateRows: [
      { phase: "预投递", reads: "GPU head 与窗口", action: "选择 slot 并 irecv", writes: "request、posted" },
      { phase: "网络完成", reads: "recv request", action: "test", writes: "received/transSize" },
      { phase: "可见性", reads: "GDR/flush 能力", action: "iflush/test", writes: "transmitted 资格" },
      { phase: "发布消费", reads: "连续完成 step", action: "fence 后更新 tail", writes: "GPU ready 窗口" },
    ],
    invariants: [
      "irecv 投递不能覆盖 GPU 尚未释放的环形槽。",
      "数据和 size 对 GPU 可见后才能发布 tail。",
      "接收 request/flush 完成顺序必须支持 tail 连续单调推进。",
    ],
  },

  "shared-network": {
    framing: [
      "多 Channel 若各自创建独立 netComm、注册整块 Buffer，会放大连接数、Host 内存和插件调用。NET 共享机制允许多个 Connector 复用通信对象或大 Buffer，再用 connectMap offset 和 Sub 状态隔离。",
      "共享减少资源不等于共享逻辑 step。每个 Channel/Connector 仍有自己的 Op/Sub 进度，只是底层内存 bank 或插件 comm 被复用。",
    ],
    mechanism: [
      { label: "选择共享策略", detail: "NET_SHARED_COMMS / NET_SHARED_BUFFERS", actor: "host" },
      { label: "proxySharedInit", detail: "创建共享 netComm、pool 或大块 Buffer", actor: "network" },
      { label: "构造 connectMap", detail: "Host/Device/Shared bank + offset", actor: "memory" },
      { label: "Connector 绑定视图", detail: "每个 Channel 得到自己的控制/数据偏移", actor: "transport" },
      { label: "批量 Progress", detail: "Args/Sub 合并插件请求但保持局部计数", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Memory map",
        title: "connectMap 为什么不用大量裸指针",
        paragraphs: [
          "网络资源可能包含 Host memory、Device memory、共享 pool 等多个 bank。connectMap 为 sendMem、recvMem、buffs、mhandles 记录 bank 类型、offset 和 size。",
          "映射完成后本地和 Proxy 可根据各自 bank 基址重建指针，避免跨进程传递不可用虚拟地址。",
        ],
      },
      {
        eyebrow: "Comms",
        title: "共享 netComm 的收益与约束",
        paragraphs: [
          "多个 Channel 到同一 Peer/NIC 可以复用插件通信对象，减少 connect/accept 数和插件内部 queue pair。Proxy 可把同 opCount 的 Sub 批量提交。",
          "插件必须支持相应并发/tag 语义；共享策略由网络属性和参数控制，不是所有插件都无条件启用。",
        ],
      },
      {
        eyebrow: "Isolation",
        title: "共享后如何避免 Channel 相互覆盖",
        paragraphs: [
          "每个 Connector 的 FIFO/step、Buffer offset、request slot 和 Sub posted/transmitted/done 仍独立。共享只发生在显式标注的资源层。",
          "释放使用引用计数或 owner 规则，任一 Channel 结束不能提前关闭其他 Channel 仍使用的 netComm/Buffer。",
        ],
      },
    ],
    stateRows: [
      { phase: "策略决定", reads: "插件属性/参数/Peer", action: "选择 shared comm/buffer", writes: "shared 标志" },
      { phase: "共享分配", reads: "总 Buffer/连接需求", action: "proxySharedInit", writes: "bank 基址/netComm" },
      { phase: "视图绑定", reads: "connectMap offset", action: "为 Connector 重建指针", writes: "独立 ncclConnInfo" },
      { phase: "批量与释放", reads: "Sub/refcount", action: "progress/release owner", writes: "共享资源生命周期" },
    ],
    invariants: [
      "每个 Channel 的 offset 和 step 状态必须互不覆盖。",
      "只有插件声明支持的通信对象才能安全共享。",
      "共享资源只能在最后一个使用者完成后释放。",
    ],
  },

  "proxy-failure": {
    framing: [
      "网络错误常在异步 request 的 test 阶段才出现，而不是 isend/irecv 调用点。Proxy 必须把插件错误、abortFlag 和 stop 状态传播到 communicator，并让仍在等待的 GPU 和线程退出。",
      "失败清理还要覆盖半建立连接、已注册内存、活跃 Args/Sub 和休眠线程，不能只关闭 socket。",
    ],
    mechanism: [
      { label: "检测错误", detail: "setup/connect/progress/test 返回非 success", actor: "network" },
      { label: "发布 async error", detail: "设置 comm/proxy 可见错误与 abortFlag", actor: "control" },
      { label: "停止新 Op", detail: "Service 拒绝/Progress 不再追加工作", actor: "host" },
      { label: "打断等待", detail: "唤醒线程，GPU checkAbort 退出轮询", actor: "gpu" },
      { label: "反向释放", detail: "request→mr→netComm→connection→线程", actor: "memory" },
    ],
    walkthrough: [
      {
        eyebrow: "Detection",
        title: "错误可能出现在哪些阶段",
        paragraphs: [
          "Service 的 listen/connect/accept/regMr 可以同步失败；Progress 的 isend/irecv/iflush/test 也可在请求已存在后失败。对端退出还可能表现为长时间无进度后的插件错误。",
          "每层返回 ncclResult_t，Proxy 主循环不能吞掉错误继续推进计数。",
        ],
      },
      {
        eyebrow: "Propagation",
        title: "如何让 GPU 和用户都看到失败",
        paragraphs: [
          "Proxy/comm 设置 asyncResult 和 abortFlag，GPU waitPeer/checkAbort 周期性读取设备可见标志并停止自旋。Host 用户通过 ncclCommGetAsyncError 或后续 API 获得状态。",
          "nonblocking communicator 中，原始 API 可能早已返回 success/inProgress，所以异步错误通道是必需的。",
        ],
      },
      {
        eyebrow: "Teardown",
        title: "退出顺序为什么仍然重要",
        paragraphs: [
          "先阻止新 Op 并终止 progress，确保插件不再访问 Buffer/mhandle；再注销 mr、关闭 sendComm/recvComm/listenComm，最后释放共享 pool 和连接。",
          "condition variable 必须唤醒休眠线程，活跃 Args 要标记停止或回收，避免 ncclCommAbort 卡在 join。",
        ],
      },
    ],
    stateRows: [
      { phase: "发现", reads: "回调/test/abort 状态", action: "捕获首个错误", writes: "Proxy 错误状态" },
      { phase: "传播", reads: "错误码", action: "设置 asyncResult/abortFlag", writes: "Host/GPU 可见失败" },
      { phase: "停流", reads: "stop/active Ops", action: "唤醒并停止追加/进度", writes: "无新 request" },
      { phase: "清理", reads: "资源拥有关系", action: "按依赖反向 free", writes: "线程和连接退出" },
    ],
    invariants: [
      "首个数据路径错误不能被后续轮询结果覆盖或忽略。",
      "所有等待路径必须能观察 abort/stop 并在有限时间内退出。",
      "插件仍可能访问的 Buffer/mhandle 不能提前注销或释放。",
    ],
  },

  collnet: {
    framing: [
      "CollNet 把节点内 GPU 数据汇聚到一个或多个 Head，再调用网络插件的集合 offload，最后在节点内分发。它是算法专属路径，不是普通 NET Transport 的自动替换。",
      "Chain 与 Direct 的核心差异是节点内连接形状：Chain 通过本地链/tree 接到网络 Head，Direct 允许多个 Head 并行承担数据分片，受本地 arity 限制。",
    ],
    mechanism: [
      { label: "搜索 CollNet 图", detail: "选择每节点 Head、intra 顺序与网络端点", actor: "topology" },
      { label: "建立虚拟 Peer", detail: "Channel 用 nRanks 等槽位表示 CollNet root", actor: "transport" },
      { label: "节点内聚合", detail: "GPU Primitive 把分片送到 Head", actor: "gpu" },
      { label: "插件 collective", detail: "CollNet reduce/allreduce 等网络 offload", actor: "network" },
      { label: "节点内分发", detail: "Head 将结果发送给本节点 GPU", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Enablement",
        title: "CollNet 需要图、插件和规模约束同时成立",
        paragraphs: [
          "初始化先检查 net plugin 是否提供 CollNet 接口和 reduction 支持，再搜索 COLLNET_CHAIN/DIRECT 图。maxLocalRanks、Head 数和配置开关也会过滤候选。",
          "ncclTopoTuneModel 和 updateCollCostTable 只有在 collNetSupport=1 时才为组合填成本。",
        ],
      },
      {
        eyebrow: "Setup",
        title: "ncclCollNetSetup 建立算法专属连接",
        paragraphs: [
          "函数围绕每个 Channel 的 Head 和虚拟 root Connector 进行 listen/connect，创建 CollNet plugin comm、注册 Buffer，并写入 collnetChain 或 collnetDirect 结构。",
          "普通 selectTransport 不会选中 CollNet；其 canConnect 对普通 p2p 场景保持 false，避免连接语义混淆。",
        ],
      },
      {
        eyebrow: "Execution",
        title: "Direct 和 Chain 如何影响 GPU/Proxy",
        paragraphs: [
          "Chain 的本地 GPU 沿链把数据送至 Head，Head 与网络 offload 串接；Direct 按 headRank/shift 把数据分散到多个 Head，降低单 Head 瓶颈。",
          "两者都需要 Proxy 调 CollNet 插件推进，chunkSize/nsteps 又必须与本地 Primitive 的分片一致。",
        ],
      },
    ],
    stateRows: [
      { phase: "能力", reads: "CollNet plugin/图/本地 Rank 数", action: "启用支持", writes: "collNet*Support" },
      { phase: "连接", reads: "Head/虚拟 Peer/Channel", action: "ncclCollNetSetup", writes: "plugin comm/Connector" },
      { phase: "本地阶段", reads: "用户 chunk 与 Head 映射", action: "gather/reduce", writes: "Head Buffer" },
      { phase: "网络与分发", reads: "Head Buffer/plugin request", action: "offload + scatter/broadcast", writes: "各 GPU 输出" },
    ],
    invariants: [
      "所有节点必须对 CollNet Head 数、Channel 和插件 collective 顺序一致。",
      "CollNet 只能通过专属连接和虚拟 Peer 使用，不能混入普通点对点选择。",
      "本地聚合分片与网络插件看到的 count/redOp 必须一致。",
    ],
  },

  nvls: {
    framing: [
      "NVLS 利用 NVLink SHARP/NVSwitch multicast：多个 GPU 把物理内存绑定到同一个 multicast object，设备代码通过 multimem 指令完成硬件辅助 reduce/load/store。",
      "每个 NVLS Head 需要 unicast 与 multicast 两类地址和 credit/Buffer。NVLS Tree 再把节点内 NVLS 域与跨节点 Tree/网络阶段连接起来。",
    ],
    mechanism: [
      { label: "搜索 NVLS Heads", detail: "图搜索选择本地 Head 与 Channel 数", actor: "topology" },
      { label: "创建 multicast group", detail: "cuMemCreate/MulticastCreate 与 device add", actor: "memory" },
      { label: "绑定物理内存", detail: "各 GPU UC allocation 绑定 MC offset", actor: "gpu" },
      { label: "映射 UC/MC 地址", detail: "写入 ncclNvlsSharedRes/Channel", actor: "transport" },
      { label: "NVLS Kernel", detail: "multimem reduce + broadcast，必要时接 Tree", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Capability",
        title: "NVLS 为什么强依赖平台",
        paragraphs: [
          "需要支持 cuMem multicast 的 CUDA/驱动、合适 GPU 架构与 NVSwitch/NVS 拓扑。图搜索在缺少 NVS 或计算能力不足时直接不给 NVLS 图。",
          "communicator 还要收齐本地 Rank 参与 multicast group；某 Rank 失败会使整个组绑定无法完成。",
        ],
      },
      {
        eyebrow: "Memory",
        title: "Unicast 与 Multicast 地址各做什么",
        paragraphs: [
          "每张 GPU 有自己的 UC Buffer/credit，multicast object 把对应物理内存区绑定成所有成员可访问的 MC 地址。设备通过 UC 写本地/点对点数据，通过 MC/multimem 执行聚合或广播。",
          "ncclNvlsSharedRes 允许 split/父子 comm 在满足条件时共享昂贵的 multicast 资源，并依靠引用计数管理。",
        ],
      },
      {
        eyebrow: "Hybrid",
        title: "NVLS 与 NVLS Tree 的边界",
        paragraphs: [
          "单节点 NVLS 可完成本地 collective；多节点 NVLS AllReduce 通常需要 CollNet 或网络层连接各节点结果。NVLS Tree 把本地 NVLS 高带宽阶段与跨节点 Tree 组合。",
          "调优模型分别计算 NVLS 和 NVLS_TREE 的带宽/延迟与 chunk 上限，运行期独立选择。",
        ],
      },
    ],
    stateRows: [
      { phase: "图与能力", reads: "NVS/compCap/cuMem/Rank", action: "选择 Head/Channels", writes: "nvlsSupport" },
      { phase: "组创建", reads: "本地 Rank 与总绑定 size", action: "创建/加入 multicast", writes: "MC handle" },
      { phase: "内存绑定", reads: "各 GPU UC allocation", action: "bind/map", writes: "UC/MC device pointers" },
      { phase: "执行", reads: "NVLS Work/Head/地址", action: "multimem 与跨节点阶段", writes: "collective 输出" },
    ],
    invariants: [
      "multicast group 的成员、size、offset 和绑定物理内存必须在本地 Rank 间一致。",
      "MC/UC 映射生命周期必须覆盖所有 NVLS Work 和注册引用。",
      "多节点 NVLS 必须具备匹配的跨节点聚合连接。",
    ],
  },

  pat: {
    framing: [
      "PAT 使用按位/轮次计算的伙伴通信，让每轮交换的数据范围成倍增长或缩小，AllGather/ReduceScatter 可在对数级轮次中完成关键通信，而不是 Ring 的线性 Rank 步数。",
      "PAT 的连接集合和设备算法必须使用同一 partner 规则。generic.cc 预先为可能的 prevPeer/nextPeer 建 Connector，运行时模板按 mask 选择本轮伙伴和数据区间。",
    ],
    mechanism: [
      { label: "初始化 mask/round", detail: "由 nranks、rank 和算法方向建立状态", actor: "control" },
      { label: "计算 partner", detail: "按位规则得到本轮 prev/next Peer", actor: "topology" },
      { label: "连接候选 Peer", detail: "ncclTransportPatConnect 建双向 Connector", actor: "transport" },
      { label: "交换增长数据区间", detail: "AG 扩散、RS 归约并缩小所有权", actor: "gpu" },
      { label: "推进到下一 mask", detail: "约 log2(nRanks) 轮收敛", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Schedule",
        title: "PAT 不是固定 prev/next Ring",
        paragraphs: [
          "每一轮 partner 随 mask 和 rank 位置改变，数据区间也按已拥有块数调整。非 2 的幂 Rank 数还需要额外边界处理。",
          "Host 不能只连接一个邻居，因此 ncclTransportPatConnect 运行算法的伙伴枚举逻辑，预先建立将被使用的 Peer 边。",
        ],
      },
      {
        eyebrow: "AG/RS",
        title: "AllGather 与 ReduceScatter 的数据方向",
        paragraphs: [
          "AllGather 从本 Rank 初始块开始，逐轮与伙伴交换当前已拥有区间，使覆盖范围增长。ReduceScatter 则逐轮交换并归约对应区间，最终只保留属于本 Rank 的结果块。",
          "设备 all_gather.h/reduce_scatter.h 的 PAT 状态机决定 send/recv offset、count 和 step 通知。",
        ],
      },
      {
        eyebrow: "Selection",
        title: "为什么 PAT 只在特定场景占优",
        paragraphs: [
          "更少轮次有利于延迟，但伙伴连接更多、每轮数据区间和同步更复杂。调优模型按消息大小、节点布局和支持操作比较 PAT 与 Ring。",
          "某些 reduction op 或规模限制会在 updateCollCostTable 中过滤 PAT。",
        ],
      },
    ],
    stateRows: [
      { phase: "伙伴枚举", reads: "rank/nRanks/mask", action: "计算所有可能 Peer", writes: "连接需求" },
      { phase: "运行初始化", reads: "Work/算法方向", action: "建立 PAT state", writes: "round/mask/offset" },
      { phase: "一轮交换", reads: "partner 与数据范围", action: "send/recv/reduce", writes: "扩大或缩小所有权" },
      { phase: "收敛", reads: "mask/剩余轮次", action: "推进状态", writes: "完整 AG 或本 Rank RS 结果" },
    ],
    invariants: [
      "Host 连接伙伴集合必须覆盖设备状态机实际选择的所有 Peer。",
      "通信双方在每轮必须对数据 offset/count 和方向形成镜像。",
      "非 2 的幂 Rank 数的边界 Rank 不能丢块或重复归约。",
    ],
  },

  "runtime-connect": {
    framing: [
      "Runtime Connect 把“可能永远不用”的普通 Connector 从 communicator 初始化挪到首次实际选择对应算法或 P2P Peer 的 Group。它优化连接数量和启动时间，不改变连接建立协议本身。",
      "初始化仍完成 Bootstrap、PeerInfo、拓扑、图和 Channel。延迟的只是 selectTransport/setup/exchange/connect 及相关资源分配。",
    ],
    mechanism: [
      { label: "初始化启用 runtimeConn", detail: "cuMem/配置和平台满足延迟映射条件", actor: "host" },
      { label: "跳过部分 eager connect", detail: "initAlgoChannels 记录已建算法通道", actor: "transport" },
      { label: "Task 选择算法/Peer", detail: "ncclPrepareTasks 发现缺失 Connector", actor: "control" },
      { label: "Group preconnect Job", detail: "调用普通 setup/connect 主线补建", actor: "transport" },
      { label: "后续复用", detail: "connected/initAlgoChannels 防止重复", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Initialization",
        title: "为什么大通信域适合延迟建连",
        paragraphs: [
          "Rank 数、Channel 数和算法种类相乘会产生大量 Connector、IPC/cuMem 映射和网络对象，而应用可能只使用少数 Peer 或算法。",
          "runtimeConn 保留图和需求生成能力，在初始化阶段只建立必需连接，降低资源峰值。",
        ],
      },
      {
        eyebrow: "Trigger",
        title: "P2P 与 collective 的触发时机不同",
        paragraphs: [
          "P2P Task 已明确 peer，可直接检查 send/recv connector.connected 并加入 preconnect list。collective 必须先由 ncclGetAlgoInfo 选出 algorithm，才能检查 initAlgoChannels[algorithm]。",
          "groupLaunch 在 Plan 发射前运行 preconnect Job，确保设备不会看到未连接 ncclConnInfo。",
        ],
      },
      {
        eyebrow: "Graphs",
        title: "CUDA Graph 为什么要求更谨慎",
        paragraphs: [
          "连接握手涉及 Host RPC、Bootstrap 和资源分配，不能在纯 Graph replay 中动态执行。首次捕获前必须让相关连接完成，或由 NCCL 在捕获准备阶段处理。",
          "重放复用已连接 Connector；Runtime Connect 不代表每次 replay 再连接。",
        ],
      },
    ],
    stateRows: [
      { phase: "启用", reads: "cuMem/平台/config", action: "设置 runtimeConn", writes: "延迟策略" },
      { phase: "初始化跳过", reads: "算法/Peer 初始需求", action: "只建必要连接", writes: "initAlgoChannels/connected 位" },
      { phase: "Task 检测", reads: "实际 algo/peer", action: "发现未连接", writes: "preconnect queue/algoNeedConnect" },
      { phase: "补建", reads: "已存在 Channel/Topo/Bootstrap", action: "setup/exchange/connect", writes: "可复用 Connector" },
    ],
    invariants: [
      "任何 Kernel 发射前，其实际使用的全部 Connector 必须 connected。",
      "延迟连接只能推迟资源实例化，不能重新解释已经一致的图和 Rank 映射。",
      "同一 Connector 成功建立后应被复用，不得每个操作重复连接。",
    ],
  },

  "buffer-registration": {
    framing: [
      "用户 Buffer 注册把地址区间提前放入 communicator 的 regCache，并为可能的 P2P、NET、NVLS 路径创建可复用 handle。运行时 Work 可直接指向注册地址，减少内部 Buffer staging。",
      "注册是机会性优化：某一种注册方式失败或不适用时，NCCL 通常清除 reg flag 并回到普通协议 Buffer；显式 API 本身失败则会向用户返回错误。",
    ],
    mechanism: [
      { label: "ncclCommRegister", detail: "按用户地址/size 创建 ncclReg 记录", actor: "api" },
      { label: "加入 regCache", detail: "按区间查找、引用计数和 Graph 标记", actor: "memory" },
      { label: "按路径注册", detail: "IPC/cuMem、net regMr、NVLS multicast", actor: "transport" },
      { label: "Planner 查询", detail: "ncclRegFind 并写 regBufType/direct flags", actor: "host" },
      { label: "Work 直接使用", detail: "offset/handle 指向用户 Buffer", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Cache",
        title: "注册记录为什么绑定地址区间和 communicator",
        paragraphs: [
          "ncclRegCache 保存起始地址、页对齐范围、size、引用和不同 Transport 的 handle。同一用户指针在不同 communicator/Peer 能力下需要不同注册结果。",
          "ncclRegFind 只在 Task 的完整 send/recv 范围落入有效记录时返回可用；部分覆盖不能被误当作完整注册。",
        ],
      },
      {
        eyebrow: "Path-specific",
        title: "一种 Buffer 可能有多类注册",
        paragraphs: [
          "P2P 注册导出 IPC/cuMem handle 并映射到 Peer，NET 注册调用插件 regMr/regMrDmaBuf，NVLS 注册把区间绑定到 multicast 地址。各路径的释放方式和能力限制不同。",
          "coll_reg.cc/sendrecv_reg.cc 在规划时按实际 Connector/算法尝试对应注册，并把成功标志与地址/handle 编入 Work/ProxyOp。",
        ],
      },
      {
        eyebrow: "Lifetime",
        title: "为什么 Graph 注册要单独计数",
        paragraphs: [
          "普通注册可由 ncclCommDeregister 或 Plan cleanup 降低引用；CUDA Graph replay 会长期复用 handle，必须把引用绑定到 Graph destructor。",
          "GPU、NIC 或 Peer 仍可能访问时注销 mr/IPC 映射，会产生难以诊断的异步错误。",
        ],
      },
    ],
    stateRows: [
      { phase: "用户注册", reads: "comm/buff/size", action: "页对齐并建记录", writes: "ncclReg + cache slot" },
      { phase: "路径准备", reads: "实际算法/Connector", action: "IPC/NET/NVLS 注册", writes: "handles/映射" },
      { phase: "Planner 使用", reads: "regCache 与 Task 区间", action: "查询并编码", writes: "reg flags/addresses" },
      { phase: "清理", reads: "Plan/Graph/显式引用", action: "deregister/free", writes: "cache 与底层 handle 释放" },
    ],
    invariants: [
      "Work 使用的整个地址范围必须被有效注册记录覆盖。",
      "每类底层 handle 必须由匹配路径在最后引用后释放。",
      "注册失败回退时必须同时清除 Direct/handle 标志，避免半注册路径。",
    ],
  },

  mnnvl: {
    framing: [
      "MNNVL 让不同 Host 上属于同一 NVLink Fabric clique 的 GPU 通过 FABRIC cuMem handle 建立类似 P2P 的映射，传统 hostHash 边界因此不再等同于“必须走 NET”。",
      "它同时影响 PeerInfo FabricInfo、clique 构造、Topo P2P 判定、handle 类型和内存安全域。仅修改 p2pCanConnect 不足以实现 MNNVL。",
    ],
    mechanism: [
      { label: "采集 FabricInfo", detail: "NVML 返回 cluster UUID、cliqueId、状态", actor: "topology" },
      { label: "构造 clique", detail: "AllGather 后匹配 Fabric 域与成员", actor: "control" },
      { label: "启用 FABRIC handle", detail: "检查 cuMem 与 IMEX 配置", actor: "memory" },
      { label: "TopoCheckMNNVL", detail: "跨 Host GPU 对可判为 P2P", actor: "transport" },
      { label: "P2P_CUMEM 映射", detail: "导出/导入跨主机 Fabric 内存", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Discovery",
        title: "FabricInfo 如何定义可通信域",
        paragraphs: [
          "fillInfo 通过 NVML 获取 fabric cluster UUID、cliqueId、state/health 等并 AllGather。mnnvl.cc 检查所有成员是否在可用 Fabric 域，建立 comm->clique 与 nvlDomainSize。",
          "零 UUID、状态异常或成员不一致会禁用或报错；用户参数可以关闭 MNNVL，但不能绕过无效 Fabric 配置。",
        ],
      },
      {
        eyebrow: "Handles",
        title: "为什么必须使用 FABRIC cuMem handle",
        paragraphs: [
          "传统 POSIX FD/IPC handle 受主机/进程命名空间限制。MNNVL 强制 CUMEM handle type 为 FABRIC，并依赖 NVIDIA IMEX channel 安全地跨主机导入。",
          "资源分配、导出、Bootstrap 交换和导入仍复用 P2P Transport 骨架，但 handle 语义与错误条件不同。",
        ],
      },
      {
        eyebrow: "Policy",
        title: "跨 Host P2P 怎样进入路径决策",
        paragraphs: [
          "ncclTopoCheckP2p 看到不同 hostHash 时会调用 ncclTopoCheckMNNVL，若 Fabric UUID/clique 满足条件，可强制启用或允许 P2P 路径。",
          "跨 clique 行为受 NCCL_MNNVL_CROSS_CLIQUE 等策略控制；最终图、Transport 和注册路径都必须使用一致判断。",
        ],
      },
    ],
    stateRows: [
      { phase: "能力采集", reads: "NVML Fabric 信息/cuMem", action: "填 PeerInfo", writes: "fabricInfo" },
      { phase: "域构造", reads: "全体 fabricInfo", action: "匹配 UUID/clique", writes: "comm->MNNVL/clique" },
      { phase: "路径判定", reads: "Peer Fabric 域与策略", action: "TopoCheckMNNVL", writes: "P2P 可达性" },
      { phase: "内存映射", reads: "FABRIC handle/IMEX", action: "cuMem export/import", writes: "跨主机设备地址" },
    ],
    invariants: [
      "只有处于兼容 Fabric 域且状态健康的 Peer 才能使用 MNNVL P2P。",
      "MNNVL 内存必须使用支持跨主机的 FABRIC handle 与正确 IMEX 配置。",
      "拓扑、Transport 和注册层必须共享同一 MNNVL 可达性判断。",
    ],
  },

  "symmetric-rma-gin": {
    framing: [
      "Symmetric collective、RMA 与 GIN 是 NCCL 2.30 中一组更靠近设备发起和远程内存语义的能力。它们共享“预先建立可对称寻址/注册的窗口”这一基础，但执行模型并不相同。",
      "GIN 提供设备可调用的网络接口上下文，RMA 描述 put/signal/wait 等远程操作，symmetric scheduler 则为对称 Buffer 选择专属 collective Kernel。它们不等同于传统 ncclNet send/recv Proxy。",
    ],
    mechanism: [
      { label: "注册对称窗口", detail: "各 Rank 提供可匹配地址/size 的 device segment", actor: "memory" },
      { label: "建立 Device Comm 要求", detail: "收集 GIN/RMA/Peer 访问能力", actor: "control" },
      { label: "ncclGinConnectOnce", detail: "创建插件 context、queue 与设备句柄", actor: "network" },
      { label: "Planner 生成专属 Plan", detail: "symmetric Work 或 RMA descriptors", actor: "host" },
      { label: "设备/Proxy 执行", detail: "put/signal/wait 或 symmetric kernel", actor: "gpu" },
    ],
    walkthrough: [
      {
        eyebrow: "Symmetric",
        title: "对称内存让设备端能推导远端地址",
        paragraphs: [
          "各 Rank 注册相同逻辑布局的窗口，设备 comm 保存 peer segment 基址/offset。symmetric scheduler 检查 collective、Buffer 和能力后，生成 src/device/symmetric 下的专属 Kernel Work。",
          "若条件不满足，Planner 可回到传统 collective 路径；对称路径不是所有 Buffer 自动启用。",
        ],
      },
      {
        eyebrow: "GIN",
        title: "GIN 怎样把网络能力暴露给设备",
        paragraphs: [
          "plugin GIN ABI 创建 Host context、注册内存并生成 device handle。ncclGinConnectOnce 在 communicator 首次需要时建立，ncclGinProgress 维护必要的 Host 进度。",
          "设备侧 nccl_device/gin API 通过句柄提交操作，但具体是否完全 device progress 取决于插件 backend。",
        ],
      },
      {
        eyebrow: "RMA",
        title: "RMA Plan 为什么独立于普通 collective Kernel",
        paragraphs: [
          "RMA Task 包含远端窗口、offset、put/signal/wait 语义，ncclLaunchPrepare 优先调 scheduleRmaTasksToPlan，并由 ncclLaunchRma 或 CE/Proxy 专属路径发射。",
          "Plan 持有 persistent descriptors、Proxy work 和完成依赖，保证远程写与 signal 顺序符合 API 语义。",
        ],
      },
    ],
    stateRows: [
      { phase: "窗口/能力", reads: "用户 segment、插件与 Peer 要求", action: "注册并汇聚", writes: "device segment/requirements" },
      { phase: "GIN 连接", reads: "插件 context 与网络设备", action: "ConnectOnce", writes: "Host/device GIN 句柄" },
      { phase: "规划", reads: "symmetric/RMA Task", action: "专属 scheduler", writes: "KernelPlan/descriptors" },
      { phase: "执行", reads: "窗口/句柄/顺序语义", action: "Kernel、CE 或 Proxy progress", writes: "远端数据与 signal" },
    ],
    invariants: [
      "对称窗口的 Rank 布局和远端 offset 解释必须一致。",
      "RMA 数据写与 signal/wait 必须保持 API 定义的内存顺序。",
      "插件/device handle 和注册窗口必须活到所有专属 Plan 完成。",
    ],
  },

  observability: {
    framing: [
      "源码精读最终要能用运行证据验证。NCCL_DEBUG 展示决策结果，Profiler 插件关联 API/Task/Kernel/Proxy 时间线，RAS 收集 communicator/Peer 健康与集群诊断信息。",
      "三者回答的问题不同：日志解释“选了什么”，Profiler 解释“时间花在哪里”，RAS 解释“运行系统是否健康”。它们都不能替代 CUDA 错误和插件返回值。",
    ],
    mechanism: [
      { label: "Debug 子系统", detail: "INIT/GRAPH/P2P/SHM/NET/TUNING/PROXY/RAS", actor: "host" },
      { label: "Profiler API 事件", detail: "Group/Collective/P2P Task 建立父子关联", actor: "api" },
      { label: "Kernel/Channel 事件", detail: "Plan Launch 与设备 Channel 时间", actor: "gpu" },
      { label: "Proxy Step 事件", detail: "GPUWait/SendWait/RecvWait 等状态", actor: "network" },
      { label: "RAS Peer 汇聚", detail: "健康状态、响应与 collective 诊断", actor: "control" },
    ],
    walkthrough: [
      {
        eyebrow: "Logs",
        title: "如何从日志反推源码决策",
        paragraphs: [
          "GRAPH 日志给出 Channel、路径类型和带宽，P2P/SHM/NET 日志给出每条边选择、GDR/PXN/NIC，TUNING 日志显示消息大小、Algo、Proto 和 Channel 范围。",
          "调试时固定 rank/channel/peer，把日志字段对应到 initTransportsRank、selectTransport 和 scheduleCollTasksToPlan 的循环变量。",
        ],
      },
      {
        eyebrow: "Profiler",
        title: "事件如何贯穿 Host、Kernel 与 Proxy",
        paragraphs: [
          "enqueue 保存 group/coll/p2p API event handle 和 activation mask，Plan 创建 Task/Group 事件，ncclLaunchKernel 记录 Launch，ProxyAppend/NET progress 再记录 Op 与 Step 状态。",
          "parent object/handle 让工具把一个 API 拆成若干 Channel Kernel 和网络步骤，定位瓶颈是 GPU 等待、网络等待还是 Host 提交。",
        ],
      },
      {
        eyebrow: "RAS",
        title: "RAS 面向长期运行的健康诊断",
        paragraphs: [
          "src/ras 维护 Peer、连接和集体查询协议，可由客户端请求状态，帮助识别某 Rank、节点或网络路径异常。",
          "RAS 提供可靠性/可服务性视角，但一次具体 CUDA fault、插件 test 错误仍要结合 asyncResult、系统日志和应用调用栈。",
        ],
      },
    ],
    stateRows: [
      { phase: "记录决策", reads: "初始化/调优/连接分支", action: "INFO/TRACE 输出", writes: "可读日志" },
      { phase: "建立事件", reads: "API/Task/Plan", action: "Profiler start/parent linking", writes: "事件层级" },
      { phase: "运行标记", reads: "Kernel/Proxy 状态", action: "record state/stop", writes: "时间线与阶段" },
      { phase: "健康查询", reads: "RAS peer/collective 状态", action: "聚合并响应客户端", writes: "诊断报告" },
    ],
    invariants: [
      "日志级别和子系统过滤不能改变通信语义，只影响观测开销。",
      "Profiler 事件开始/停止和父子关系必须在成功与错误路径都闭合。",
      "诊断结论应同时结合日志、Profiler、RAS 和原始错误码。",
    ],
  },
};
