export type LessonSourceFacts = [string[], string[], string[]];

export const sourceFacts: Record<string, LessonSourceFacts> = {
  "init-boundaries": [
    [
      "进程级入口由 std::call_once(initOnceFlag, initOnceFunc) 保护；initOnceFunc 只初始化 OS 层、GDRCopy、Bootstrap 网络和 NVTX 枚举。",
      "环境插件使用另一组 envInitOnceFlag；因此 ncclInitEnv 与 ncclInit 是两个独立的一次性状态，而不是一个大锁包住所有初始化。",
      "这里没有 rank、nranks 或 Channel 参数，说明这些动作在语义上不属于某个 communicator。",
    ],
    [
      "ncclCommInitRankFunc 依次完成 cudaSetDevice、设备 Kernel 初始化、commAlloc、bootstrapInit 和 initTransportsRank。",
      "只有 initTransportsRank 成功返回后才执行 comm->initState = ncclSuccess；这个写入是通信域可用性的提交点。",
      "普通创建、split 和 grow 最终都进入同一个异步 Job，但 split 使用 bootstrapSplit，普通创建使用 bootstrapInit。",
    ],
    [
      "集合 API 复用 comm->channels、comm->peerInfo、comm->topo、Connector 和设备侧 devComm，不会回到 bootstrapInit。",
      "每次原语主要增加 ncclTaskColl/ncclTaskP2p，并推进 planner 的 opCount、队列与 Work FIFO。",
      "runtimeConn 只在 ncclPrepareTasks 发现 comm->initAlgoChannels[algorithm] 为 false 时补建对应算法连接，不会重建整个 comm。",
    ],
  ],
  "bootstrap-root": [
    [
      "ncclGetUniqueId 先调用 ncclInitEnv 和 ncclInit，再由 bootstrapGetUniqueId 生成 ncclBootstrapHandle。",
      "公开 ncclUniqueId 与内部 handle 的大小和对齐并不相同，代码先 memset(out, 0)，再 memcpy 有效 handle 字节。",
      "handle 中的 magic 用于区分会话，地址用于找到 Root；rank 和 nranks 仍由 ncclCommInitRank 参数提供。",
    ],
    [
      "bootstrapInit 为本 Rank 创建 bootstrapState，并根据 Root 返回的信息形成后续控制连接。",
      "Bootstrap 环中的 send/recv 地址是初始化控制面的地址，不是 P2P、SHM 或 NET 的数据 Buffer 地址。",
      "初始化失败时 bootstrapClose 负责关闭该控制状态；它与 Transport Connector 的 free 回调是两套资源释放路径。",
    ],
    [
      "PeerInfo 汇聚直接调用 bootstrapAllGather，使每个 Rank 得到同样的 peerInfo[nRanks]。",
      "ncclTopoPreset 之后再次 AllGather topoRanks，随后 ncclTopoPostset 才能补齐跨节点 Ring/Tree。",
      "ncclTransportP2pSetup 还用 bootstrapSend/bootstrapRecv 交换 setup 产生的 ncclConnect，再交给对端 connect 回调消费。",
    ],
  ],
  peerinfo: [
    [
      "fillInfo 写入 rank、cudaDev、nvmlDev、busId、hostHash、pidHash、shmDev、GDR 与 cuMem/Fabric 相关能力。",
      "busId 表示 GPU 的 PCI 身份；hostHash/pidHash 用于判断同机与同进程，它们不能互相替代。",
      "fillInfo 的结果先放到 comm->peerInfo[rank]，随后才通过 Bootstrap 扩展成全员事实表。",
    ],
    [
      "节点划分先为每个全局 rank 写 comm->rankToNode[r]，再计算 comm->rankToLocalRank[r]。",
      "每个 node 的 localRankToRank 是反向映射；当前 Rank 最终保存 comm->node、comm->localRank 和 comm->localRankToRank。",
      "这些映射会被 P2P schedule、节点内 Barrier、Proxy 归属和跨节点算法反复读取，因此所有 Rank 必须得到一致顺序。",
    ],
    [
      "同一 hostHash 只证明处在同一主机身份域，P2P 仍要经过 ncclTopoCheckP2p 和 CUDA 能力检查。",
      "SHM 还会检查 shmDev 等共享内存可见性；容器或 IPC namespace 不一致时，同机也可能不能共享同一段。",
      "MNNVL 使用 fabricInfo 的 clusterUuid 和 cliqueId；只有 UUID 有效、Fabric 状态完成且 handle 可导入时才设置 comm->MNNVL。",
    ],
  ],
  "comm-allocation": [
    [
      "commAlloc 初始化 memPermanent 与 memScoped；长期对象和一次规划临时对象从此进入不同回收路径。",
      "memPermanent 上的析构对象通过 comm->destructorHead 逆序串联，使异常路径也能释放 CUDA、Host 或 GDR 分配。",
      "memScoped 允许 Group/Planner 阶段整体回退，不能把其中对象的地址长期保存到捕获后的 CUDA Graph。",
    ],
    [
      "新通信域创建 sharedRes 时初始化 refCount；split 子通信域可以增加引用而不是复制全部昂贵资源。",
      "sharedRes 可承载 Peer 表、host/device strong stream、launchEvent、scratchEvent 和 Proxy 状态。",
      "commFree 只有在 ncclAtomicRefCountDecrement(&sharedRes->refCount) 返回 0 时才销毁这些共享对象。",
    ],
    [
      "initChannel 为每个 Channel 建立 peers、devPeersHostPtr 和设备侧 devPeers，并初始化 send/recv Connector 槽位。",
      "Transport connect 成功后把 conn->conn 以 sizeof(ncclConnInfo) 复制到对应 devPeersHostPtr[peer] 的 send/recv 项。",
      "Kernel 通过 blockIdx 选择 ncclDevChannel，再按 peer 与 connIndex 读取 ncclConnInfo；Host/Device 索引不一致会直接访问错误连接。",
    ],
  ],
  "init-transports-rank": [
    [
      "第一次 ncclTopoComputePaths 从物理 Link 推导路径，随后 canConnect 策略可能把不能 P2P/SHM 的 GPU 路径标记为 PATH_NET。",
      "ncclTopoTrimSystem 只保留与本 Rank 位于同一可达 domain 的 GPU，并据此写 system->inter。",
      "Trim 删除节点后必须再次 ncclTopoComputePaths，因为旧 path->list 中保存的节点和 Link 地址已经不再是有效系统视图。",
    ],
    [
      "ncclTopoPreset 只利用本地 graph->intra 写入本 Rank 可确定的 ring/tree 端点以及 topoRanks。",
      "bootstrapAllGather 汇聚每个 Rank 的 topoRanks 后，ncclTopoPostset 才能看到所有节点的首尾 Rank。",
      "Postset 会确定最终 Channel 数和跨节点连接关系；它的输出随后写入 comm->channels，而不是留在临时 topoRanks。",
    ],
    [
      "ncclTransportRingConnect/TreeConnect 先调用 ncclTransportP2pConnect，只把 peer 对应 Channel 位写入 connectSend/connectRecv。",
      "ncclTransportP2pSetup 再遍历位图，执行 selectTransport、setup、Bootstrap handle 交换和 connect。",
      "connect 返回 ncclInProgress 时外层循环继续轮询；只有返回 ncclSuccess 才设置 connector->connected = 1 并发布设备侧 ncclConnInfo。",
    ],
  ],
  "async-init": [
    [
      "parseCommConfig 把 blocking 归一化为 0 或 1；ncclCommInitRankConfig 根据该值决定是否等待初始化 Job。",
      "非阻塞模式可以在初始化仍进行时返回 communicator，完成状态通过 comm->initState/asyncResult 查询。",
      "非阻塞并不允许立刻无条件提交集合通信；调用方必须等待 ncclCommGetAsyncError 报告 ncclSuccess。",
    ],
    [
      "ncclAsyncLaunch 保存 Job 函数、undo/free 回调和关联 comm；工作线程执行的仍是 ncclCommInitRankFunc。",
      "同步与异步模式共用 commAlloc、bootstrapInit、initTransportsRank，所以最终通信域内容没有两套实现。",
      "ncclCommInitRankFunc 在进入主体前固定 CUDA device，并在成功末尾统一提交 comm->initState。",
    ],
    [
      "失败路径必须区分尚未发布的临时对象、已挂到 comm 的长期对象以及可能已经启动的 Proxy/Bootstrap 资源。",
      "非阻塞失败会通过 ncclCommSetAsyncError 保存结果，不能只看公开初始化函数的即时返回值。",
      "undo/free 回调与 commFree 分工：前者回滚未完成 Job，后者处理已经进入 communicator 生命周期的资源。",
    ],
  ],
  "finalize-destroy": [
    [
      "ncclCommFinalize 负责把通信域转入 finalize 流程；非阻塞配置下它同样可能先返回再由异步状态报告完成。",
      "Finalize 的目标是结束 Proxy 等活动资源并等待已提交工作达到可回收状态，但不会立即让公开句柄内存消失。",
      "Destroy 在 finalize 之后进入 commReclaim；把两者分开可以表达“停止工作”与“释放对象”两个阶段。",
    ],
    [
      "ncclCommAbort 先发布 abortFlag，使 GPU、Proxy 和控制循环从等待条件中退出。",
      "Abort 不保证集合结果有效，它优先保证参与者不会永久卡在 head/tail、Socket 或异步 request 上。",
      "commReclaim 的 abort 路径仍会执行本地清理；abortFlag 不是跳过析构的开关。",
    ],
    [
      "commFree 遍历所有 MAXCHANNELS，并调用 freeChannel 释放每个 Peer Connector。",
      "Transport 私有资源只能由 connector->transportComm->free 解释，通用层不能猜测它是 CUDA IPC、SHM handle 还是 NET MR。",
      "sharedRes、abortFlag 和进程内 communicator 链使用引用计数，最后一个引用者才释放共享对象。",
    ],
  ],
  "init-reading-route": [
    [
      "纵向阅读可把 ncclCommInitRankFunc 切成 device/kernel、commAlloc、Bootstrap、initTransportsRank、initState 五个提交点。",
      "每越过一个提交点都记录失败跳转目标；NCCLCHECKGOTO(..., fail) 展示了该阶段已经拥有的资源。",
      "不要把 INFO 日志当作阶段完成证据，真正的完成点是结构字段和状态写入。",
    ],
    [
      "围绕 comm->peerInfo 追踪时，应从 fillInfo、AllGather、rankToNode 构造一直追到 canConnect 消费。",
      "围绕 comm->channels 追踪时，应从 graph/Preset、Postset、initChannel 一直追到 Transport 和设备镜像。",
      "围绕 Connector 追踪时，应同时记录 connected、transportComm、transportResources、conn 和 proxyConn 的所有者。",
    ],
    [
      "NCCL_DEBUG=INFO 配合 INIT/GRAPH/NET/PROXY 子系统可以观察实际采用的分支，而不是只看理论候选。",
      "Rank、Channel、peer 和 connIndex 是关联日志与源码的四个关键坐标，缺少其中一个容易把不同连接混在一起。",
      "每条日志都应回到其前后的条件判断；例如输出 P2P/SHM/NET 只说明选择结果，还要继续看 canConnect 为何接受或拒绝。",
    ],
  ],
  "topo-overview": [
    [
      "ncclTopoSystem 的 nodes[] 保存 CPU、PCI、GPU、NET、NVS、DEV 等物理实体，Link 保存直连类型和带宽。",
      "同一个 GPU Node 的 paths[type][index] 是预计算结果，它不增加物理边，而是缓存到目标类型节点的最佳路径。",
      "系统图仍然不包含 Ring 的 prev/next；它只回答硬件和策略层面的可达性。",
    ],
    [
      "ncclTopoComputePaths 先形成 Path，再根据 P2P、SHM、GDR 和 PXN 能力插入 CPU/GPU 中间步骤。",
      "ncclTopoCompute 搜索 ncclTopoGraph，输出 nChannels、bwIntra/bwInter、typeIntra/typeInter、pattern 和 intra 顺序。",
      "Path 是任意节点对的路由描述，TopoGraph 是某一种通信模式的搜索结果，两者的索引和生命周期不同。",
    ],
    [
      "ncclTopoPreset/ncclTopoPostset 把 graph->intra 的顺序翻译为 ncclChannel.ring/tree/collnet 等邻接字段。",
      "Transport 只消费这些逻辑 Peer 关系，并在相应 ChannelPeer 的 send/recv Connector 中建立数据面。",
      "设备侧最终只需要 Channel、Peer、Connector 和 Work，不会在每次 Kernel 中重新遍历 ncclTopoSystem。",
    ],
  ],
  "topo-system": [
    [
      "ncclTopoGetSystem 优先读取 NCCL_TOPO_FILE 或 topologyd XML；若内容为空，再创建 system 根节点并探测本地硬件。",
      "每个进程只探测自己管理的 GPU，并把 rank、gdr、mlopart 等属性写入该 GPU XML 节点。",
      "NET、CollNet、GIN 和 RMA 插件属性也先进入 XML，说明 XML 是多来源事实合并层。",
    ],
    [
      "ncclTopoGetSystemFromXml 先创建 CPU/PCI/GPU/NET 等 Node，再补 NVLink、C2C 和 PCI Link。",
      "Node.id 用于稳定识别实体，Link.remNode/type/bw 表示一条直接边；路径数组在后续 ComputePaths 阶段才分配。",
      "FlattenBcmSwitches、ConnectCpus 和 SortSystem 会规范化系统图，使不同 Rank 得到可比较的节点顺序。",
    ],
    [
      "节点内 Rank 使用 bootstrapIntraNodeAllGather 交换各自 XML，随后 ncclTopoFuseXml 合并为共同视图。",
      "ncclTopoTrimXml 会删除没有 keep=1 设备的 XML 分支，避免无关硬件扩大搜索空间。",
      "MNNVL 模式把 clique 作为融合范围；普通模式只融合相同 hostHash 的本机 Rank。",
    ],
  ],
  "path-compute": [
    [
      "ncclTopoSetPaths 以一个 baseNode 为终点执行广度传播，并为经过的每个节点填写到 baseNode 的反向 Link 列表。",
      "候选带宽使用 min(path->bw, link->bw)，因此保存的是整条路径的瓶颈带宽。",
      "更新条件按 path type 更优、同类型带宽更高、同类型同带宽 hop 更少依次比较。",
    ],
    [
      "连续 PCI switch 会把类型升级为 PATH_PXB，经过 CPU 的 PCI 路径升级为 PATH_PHB。",
      "newType = max(path->type, newType) 表示整条路径由最差的一段决定，而不是取平均等级。",
      "经过中间 DEV/NVLink 的路径受长度和 NVB 配置限制，防止搜索任意穿越设备形成不现实路径。",
    ],
    [
      "ncclTopoComputePaths 先删除旧 paths，再依次为 CPU、DEV、GPU、NET、GIN、RMA 和 NVS 计算。",
      "若 GPU P2P 不可用，addInterStep 会把 GPU-GPU 路径改写为经本地 CPU 的路径。",
      "若 GDR 不可用或 PXN 更合适，GPU-NIC path->list 也会被重写，所以最终 Path 已包含策略而非纯物理最短路。",
    ],
  ],
  "path-policy": [
    [
      "ncclTopoCheckP2p 同时读取路径等级、用户 P2P level、CUDA P2P 能力和可能的 intermediateRank。",
      "PATH_NVL 只是距离分类；即使路径很近，CUDA runtime、MNNVL clique 或平台策略仍可能拒绝直接映射。",
      "返回的 p2p 与 cudaP2p 含义不同：前者表示 NCCL 是否采用该路径，后者描述底层 CUDA 能力。",
    ],
    [
      "ncclTopoCheckGdr 的输入包含 rank、netId 和 read 方向，因此 GDR 是具体 GPU-NIC-方向三元组的属性。",
      "路径距离超过 GDR level 或插件/平台不支持时，ComputePaths 会通过 CPU 插入 staging 路径。",
      "发送与接收方向可以得到不同策略，不能用“这台机器支持 GDR”替代逐连接判断。",
    ],
    [
      "PXN 先找 NIC 的 localGpu，再检查该 GPU 到 NIC 的 GDR、它到当前 GPU 的 NVLink 以及带宽收益。",
      "满足条件后 addInterStep 把另一张 GPU 插入 GPU→NIC 方向，path type 变为 PATH_PXN 或相应 C2C 类型。",
      "PXN 目前偏向远端发送方向，源码注释明确说明只先启用 GPU→NIC，以避免误解为完全对称中继。",
    ],
  ],
  "topo-trim": [
    [
      "第一次 ComputePaths 已把既不能 P2P 也不能 SHM 的 GPU-GPU 路径标成 PATH_NET。",
      "若不裁剪，单机 graph search 可能把必须经网络的 GPU 当成本地可直接连接成员。",
      "Trim 的边界因此来自策略化 Path，而不是简单比较 hostHash。",
    ],
    [
      "ncclTopoTrimSystem 用并查式 domain 编号把 path type < PATH_NET 的 GPU 归入同一可达域。",
      "它找到当前 rank 所在 myDomain，并逐个删除其他 domain 的 GPU Node。",
      "裁剪后 system->inter = (剩余 GPU 数 != comm->nRanks)，表示 communicator 是否跨域。",
    ],
    [
      "ncclTopoRemoveNode 会改变 Node 数组和 Link 关系，旧 paths 中的目标索引与指针不能继续使用。",
      "第二次 ncclTopoComputePaths 从裁剪后的 Node/Link 重新分配路径数组。",
      "图搜索、Transport canConnect 和调优表都消费第二次结果；读取初始化日志时应区分裁剪前后的路径输出。",
    ],
  ],
  "graph-search": [
    [
      "ncclTopoGraph.pattern 指定 Ring、Tree、SplitTree、NVLS 或 CollNet 等搜索模式。",
      "crossNic、minChannels/maxChannels、bwIntra/bwInter 和 typeIntra/typeInter 同时构成约束与输出。",
      "graph->intra 以 Channel 为单位保存 GPU 顺序，后续 Preset 依靠它构造本地端点。",
    ],
    [
      "递归搜索会尝试起始 GPU、下一跳路径、NIC 选择和 Channel 复制，同时累积已占用带宽。",
      "路径可用不代表能加入当前图；搜索还要检查 pattern 所需度数、同一 Link 带宽预算和跨 NIC 规则。",
      "搜索状态会在递归返回时恢复 Link 使用量，因此 graph 结果是约束回溯的产物，不是贪心排序。",
    ],
    [
      "搜索先尝试目标带宽和 Channel 数，失败后逐级放宽带宽、路径类型或 Channel 要求。",
      "最终图中的 bwIntra/bwInter 记录实际可行等级，调优模型必须使用这个结果而不是硬件标称峰值。",
      "完全没有可行图与“没有最优图”含义不同；前者是初始化错误，后者通常会落到较弱但可用的图。",
    ],
  ],
  "preset-postset": [
    [
      "Preset 根据 graph->intra 中本 Rank 的位置确定本节点 Ring 的 prev/next 端点和 Tree 的 up/down 候选。",
      "它只拥有本地顺序，因此跨节点的前驱、后继此时仍不能最终确定。",
      "每个 Rank 把这些局部端点写入 topoRanks，作为下一次 Bootstrap AllGather 的输入。",
    ],
    [
      "AllGather 后每个 Rank 能看到所有节点的 first/last Rank，connectRings 才能把节点尾连接到下个节点头。",
      "跨节点边写入最终 ncclChannel.ring.prev/next；Tree 也会根据节点间结构补齐 parent/children。",
      "连接方向必须在所有 Rank 上互为镜像，否则一侧标 send、另一侧没有对应 recv 位图。",
    ],
    [
      "Postset 会根据可用图数复制 Channel，并可能在 nChannels 与 CollNet/NVLS 要求之间做调整。",
      "复制 Channel 不是复制用户数据，而是生成更多独立邻接与 Connector 槽位供 block 并行执行。",
      "最终 comm->nChannels 是后续 Planner 的上限；单次操作仍可能由算法选择使用更少 Channel。",
    ],
  ],
  "transport-overview": [
    [
      "Ring/Tree connect 函数首先调用 ncclTransportP2pConnect，把每个 peer 需要连接的 Channel 写入 64 位位图。",
      "位图按 peer 分组，避免为每条边立刻执行昂贵的 handle 交换。",
      "connIndex 区分不同算法用途的 Connector 槽，不能只用 peer+channel 唯一标识连接。",
    ],
    [
      "setup 在本端选择 Transport、分配本地资源并填充可交换的 ncclConnect。",
      "Bootstrap 把 ncclConnect 送到对端后，connect 才能导入远端 handle、创建网络 endpoint 或完成映射。",
      "connect 可以返回 ncclInProgress，通用层会重复调用直到所有 Channel 的 Connector 完成。",
    ],
    [
      "无论底层是 P2P、SHM 还是 NET，成功后都必须填充 connector->conn 的统一 ncclConnInfo。",
      "通用层把 ncclConnInfo 复制到设备 Peer 表，Primitive 只读取 buffs、head、tail、ptrExchange、stepSize 等统一字段。",
      "Transport 私有句柄保留在 connector->transportResources，不会暴露给设备算法。",
    ],
  ],
  "transport-structures": [
    [
      "定位一条边的完整坐标是 channelId、peerRank、send/recv 和 connIndex。",
      "channel->peers[peer] 指向 ncclChannelPeer，其中 send[] 与 recv[] 分别保存多个 ncclConnector。",
      "connectSend/connectRecv 位图只描述待连接 Channel；实际状态要继续检查 connector->connected。",
    ],
    [
      "ncclConnector 保存 Host 生命周期字段：transportComm、transportResources、proxyConn、connected 和 conn。",
      "ncclConnInfo 是可复制到 GPU 的精简视图；它不能包含只在 Host 有效的 malloc 对象或插件 C++ 状态。",
      "connect 成功后通用层复制 conn，而 free 阶段仍通过 transportComm->free 解释 transportResources。",
    ],
    [
      "sendMem/recvMem 保存 head、tail、connFifo 等同步元数据，协议 buffs[] 保存中转数据槽。",
      "用户 sendbuff/recvbuff 属于单次 Work；Connector Buffer 属于通信域并被多次原语循环复用。",
      "Direct/注册路径可让 ptrExchange 或 Work 中的注册地址指向用户 Buffer，但这不把用户 Buffer 变成 NCCL 所有。",
    ],
  ],
  "ring-tree-connect": [
    [
      "对 Ring 而言，本 Rank 从 prev 接收并向 next 发送，因此只需标记一条 recv 和一条 send 逻辑边。",
      "首尾 Rank 由 Postset 保证闭环；Transport 层不再重新推导 Ring 顺序。",
      "prev/next 等于自身或 -1 的无效边会被 ncclTransportP2pConnect 跳过。",
    ],
    [
      "Tree 有 up parent 和多个 down children；连接父边与子边时 send/recv 方向相反。",
      "ncclTransportTreeConnect 分阶段登记上下行需求，最终仍汇总到同一 connectSend/connectRecv 位图。",
      "不同 Tree 或算法可使用不同 connIndex，避免同一 Peer 的协议状态互相覆盖。",
    ],
    [
      "mask = 1ULL << channel->id 把 Channel 需求压缩到一个 peer 位图。",
      "setup 按 mask 中置位的 Channel 紧密打包 ncclConnect，发送端与接收端必须用相同遍历顺序解包。",
      "连接完成后的 Barrier 会清零 connectSend/connectRecv，防止下一轮 setup 重复消费旧需求。",
    ],
  ],
  "transport-selection": [
    [
      "selectTransport 按 ncclTransports[] 固定顺序逐项调用 canConnect；第一个返回 ret=1 的 Transport 获得该 Connector。",
      "P2P 通常先于 SHM，SHM 先于 NET，因此优先级本身就是策略，而不只是性能分数比较。",
      "环境变量和拓扑策略通过 canConnect 改变候选接受结果，不会在 selectTransport 中重新排序数组。",
    ],
    [
      "canConnect 的 ret=0 表示该 Transport 不适用于这对 Peer，通用层应继续尝试下一项。",
      "setup 被选中后若返回错误，说明资源创建失败，不能悄悄当作 canConnect=0 再换另一 Transport。",
      "这种语义区分避免在半创建资源后隐式 fallback，保证错误和清理路径可推理。",
    ],
    [
      "模板参数 type 决定选择 transport->send 还是 transport->recv 的 setup/connect/free 回调表。",
      "同一物理 Transport 的发送资源与接收资源通常不同，例如 NET 的 listen/accept 和 connect 角色不对称。",
      "最终 connector->transportComm 固定指向被选中的方向回调表，后续 connect/free 不再重新选择。",
    ],
  ],
  "p2p-transport": [
    [
      "p2pSendSetup/p2pRecvSetup 分别准备发送或接收方向资源，并把导出 handle、offset 或 direct 信息写入 ncclConnect。",
      "同进程路径可以直接交换设备指针；跨进程路径需要 CUDA IPC 或 cuMem shareable handle。",
      "setup 只创建本端资源，远端地址在 p2pSendConnect/p2pRecvConnect 导入 handle 后才可写入 conn。",
    ],
    [
      "legacy CUDA IPC 以 allocation handle 加 offset 定位子区间；cuMem 模式还要处理 granularity、映射地址和访问权限。",
      "P2P_DIRECT 允许同进程直接引用对端内存，P2P_CUMEM/IPC 则需要显式导出导入。",
      "选择哪种模式取决于 pidHash、cuMemEnable、MNNVL/Fabric 能力和拓扑检查，不能只根据是否同机判断。",
    ],
    [
      "常规 P2P 的 GPU 数据由 Primitive 直接读写映射 Buffer，因此 transport 表的 proxyProgress 默认为 NULL。",
      "P2P 仍可能使用 Proxy setup/registration 管理跨进程 handle；“无数据 Proxy”不等于“完全没有 Proxy 控制调用”。",
      "启用 P2P_USE_CUDA_MEMCPY 时 initCeOperation 会安装 p2pSendProxyConnect/p2pSendProxyProgress，形成明确例外。",
    ],
  ],
  "shm-transport": [
    [
      "shmCanConnect 先要求 Peer 位于兼容的主机和共享内存环境，并受 NCCL_SHM_DISABLE 等配置影响。",
      "只有 P2P 未被更高优先级选中时 SHM 才会进入 setup；同机并不自动等于使用 SHM。",
      "shmDev 或容器命名空间不兼容时 canConnect 返回 0，选择流程继续尝试 NET。",
    ],
    [
      "SHM setup 按控制区和协议 Buffer 总量计算共享段大小，并生成可由对端打开的 descriptor。",
      "CUDA 12.2 及新路径可以使用 cuMem host allocation；旧路径通过 /dev/shm/nccl-* 文件映射。",
      "connect 打开对端 descriptor 后分别得到 hostptr 与 dptr，并把设备可访问地址写入 ncclConnInfo。",
    ],
    [
      "发送 GPU 把数据写入可映射 Host Buffer，接收 GPU 再从该 Buffer 读取，因此相对 P2P 多经过 Host 内存。",
      "没有 NET 插件 request 状态机，所以 SHM transport 表的 proxyProgress 为 NULL。",
      "SHM Proxy 回调仍负责共享段的 setup/free；数据路径与资源控制路径需要分开理解。",
    ],
  ],
  "net-transport": [
    [
      "NET 接收侧 setup 先通过 ncclNet->listen 取得 listenComm 和 handle，再把 handle 放入 ncclConnect。",
      "发送侧 connect 消费该 handle 建立 sendComm，接收侧再 accept 得到 recvComm；角色顺序由插件接口决定。",
      "listen handle 只用于建立插件通信对象，不是协议 Buffer 或用户数据地址。",
    ],
    [
      "GDR 路径把协议 Buffer/MR 放在 GPU 可被 NIC 访问的位置；非 GDR 路径使用 Host pinned staging Buffer。",
      "send/recv setup 把 buffSizes、mhandles、connFifo 和 GDR/flush 标志保存在各自 resources 中。",
      "是否需要 flush、DMA-BUF 或注册优化由 GPU-NIC 能力和插件 properties 决定，发送与接收可有不同资源。",
    ],
    [
      "sendProxyProgress 读取 GPU 发布的 tail/connFifo，调用 isend，并通过 test 完成后推进 head。",
      "recvProxyProgress 先发布 irecv，再在 test 完成后处理可选 flush，最后通知 GPU 数据可消费。",
      "Proxy 的 args->chunkSteps/sliceSteps 与 GPU Primitive 使用同一逻辑 step 节奏，否则循环 Buffer 会被提前覆盖。",
    ],
  ],
  "special-connect": [
    [
      "CollNet 使用虚拟 root peer nranks，并直接绑定 collNetTransport，而不是进入普通 P2P/SHM/NET selectTransport。",
      "只有 node master 执行实际 CollNet setup/connect，但所有 Rank 都参与 Bootstrap 汇聚 setup 结果。",
      "任一节点失败后 ncclTransportCollNetCheck 汇总失败并整体回退，避免部分节点使用 CollNet、部分节点使用 P2P。",
    ],
    [
      "NVLS setup 创建 multicast object、导出 shareable handle，并让 clique 内 Rank 导入同一 multicast VA。",
      "ncclNvlsBufferSetup 处理用户或内部 Buffer 与 multicast 映射，连接对象不是普通的一对一 peer edge。",
      "NVLS Channel 仍需与 Tree/NET 路径组合处理跨节点阶段，因此不能把 NVLS 理解成完整替代所有 Connector。",
    ],
    [
      "runtimeConn 在初始化时保留算法连接未完成状态，并用 comm->initAlgoChannels[] 记录是否已经建立。",
      "ncclPrepareTasks 根据本批任务的 algorithm 计算 algoNeedConnect/needConnect，再由 Group Job 执行对应连接。",
      "延迟的是算法特定 Connector setup/connect；PeerInfo、TopoSystem、Graph 搜索和 comm 基础分配仍在初始化阶段完成。",
    ],
  ],
  "transport-reading": [
    [
      "追踪单边时先固定 channelId、peer、send/recv、connIndex，再记录 connect mask 和 connected 的变化。",
      "setup 前读取 myInfo/peerInfo/graph，setup 后应得到 transportComm、transportResources 与本地 ncclConnect。",
      "connect 后应验证 conn.buffs/head/tail/ptrExchange/stepSize 以及设备侧副本，不要只看到 connected=1 就停止。",
    ],
    [
      "P2P、SHM、NET 都实现 canConnect、send/recv setup、connect、free，并把结果归一到 ncclConnInfo。",
      "P2P 的核心是设备内存映射，SHM 的核心是共享 Host 段，NET 的核心是插件 comm、MR 和 Proxy request。",
      "比较 Transport 时应对照相同阶段，而不是拿 P2P setup 与 NET Proxy progress 直接比较。",
    ],
    [
      "用户 Buffer 的所有者是应用；协议 Buffer 和 Connector resources 的所有者通常是 communicator/Transport。",
      "ncclConnect 是 Bootstrap 交换的临时值；交换完成并 connect 后即可释放，不属于运行时长期数据面。",
      "Proxy resources 可能由共享 ProxyState 或 connection 拥有；free 顺序必须先停进度，再销毁插件 comm/MR 和内存。",
    ],
  ],
  "api-to-task": [
    [
      "ncclAllReduce 等公开函数主要构造 ncclInfo：sendbuff/recvbuff/count/datatype/op/root/comm/stream 都仍是用户语义。",
      "公开函数本身不搜索 Ring、计算 chunkSize 或启动 Kernel；这些动作统一收敛到 ncclEnqueueCheck。",
      "ncclInfo 的 sendbuff/recvbuff 是用户提供的地址，只有 taskAppend 后才被复制进 communicator 管理的任务对象。",
    ],
    [
      "ncclEnqueueCheck 先执行 CommCheck、revokedFlag 检查和 ncclCommEnsureReady，再进入 ArgsCheck。",
      "每次 API 内部都调用 ncclGroupStartInternal/ncclGroupEndInternal，因此未显式 Group 的单次调用也拥有完整提交边界。",
      "若外层已有 Group，内部 depth 增减不会触发发射；只有最外层 GroupEnd 把积累任务交给 groupLaunch。",
    ],
    [
      "taskAppend 为集合通信分配 ncclTaskColl，并保存 opHost/opDev、chunkSteps/sliceSteps、Buffer、stream 相关状态。",
      "algorithm、protocol、nMaxChannels、nWarps 标注为 Computed later；API 入队时它们尚未最终确定。",
      "任务对象表达“要做什么”，后续 ncclPrepareTasks/ncclGetAlgoInfo 才把它转换为可执行策略。",
    ],
  ],
  "group-semantics": [
    [
      "ncclGroupDepth 是 thread_local，ncclGroupStartInternal 只增加当前 Host 线程的嵌套深度。",
      "ncclGroupEndInternal 先执行 --ncclGroupDepth；结果仍大于 0 时直接返回，不规划也不发射。",
      "最外层结束前若 ncclGroupError 非 success，会进入统一 fail/cleanup，避免只提交 Group 中一部分调用。",
    ],
    [
      "每个 communicator 按 ncclGroupTaskType 进入 ncclGroupCommHead[type] 链表，同一 comm 不会因多个 API 重复插入。",
      "Planner 队列仍保存在各自 comm 内；Group 只负责把本线程涉及的多个 comm 组织成一次联合提交。",
      "P2P preconnect 还有独立的 ncclGroupCommPreconnectHead，使连接 Job 可以早于消费它的 Plan。",
    ],
    [
      "单线程管理多 GPU 时，每个 comm 绑定自己的 cudaDev；Group 允许先记录所有设备任务，再统一切换设备准备。",
      "doLaunches 按 intraComm0 形成进程内 clique，使同一进程的多个 Rank 可以协调 launch barrier。",
      "不使用 Group 时每个 API 都隐式提交，跨 GPU 操作可能在前一设备等待后一设备尚未入队的对端。",
    ],
  ],
  "group-jobs": [
    [
      "ncclAsyncJob 保存 func、undo、destructor、comm 和 result；它既描述执行入口，也描述失败后的逆向动作。",
      "ncclAsyncLaunch 在 groupDepth=0 时可立即执行，否则把 Job 放入 thread_local ncclAsyncJobs。",
      "GroupEnd 把 ncclAsyncJobs 转移到 ncclGroupJob，而不是复制节点，保证一次且有序地消费 Job。",
    ],
    [
      "groupLaunch 先处理 P2P/collective preconnect，再调用 ncclPrepareTasks 和 ncclLaunchPrepare。",
      "runtimeConn 的 algoNeedConnect 由任务选择结果产生，所以算法选择必须早于 ncclCollPreconnect。",
      "如果连接 Job 失败，后续 Plan 不会被发射；统一 cleanup 会给相关 communicator 写入同一 Group 错误。",
    ],
    [
      "doLaunches 对每个 comm 先执行 ncclLaunchPrepare，再按 clique 协调 Before/Kernel/After/Finish 阶段。",
      "同一进程多 Rank 的 launch 顺序不能由任意链表顺序决定，intraComm0/intraNext 提供稳定的 clique 遍历。",
      "非阻塞 Group 用独立线程运行同一个 groupLaunch，成功与失败仍回写 communicator 的 asyncResult。",
    ],
  ],
  "planner-structures": [
    [
      "ncclKernelPlanner 同时保存 coll/P2P/Bcast/RMA 任务计数、Peer 队列、stream 列表和 capturingGraph。",
      "taskAppend 阶段先积累按 API 语义组织的队列；ncclPrepareTasks 之后才转入 collTaskQueue/collWorkQueue 等待组装。",
      "capturingGraph 要求本批用户 stream 属于同一 Graph 或全部未捕获，否则无法建立一致的内部 stream 依赖。",
    ],
    [
      "ncclLaunchPrepare 为每个候选 Plan 建立 ncclKernelPlanBudget，区分内嵌 args 空间和 Work FIFO/持久化空间。",
      "普通非持久 Plan 最多占 Work FIFO 的一半；任务超出预算时当前 Plan 封口，剩余任务进入下一个 Plan。",
      "集合任务必须先于 P2P 排空，因为不同 Rank 若在不同位置切 Plan，会让 Channel 选择分歧并造成挂起。",
    ],
    [
      "plan->reclaimer.fn = reclaimPlan 把 Work、ProxyOp 和回调清理绑定到 Plan 完成，而不是 API 返回。",
      "非持久 Plan 通常由完成事件/回调回收；持久 Plan 的回收则挂到 CUDA Graph destructor。",
      "planQueue、unlaunchedPlansHead 和 persistentRefs 共同区分“已规划”“尚未发射”“仍被 Graph 引用”三种状态。",
    ],
  ],
  "schedule-work": [
    [
      "ncclDevWorkColl 保存 channelLo/channelHi、nWarps、规约参数、count 分片、chunkGrains 和 Direct/注册标志。",
      "它不保存 Host 侧 ncclTaskColl 指针；上传后 Kernel 只依赖可复制的设备字段。",
      "channelLo..channelHi 是闭区间，scheduleCollTasksToPlan 为首、中、尾 Channel 分别计算 countLo/countMid/countHi。",
    ],
    [
      "ncclAddWorkBatchToPlan 只有在 workType、funcId、P2P epoch/round 和容量约束兼容时才扩展现有 Batch。",
      "offsetBase 加 offsetBitset 压缩同类型 Work 的位置；偏移过大或不按 workSize 对齐时创建 extension batch。",
      "Batch 是 Work 元数据的索引/分发结构，不改变用户数据的 Chunk、Slice 或 Step 划分。",
    ],
    [
      "每个使用中的 Channel 都调用 ncclAddWorkBatchToPlan，因此 plan->channelMask 决定本次 Kernel grid 中活跃 block。",
      "plan->threadPerBlock 取所有任务 nWarps*WARP_SIZE 的最大值，同一 Kernel launch 需容纳最宽任务。",
      "设备侧 blockIdx.x 对应 Channel；没有置位的 Channel 不应获得本 Plan 的有效 Work Batch。",
    ],
  ],
  "proxy-plan": [
    [
      "calcCollChunking 先构造 ncclProxyOp 的 pattern、protocol、chunkSteps、sliceSteps、chunkSize 和 channelSize。",
      "ncclProxySaveOp 通过 connector->proxyConn/proxyProgress 判断该边是否真的需要 Host 进度。",
      "ncclAddProxyOpIfNeeded 只在 needed=true 时复制 ProxyOp 到当前 WipPlan 的 per-channel proxyOpQueue。",
    ],
    [
      "Kernel 和 Proxy 都消费同一 task 推导出的 chunkSteps/sliceSteps；Proxy 还得到 sliceSize、loopOffset 和 channelSize。",
      "若两侧对每个 Chunk 消耗的 Step 数不同，Proxy 会读取尚未发布的槽或 GPU 会覆盖尚未发送的槽。",
      "注册 Ring 算法还创建 RingAGAlgorithm/RingARAlgorithm 等 Host 描述，复用同一 chunk/slice 参数计算网络区间。",
    ],
    [
      "Plan 准备阶段把 ProxyOp 留在 Plan 中；uploadProxyOps/ncclProxyStart 才把它们追加到 Proxy 进度线程。",
      "CUDA Graph 或必要的持久引用场景通过 host callback 保证每次重放时按正确时序提交 Proxy 参数。",
      "plan->hasProxyOps 控制是否需要 Host stream 工作，纯 P2P 直接路径可以完全跳过数据进度提交。",
    ],
  ],
  "launch-phases": [
    [
      "ncclLaunchPrepare 先把所有用户 stream 汇聚到 launchStream，并建立 launchStream 与内部 deviceStream 的等待关系。",
      "它同时完成 Plan 切分、Kernel/Proxy 描述生成和 capturingGraph/persistent 判定。",
      "跨 comm 的准备必须在实际 Kernel 前完成，否则某个 Rank 可能先进入设备等待而对端尚未发布 Work。",
    ],
    [
      "ncclLaunchKernelBefore_NoUncapturedCuda 调用 uploadWork，把 Batch/Work 放入 FIFO、持久化 Buffer 或 Kernel args。",
      "ncclLaunchKernel 只负责按 plan->kernelFn、channelMask、threadPerBlock 和动态共享内存发射。",
      "Before 与 Kernel 分离是为了在进程内 launch barrier 后控制哪些 CUDA API 可以安全调用。",
    ],
    [
      "ncclLaunchKernelAfter_NoCuda 处理无需 CUDA 的发射后状态，ncclLaunchFinish 再完成 stream/event 顺序和队列收尾。",
      "非持久 Plan 的 reclaimer 只有在设备工作完成后才能归还 Work/Proxy 节点。",
      "用户 stream 看到的完成顺序由 scratchEvent、strong stream 和 launchOrder 建立，不是 Host 函数返回自然保证。",
    ],
  ],
  "cuda-graph": [
    [
      "普通 Work FIFO 的 offset 会随运行推进，Graph 重放不能依赖下一次一定得到相同的瞬时 FIFO 区间。",
      "捕获时 plan->persistent=true，Work 可以提升为 Persistent/Args 存储，并由 Graph 节点长期引用。",
      "persistentRefs 阻止普通非持久工作在 Graph 仍占用共享执行资源时破坏顺序。",
    ],
    [
      "ncclRegisterCollBuffers 可把用户 Buffer 注册结果写入 task->regBufType 和设备 Work 的 regUsed/netRegUsed。",
      "Graph 注册记录进入 collCleanupQueue，并绑定到 Graph/Plan destructor，不能在捕获 API 返回时释放。",
      "注册优化改变的是数据地址和中转次数，不改变应用对原 Buffer 生命周期必须覆盖 Graph 执行的责任。",
    ],
    [
      "捕获期间不能随意执行会建立新连接的不可捕获 Host/CUDA 操作，因此 runtimeConn 与首次 Graph 使用顺序敏感。",
      "ncclLaunchPrepare 会选择 origin stream 或内部 capture stream，并使用 external event/strong stream 维持可重放顺序。",
      "ProxyOp 需要每次重放重新追加时通过 cudaLaunchHostFunc 进入 Host stream，而不是把一次性的 Proxy 队列节点永久重放。",
    ],
  ],
  "selection-surface": [
    [
      "ncclGetAlgoInfo 的 nBytes 使用 typeSize * ncclFuncMaxSendRecvCount，而不是一律 count*typeSize。",
      "Broadcast/Reduce、AllGather/ReduceScatter 和 AllReduce 的最大收发元素数不同，模型输入必须匹配 collective 语义。",
      "scheduleCollTasksToPlan 另用 ncclFuncTrafficPerByte 估算 Channel 负载；模型字节与总链路流量不是同一数量。",
    ],
    [
      "initCollCostTable 把全部组合初始化为 NCCL_ALGO_PROTO_IGNORE=-1.0，表示候选未启用。",
      "ncclTopoGetAlgoTime 在 bandwidth=0 时也返回 -1.0；非负值才是 topoGetAlgoInfo 可比较的估计时间。",
      "topoGetAlgoInfo 只在 table[a][p] >= 0 且更小时更新最优项；没有候选会报告 ALGO/PROTO 配置或内部能力错误。",
    ],
    [
      "选中 algorithm/protocol 后还要计算 nMaxChannels、nWarps、devFuncId、trafficBytes 和注册/Direct 标志。",
      "Tuner 返回的 nMaxChannels 最后可覆盖拓扑默认 Channel 数，但 Kernel 线程数仍由 NCCL 的组合约束归一化。",
      "因此日志中的 Algo/Proto 只是执行形态的一部分，性能复现还必须记录 Channel、线程和 Chunk 参数。",
    ],
  ],
  "tuning-model": [
    [
      "ncclTopoInitTunerConstants 初始化硬件延迟、平台表和校正参数，形成所有 communicator 调优的经验基线。",
      "这些常量按 PCI/NET、算法与协议分维度，Ring、Tree 和网络路径不会共享一个固定延迟。",
      "环境参数和架构信息会修正基线，所以同一消息大小在不同 GPU/CPU 平台上可得到不同候选排序。",
    ],
    [
      "ncclTopoTuneModel 读取各算法 graph 的 bwIntra/bwInter、latencyInter、nChannels 和节点规模。",
      "它把 bus bandwidth 转换为算法有效 bandwidth，并为 LL、LL128、Tree、PAT、CollNet、NVLS 应用不同折减。",
      "结果写入 comm->bandwidths[coll][algo][proto] 和 comm->latencies[...]，后续单次选择不再重新搜索物理图。",
    ],
    [
      "模型的目标是同一环境下比较候选，因此包含经验折减、平台修正和近似步数。",
      "估计值不包含应用其他 Kernel 竞争、实时 NIC 拥塞或操作系统调度抖动。",
      "用模型解释选择时应说“预计更短”，不能把 time 值当作执行完成时间的精确预测。",
    ],
  ],
  "algo-eligibility": [
    [
      "Broadcast 和 Reduce 在调优表中只启用 Ring；AllReduce 明确排除 PAT。",
      "AllGather/ReduceScatter 可考虑 Ring、PAT、NVLS、CollNet Direct，但是否启用还受功能与平台约束。",
      "候选集合先由 collective 语义裁剪，再计算时间；不是所有算法都先评分后淘汰。",
    ],
    [
      "CollNet 需要 collNetSupport、local arity 和对应插件能力；NVLS 需要 nvlsSupport、NVLS arity 与节点组合条件。",
      "多节点纯 NVLS AllReduce 还要求 CollNet 支持，否则不能完成跨节点阶段。",
      "算法图存在只是必要条件，Connector/插件、设备能力、注册资源和 communicator 配置必须同时成立。",
    ],
    [
      "PAT ReduceScatter 遇到 PreMulSum 或 SumPostDiv 会被排除，因为该路径尚不支持这些规约语义。",
      "FP8 在较深 Ring 上可能因精度损失被乘以大惩罚因子，使无损候选优先。",
      "datatype/op 约束作用在 Cost Table 更新阶段，所以同样字节数也可能选择不同算法。",
    ],
  ],
  "protocol-eligibility": [
    [
      "ProtoLL::calcBytePerStep 明确把 LL Buffer 每 Step 除以 2，因为 16 字节 line 中只有 8 字节是数据。",
      "LLGenericOp 通过每行 flag 判断数据是否属于当前 step，减少独立 head/tail 同步频率。",
      "代价是有效带宽和编码开销，因此 LL 更偏向延迟敏感的小消息。",
    ],
    [
      "LL128 每个 line 保留 flag word，DATAELEMS/LINEELEMS 的换算决定真实 payload。",
      "它依赖对齐、warp 协作和架构能力；调优阶段可以把 LL128 标为条件启用而不是无条件候选。",
      "calcCollChunking 会把 wire chunkSize 转换为 LL128 payload 大小，不能直接使用 Buffer 字节数。",
    ],
    [
      "SIMPLE 的每 Step 基准数据量是 buffSizes[SIMPLE]/NCCL_STEPS，没有行内 flag 折损。",
      "DirectRead/DirectWrite、注册 NET Buffer、NVLS multimem 等大块路径主要建立在 SIMPLE Primitive 上。",
      "它使用显式 head/tail 与 Slice 流水，固定开销较高但更适合大消息带宽。",
    ],
  ],
  "time-model": [
    [
      "ncclTopoTuneModel 为不同算法计算 nsteps、nInterSteps 和硬件延迟组成，而不是只按 Rank 数线性乘一个常量。",
      "Ring、Tree、CollNet、NVLS、PAT 的拓扑阶段数不同，因此相同 bandwidth 也会得到不同 latency。",
      "聚合 numPipeOps 会进入 ncclTopoGetAlgoTime；Ring 按每个 op 计延迟，其他算法按设备 Batch 容量聚合。",
    ],
    [
      "comm->bandwidths 已经应用算法效率、协议 payload 和 graph bw 限制，公式中的 nBytes/bw 不再是裸总线吞吐。",
      "若 bandwidth 为 0，组合直接不可用；负 time 不是“非常快”，而是忽略标记。",
      "最终基础公式为 lat*latCount + nBytes/(1000*bw)，其中 latCount 是源码变量，单位换算由模型约定。",
    ],
    [
      "Tree AllReduce 对小消息按 logSize 查询 treeCorrectionFactor，修正分段流水的实际效率。",
      "多节点 Ring SIMPLE AllReduce 在每 Rank 每 Channel 数据达到阈值后增加 plateau latency 修正。",
      "这些分段条件会造成消息大小附近的选择切换，不能假设算法选择随字节数平滑不变。",
    ],
  ],
  "launch-parameters": [
    [
      "Ring/Tree 默认从 comm->nChannels 开始，当 nBytes < nc*nt*threadThreshold 时逐步减少 nc。",
      "CollNet Direct 用 nHeads 和分级 ncSwitch 调整，NVLS 则以 nvlsChannels 和最多约 16 Channel 的策略为基础。",
      "nMaxChannels 是该任务允许使用的上限，实际调度还会根据同 Plan 任务的 traffic 分配 Channel 区间。",
    ],
    [
      "nt 初始来自 comm->maxThreads[algorithm][protocol]，小消息可能按 128 线程粒度继续缩减。",
      "SIMPLE Ring 增加一个同步 warp，SIMPLE Tree 增加多个同步 warp；Tree/PAT 最终又强制使用最大线程数。",
      "info->nWarps=nt/WARP_SIZE 会写入 ncclDevWorkColl，并参与 plan->threadPerBlock 最大值计算。",
    ],
    [
      "calcCollChunking 先由协议 stepSize 和 Ring 的 chunkSteps/sliceSteps形成基础 chunkSize。",
      "LL 除以 2、LL128 按 DATAELEMS/LINEELEMS 换算，CollNet/NVLS/Tree/PAT 再应用各自上限和循环关系。",
      "Tuner 的 getChunkSize 可以在 nChannels 已知后进一步覆盖 Chunk，但仍必须满足协议 grain 与设备字段编码范围。",
    ],
  ],
  overrides: [
    [
      "parseList 把 NCCL_ALGO/NCCL_PROTO 解析为按 collective 维度的启用表，支持包含与排除表达式。",
      "过滤器只把不允许的 Cost Table 项保持为 IGNORE，不会修改 Ring/Tree Kernel 实现。",
      "若过滤后没有非负候选，topoGetAlgoInfo 返回错误并在告警中附上环境变量值。",
    ],
    [
      "Tuner getCollInfo 接收 NCCL 已构建的完整 Cost Table，可修改成本并返回建议 nChannels。",
      "插件失败并不获得自定义 Kernel 控制权；NCCL 仍用 topoGetAlgoInfo 选择并使用已有执行路径。",
      "getChunkSize 是单独回调，发生在算法协议与 Channel 已确定后，职责边界不同于 getCollInfo。",
    ],
    [
      "可解释实验一次只固定 ALGO、PROTO、Channel/线程或 Chunk 中的一类变量，并保留 NCCL_DEBUG=TUNING 日志。",
      "必须同时记录消息大小、collective、datatype/op、节点与 GPU 拓扑，否则强制结果不能横向比较。",
      "强制候选用于验证模型假设，不应把一次更快直接推广成所有消息和所有拓扑的永久配置。",
    ],
  ],
  "size-vocabulary": [
    [
      "Host calcCollChunking 给出某任务/Channel 的最大 chunkSize；“实际 Chunk 大小”是讲解概念，设备源码通常以局部 nelem 或 chunkSize 表达收缩后的处理量。",
      "Ring 的 nchunksPerLoop 与 nranks 相关，Tree/PAT/NVLS 使用不同 pattern，因此 Chunk 数不能脱离算法定义。",
      "Chunk 是用户数据区间；它不是协议 Buffer 的物理槽，也不是 ncclDevWorkBatch。",
    ],
    [
      "ProtoSimple 模板把 SlicePerChunk 和 StepPerSlice 编译进 Primitive 类型。",
      "genericOp 最多循环 SlicePerChunk 次，每轮执行 waitPeer、地址选择、reduceCopy、barrier 和 postPeer。",
      "设备会对 nelem、16 元素对齐和 step 容量动态收缩 sliceSize，尾 Slice 可以小于名义值。",
    ],
    [
      "step 是单调递增的 64 位逻辑位置，避免槽位绕回后丢失生产消费代数。",
      "物理地址使用 (step % NCCL_STEPS)*stepSize，默认八个槽循环复用。",
      "只有 head/tail 证明旧消费者已离开槽位后，发送者才能让同一物理 slot 承载新的逻辑 step。",
    ],
  ],
  "buffer-sizes": [
    [
      "computeBuffSizes 为 LL、LL128、SIMPLE 分别读取参数或 DEFAULT_LL_BUFFSIZE、DEFAULT_LL128_BUFFSIZE、DEFAULT_BUFFSIZE。",
      "结果写入 comm->buffSizes[proto]，Transport setup 据此分配每条 Connector 的长期协议 Buffer。",
      "不同 communicator 可以因配置得到不同容量；Buffer 大小不是编译期对所有通信域唯一固定。",
    ],
    [
      "SIMPLE 基准 stepSize 字节数为 comm->buffSizes[SIMPLE]/NCCL_STEPS。",
      "Primitive 构造时再除以 sizeof(T) 得到元素容量；datatype 改变元素数但不改变该 Connector 的字节槽大小。",
      "P2P/NET setup 也把字节 stepSize 写入 ncclConnInfo，Host Proxy 与设备 Primitive由此共享容量。",
    ],
    [
      "LL 的 wire line 为 16 字节但 payload 约 8 字节，所以 Host Chunk 和 ProtoLL::calcBytePerStep 都执行一半换算。",
      "LL128 按 NCCL_LL128_DATAELEMS/NCCL_LL128_LINEELEMS 把 wire 容量换为数据元素。",
      "比较协议吞吐时必须区分 allocated bytes、wire bytes 和 user payload，三者不能共用一个 chunkSize 解释。",
    ],
  ],
  "channel-chunk": [
    [
      "calcCollChunking 先根据 collective/algorithm 选择 pattern，并计算 nsteps、nchunksPerLoop 和基础 stepSize。",
      "Ring SIMPLE 只有在对应组合下使用 task->chunkSteps/sliceSteps；其他组合通常把两者归一为 1。",
      "loopSize 由 nChannels*nchunksPerLoop*chunkSize 构成，决定下一轮 loopOffset 的全局跨度。",
    ],
    [
      "设备算法以 channelId、rank 在 Ring/Tree 中的位置和 loopOffset 计算当前 Channel 的 chunk offset。",
      "scheduleCollTasksToPlan 已给 Work 写入 countLo/countMid/countHi 和 chunkGrains，设备不再平均除一次总 count。",
      "同一任务的首、中、尾 Channel 可有不同 count 和 chunkGrains，以减少余数造成的空闲。",
    ],
    [
      "当前实际 nelem/chunkSize 会取剩余元素、协议 grain、算法最小对齐和计划上限的可行值。",
      "最后一个 loop 或 Channel 不足满 Chunk 时只处理有效元素，但算法 step 次序仍需与 Peer 对齐。",
      "Proxy 的 channelSize/loopOffset 同样限制最后区间，不能按满 Chunk 无条件提交网络请求。",
    ],
  ],
  "slice-relation": [
    [
      "Host 为 Ring SIMPLE 设置 proxyOp->sliceSize = chunkSize/chunkSteps*sliceSteps。",
      "设备模板对应 SlicePerChunk=chunkSteps/sliceSteps、StepPerSlice=sliceSteps，二者乘积等于每 Chunk 的 step 数。",
      "这组关系确保 Proxy 和 Kernel 对一个满 Chunk 采用相同 Slice 个数与 Step 推进量。",
    ],
    [
      "genericOp 初值为 stepSize*StepPerSlice，随后取 max(按 nelem 均分并 16 对齐, 容量/32)。",
      "每轮再执行 min(sliceSize, nelem-offset)，所以实际 Slice 不是简单的 nelem/SlicePerChunk 浮点平均。",
      "有效 Slice 结束后仍执行空 Slice 同步循环，保证编译期规定的 SlicePerChunk 次 step 一致。",
    ],
    [
      "减小 Slice 可让发送、网络和规约更早重叠，但会增加 wait/post、barrier、flag 与插件 request 次数。",
      "增大 Slice 减少同步开销，却可能延迟首字节到达并降低流水重叠。",
      "chunkSteps/sliceSteps 是协议和算法折中参数，不能仅凭“粒度更细”判断更快。",
    ],
  ],
  "step-fifo": [
    [
      "SIMPLE waitPeer 的核心条件是 connStepCache + (send?NCCL_STEPS:0) < step + StepPerSlice。",
      "发送端加 NCCL_STEPS 表示只要消费者 head 没落后超过环容量就可写；接收端等待生产者 tail 到达目标 step。",
      "等待循环持续检查 ncclShmem.aborted，使 Abort 能打断设备侧背压等待。",
    ],
    [
      "数据写入和 reduceCopy 完成后先经过线程 barrier，随后 postPeer 才发布新的 head/tail。",
      "系统级 store/fence 保证对端观察到 tail 时，对应 Buffer 数据已经可见。",
      "只同步线程不能替代系统可见性；只更新 head/tail 也不能替代 block 内 worker 协作。",
    ],
    [
      "NET Proxy 读取相同 connFifo[step%NCCL_STEPS]、head 和 tail，并把网络 request 与逻辑 step 关联。",
      "sendProxyProgress 在 test 完成前不能推进可复用 head，recvProxyProgress 在数据/flush 完成前不能发布 tail。",
      "GPU 与 Proxy 共同组成同一生产消费环，任何一方跨越 step 都会造成覆盖或读取旧数据。",
    ],
  ],
  "simple-buffer": [
    [
      "Primitives 构造函数从 ncclConnInfo 读取 buffs、step、head、tail、connFifo 和 ptrExchange。",
      "P2P、SHM、NET 的差异已经被 Transport 归一为这些字段，genericOp 不包含按 Transport 名称分支。",
      "Direct 与 NET offload 通过 flags/指针形态进入模板分支，而不是改写集合算法的外层循环。",
    ],
    [
      "reduceCopy 接收多个 src/dst、RedOp、PreOp/PostOp 与 Multimem 参数，在同一循环中完成加载、规约和存储。",
      "genericOp 根据 Recv/Send/Src/Dst 模板参数在编译期裁掉不存在的路径。",
      "当 Direct receive 的源和目标相同且满足约束时，源码跳过一次本地 copy，但仍保留必要的 send/同步。",
    ],
    [
      "subBarrier 协调当前 worker 子组，barrier 则与非 worker/空 Slice 路径配对。",
      "postPeer 中的 fenceNeeded 依据是否实际存储数据和连接标志决定系统级可见性动作。",
      "Abort 时 workSize 被置 0，但仍走 wait/barrier/post 的清理节奏，避免其他角色永远等待缺失的 step。",
    ],
  ],
  "ll-buffers": [
    [
      "ncclLLFifoLine 把 payload 与 flag 放在同一 line；ProtoLL 明确把每 Step 的有效数据容量除以 2。",
      "LLGenericOp 的 readLL 只有在 flag 匹配当前 recv step 时才接受该 line。",
      "发送端 storeLL 写数据和 sendFlag，接收端 incRecv/postRecv 后才能进入下一代 line。",
    ],
    [
      "LL128 按固定 line 周期插入 flag word，其 payload 比 LL 更高但不是 100%。",
      "loadRegsBegin/loadRegsFinish、recvReduceSendCopy 和 storeRegs 以 warp 协作搬运一组 wire words。",
      "DataEltPerSlice 从 WireWordPerSlice 扣除每个 LL128 line 的 flag 元素后计算。",
    ],
    [
      "行内 flag 解决单个槽内数据代际识别，head/tail/step 仍负责整个循环 Buffer 的容量与复用。",
      "LL/LL128 发送前的 waitSend 按 wire bytes 预留空间，完成后再递增 sendStep/recvStep。",
      "不能因为有 flag 就删除 head/tail 背压，也不能只看 head/tail 就忽略 line 是否属于当前 step。",
    ],
  ],
  "worked-example": [
    [
      "SIMPLE 默认 4 MiB 且 NCCL_STEPS=8 时，单个物理槽的字节容量为 512 KiB。",
      "Ring SIMPLE 的 chunkSteps=4 时，Buffer ceiling 为 512 KiB*4=2 MiB。",
      "sliceSteps=1 时名义 sliceSize=2 MiB/4=512 KiB，模板 SlicePerChunk=4。",
    ],
    [
      "若当前有效 Chunk 只有 600 KiB，genericOp 会按 nelem/(16*4) 计算对齐 Slice，并与 512 KiB/32 下限比较。",
      "每轮取 min(sliceSize, remaining)，所以有效 Slice 总和精确覆盖 600 KiB 对应元素而不越界。",
      "有效数据提前耗尽后仍补完剩余同步 Slice，使发送端与接收端都推进四个逻辑 step。",
    ],
    [
      "增加 Channel 会增大 loopSize，并把 count 划成更多 channelLo..channelHi 区间。",
      "comm->buffSizes 和单 Connector stepSize 不因 nChannels 增加而自动除以 Channel 数。",
      "更多 Channel 会增加并行 block、Connector Buffer 总占用与 Proxy 操作数，因此收益受消息大小和资源上限约束。",
    ],
  ],
  "kernel-generation": [
    [
      "设备函数不是运行时临时拼接出来的：生成脚本先枚举 collective、datatype、redop、algorithm、protocol 的有效组合，再生成函数表和 Kernel 映射。",
      "不支持的组合在构建阶段就不会获得可调用实例；Host 的 Cost Table 因而必须先把这些组合过滤为不可选。",
      "这种生成方式用更大的编译产物换取设备端少分支，使热点循环中的类型、规约和协议大多成为编译期常量。",
    ],
    [
      "Host 通过 ncclDevFuncId(...) 把五维组合压成整数 devFuncId，并把它写入 task、Work Batch 以及 Plan 的 Kernel 选择逻辑。",
      "设备侧 ncclDevFuncTable 使用同一编号顺序；如果 Host 与生成表的枚举顺序不一致，Kernel 会跳到完全错误的模板实例。",
      "P2P 使用 ncclDevFuncId_P2p() 这一专用编号，说明 P2P Work 与 collective Work 共用分派框架，但不是伪装成某个集合算法。",
    ],
    [
      "Plan 用 ncclDevKernelForFunc[devFuncId] 选择实际 __global__ 入口，并用 ncclDevKernelForFuncIsSpecialized 记录该入口是否专化。",
      "ncclKernelMain 先比较 ncclShmem.funcId 与 SpecializedFnId；相等时直接运行专化 RunWorkBatch，否则查 ncclDevFuncTable。",
      "因此 kernelFn 决定本次 Launch 的入口，而 Batch 中的 funcId 决定同一 Kernel 后续 Work 的设备函数，两级选择不能混为一层。",
    ],
  ],
  "kernel-main": [
    [
      "ncclKernelComm 只保留 rank、nRanks、buffSizes、abortFlag、channels 等设备执行所需字段，不携带 Host mutex、Planner 队列或 Bootstrap socket。",
      "Kernel 的第一个 warp 把 ncclKernelComm 拷到 shared memory，第二个 warp拷当前 ncclDevChannel，后续读取都走 ncclShmem。",
      "这种 Host comm 到 Device comm 的精简镜像降低了 Kernel 参数和全局访存，但要求初始化与连接阶段及时同步 comm->devComm/ncclDevChannel。",
    ],
    [
      "args->channelMask 的第 n 个置位 Channel 映射到 blockIdx.x=n；源码用 popcount 反求真实 channelId。",
      "grid.x 等于本 Plan 激活的 Channel 数，而不是 MAXCHANNELS；掩码允许 Channel ID 不连续时仍生成紧凑 Grid。",
      "每个 Channel 的首 Batch 固定放在 batches[blockIdx.x]，所以 Host 完成 Plan 时必须同时维护 Channel 掩码和 Batch 首节点布局。",
    ],
    [
      "首个 Batch 装入 shared memory 后，Kernel 按 specialized fast path 或 ncclDevFuncTable 执行其中全部 Work。",
      "batch.nextJump 指向同一 Channel 的下一段，nextExtends 则表示相邻 Batch 要合并成一次 RunWorkBatch 的连续 Work 集合。",
      "while 循环只有在 nextBatchIx=-1 或 ncclShmem.aborted 非零时退出，因此一个 CUDA Kernel 可以消费同一 Channel 上多个逻辑操作。",
    ],
  ],
  "work-batch-device": [
    [
      "ncclDevWorkBatch 的 workType 区分 P2P、Coll、CollReg、Bcast，funcId 决定具体设备函数；二者共同约束 Work 结构体的解释方式。",
      "offsetBase 是 Work 存储区中的滚动基址，offsetBitset 指出当前 Channel 实际拥有哪些相对槽，不保存用户数据本身。",
      "nextJump 建立当前 Channel 的 Batch 链，nextExtends 允许相同 workType/funcId 的相邻 Batch 在 shared memory 中合并。",
    ],
    [
      "Args 模式把 Batch 后的 Work 直接放进 Kernel 参数区，读取会生成 ld.param；它适合能装进 4 KiB 参数预算的小 Plan。",
      "Fifo 模式让 workBuf 指向 comm->workFifoBufDev，并用 workMask 对 offset 做环形取模；Host 的 produced/consumed 防止覆盖未消费 Work。",
      "Persistent 模式为 CUDA Graph 分配独立 Work Buffer 并长期保留，使 Graph 重放不依赖会被后续 API 覆盖的普通 FIFO。",
    ],
    [
      "loadWorkBatchToShmem 先对 offsetBitset 做 popcount/fns 映射，再按 workType 以 16 字节 pack 把离散 Work 压成连续 shared-memory 数组。",
      "虽然 ncclDevChannel 仍声明 workFifoDone，但当前路径没有读写它；ncclLaunchFinish 改由 Kernel 完成事件回调把 workFifoConsumed 推进到已提交的 workFifoProduced。",
      "waitWorkFifoAvailable 的条件是 desiredProduced-workFifoConsumed 不超过 workFifoBytes，并在等待时同时轮询 abortFlag。",
    ],
  ],
  "algorithm-kernels": [
    [
      "Ring AllReduce 的 ReduceScatter 阶段让每个 Rank 逐跳接收、规约并转发，结束时每个 Rank 只拥有一个已经规约好的数据分片。",
      "随后 AllGather 阶段不再做规约，只把各 Rank 的最终分片沿 Ring 传播，直到每个 Rank 恢复完整结果。",
      "Channel、loopOffset 和 ring index 共同决定某轮处理哪个 Chunk；所谓两阶段是数据所有权变化，不是启动两个互不相关的 communicator。",
    ],
    [
      "Tree 的 up 阶段由叶子向父节点 recvReduceSend，根节点得到规约结果；down 阶段由根向子节点 send/recvCopySend 广播。",
      "ncclTree 的 up、down[] 描述父子连接，Split Tree 等变体改变不同 Channel 使用的树方向和分片分工。",
      "Tree 的分层步数接近高度而不是 nranks，因此小消息延迟可占优，但每层收发和规约的并发形状与 Ring 不同。",
    ],
    [
      "PAT、NVLS、CollNet 改变 partner 选择、Multicast 或网络集合能力，但仍从 ncclDevWorkColl/CollReg 读取同类任务字段。",
      "这些算法各自实现 RunWorkColl 特化，再通过 Primitives 或专用 multimem 指令执行数据阶段，不绕开 Work Batch 分派。",
      "所以新增算法通常同时触及资格判断、图/连接、调优模型和设备模板，仅增加一个 Kernel 函数并不足以形成完整路径。",
    ],
  ],
  "primitives-interface": [
    [
      "Primitive 模板中的 Fan 类型给出 MaxRecv/MaxSend 与实际 nrecv/nsend，并从 ncclShmem.channel 取得对应 peer Connector。",
      "FanSymmetric、FanAsymmetric 等形状表达一进一出、多进多出等通信角色，使同一 genericOp 能服务 Ring、Tree 和 Direct 类路径。",
      "连接形状是编译期上限与运行期 peer 数的组合；它不是拓扑搜索中的整张 Graph，而是当前一步真正使用的边。",
    ],
    [
      "Primitive 把线程划分为 worker、wait/post 与同步角色，nworkers 决定真正执行 reduceCopy 的线程范围。",
      "非 worker 线程仍可能负责轮询 head/tail、交换 Direct 指针或参加 barrier，因此不能把 blockDim 简单等分为纯搬运线程。",
      "算法为 SIMPLE Ring/Tree 增加同步 warp，正是为了让协议控制与数据计算重叠，而不是无条件提高规约算力。",
    ],
    [
      "send、recv、recvReduceSend、recvReduceCopy 等公开方法最终用不同模板布尔参数调用 genericOp。",
      "Recv、Send、Src、Dst、DirectRecv、DirectSend 在编译期裁掉无关地址和同步分支，RedOp/PreOp/PostOp 则定义数据变换。",
      "算法层只表达阶段和 offset，Primitive 层统一解决连接等待、地址形成、规约拷贝和进度发布，两层职责由这些方法隔开。",
    ],
  ],
  "generic-op": [
    [
      "waitPeer 根据 send/recv 方向读取 connStepPtr，并检查当前逻辑 step 是否已获得可写或可读资格。",
      "同一阶段还解析 buffs、connFifo、ptrExchange 与 Direct 指针；只有控制状态满足后，后续线程才可把地址当作本代 Slice 使用。",
      "等待循环持续读取 ncclShmem.aborted，Abort 会把 workSize 置零并让各线程继续走匹配的同步退出路径。",
    ],
    [
      "reduceCopy 同时接受多源、多目标、RedOp、PreOp、PostOp 与 Multimem 参数，是实际加载、规约和存储的热点。",
      "模板为不存在的 Src/Dst/Recv/Send 路径生成空集合，避免运行时在每个元素上重复判断当前操作类型。",
      "尾 Slice 的 nelem 可能小于名义 sliceSize，reduceCopy 只覆盖有效元素；协议仍按约定次数完成 barrier 和 step 推进。",
    ],
    [
      "数据线程先完成 subBarrier/barrier，postPeer 才能发布新的 head 或 tail，保证对端不会看到尚未写完的 Buffer。",
      "涉及 GPU、Host 或 NIC 共享可见性时，postPeer 依据连接标志执行 threadfence_system 或对应 fence。",
      "发布进度是本 Slice 的提交点：在它之前失败可视为数据尚未对 Peer 可用，在它之后槽位代际已经前移。",
    ],
  ],
  "protocol-specialization": [
    [
      "设备生成实例把 Algo 与 Proto 一起放入 RunWorkBatch/RunWorkColl 模板；ProtoSimple、ProtoLL、ProtoLL128 不是运行时字符串分支。",
      "Host 选择 protocol 后把对应 devFuncId 写入 Batch，设备分派因此落到完全匹配的协议 Primitive。",
      "同一 collective/algorithm 的三个协议会形成不同函数实例，Buffer 容量和 Chunk 换算也必须与实例保持一致。",
    ],
    [
      "SIMPLE 用显式 head/tail 和大块 Buffer，支持 Direct 与注册 Buffer；LL 把数据和双 flag 编进每个 fifo line。",
      "LL128 用更高 payload 比例的 line/flag 组织，并依赖更严格的 warp 协作、对齐和平台能力。",
      "三者差异不仅是阈值：wait 条件、有效 payload、写入格式和完成判定都不同，所以不能只换一个 chunkSize 复用同一协议循环。",
    ],
    [
      "NET 设备卸载能力通过 ncclConnInfo 的 flags 和设备 handle 进入 Primitive，而不是让算法层直接调用网络插件。",
      "AnyNetDeviceUnpack 等模板条件会选择设备解包/完成路径；不满足能力时仍回到 Host Proxy 推进。",
      "即使启用设备网络能力，Work Batch、step 和连接进度约束仍存在，offload 只是改变某些数据面动作的执行位置。",
    ],
  ],
  "direct-and-errors": [
    [
      "Direct Write 让发送侧把结果写入接收方提供的用户目标地址，Direct Read 则让接收/计算侧读取发送方暴露的用户源地址。",
      "P2P setup 把 ptrExchange 放入 ncclConnInfo，Primitive 在运行期用它交换 Direct 用户指针并校验连接能力标志。",
      "DirectRecv/DirectSend 模板条件决定地址归属；它们与 sendbuff/recvbuff 是否相同、规约方向和注册状态共同决定可否直达。",
    ],
    [
      "绕过中间协议 Buffer 的一次 copy 不等于绕过 waitPeer、barrier、step 或 Peer 完成语义。",
      "Direct 路径仍通过 Connector 的 head/tail 或指针握手防止用户 Buffer 被过早读取和覆盖。",
      "若地址、拓扑或注册条件不满足，Transport/Planner 会保留 staging 路径，而不是让 Kernel 冒险访问不可达指针。",
    ],
    [
      "ncclKernelMain 的 while 条件检查 ncclShmem.aborted，Primitive 的等待循环还会周期性读取 comm->abortFlag。",
      "观察到 Abort 后 Work 的有效字节数归零，但线程仍完成必要 barrier/post 配对，避免其他 warp 停在一次缺失的同步上。",
      "Host 侧 asyncResult 与 abortFlag 负责把错误带回 API/销毁流程；设备提前退出不能独自完成 Connector、Proxy 和内存清理。",
    ],
  ],
  "why-proxy": [
    [
      "网络插件的 isend/irecv/test、连接握手、内存注册和部分 flush 都是 Host 回调，GPU Kernel 不能直接执行这些普通 CPU ABI。",
      "Proxy 还承担共享 Buffer 分配、GDR 可见性和插件 request 生命周期，这些状态超出单个 GPU block 的控制范围。",
      "纯 P2P/SHM 数据搬运可只靠 GPU Primitive；是否需要 Proxy 取决于 Connector 的 transport 回调，而不是 collective 名称。",
    ],
    [
      "用户 API 线程只负责把任务规划并 Launch 到 stream；若它同步等待每个网络 step，会破坏 CUDA stream 异步语义和计算通信重叠。",
      "网络前进还可能依赖远端同时提交接收，独立 Progress 线程持续 test request 可避免 API 线程之间形成互等。",
      "GroupEnd 在 Launch 后即可返回异步执行，Proxy 则在后台把 GPU tail、网络完成和 GPU head 串成流水。",
    ],
    [
      "规划阶段只有 ncclAddProxyOpIfNeeded 判定连接存在 proxyProgress 时才保存数据 Proxy Op。",
      "ncclProxySaveOp 把 channelId、peer、protocol、nsteps、chunkSteps、sliceSteps 和 Buffer 信息写入 Plan 的 ProxyOp。",
      "Profiler 也能产生控制型 Proxy 事件，因此判断数据面是否走 Proxy 应看 transport progress 回调与 pattern，不能仅看线程是否存在。",
    ],
  ],
  "service-progress": [
    [
      "ncclProxyService 监听 Proxy socket，并按消息类型执行 Init、Setup、Connect、Register、Deregister、Close 等控制回调。",
      "它管理 ncclProxyConnectionPool 和远端请求/响应；这些动作改变连接资源，但不会逐 Slice 搬运用户数据。",
      "Service 使用 poll 处理多个 peer socket，并在 abort 后仍等待相关 peer 安全退出，避免共享 Proxy 资源被提前释放。",
    ],
    [
      "ncclProxyProgress 从 opsPool 取得已发布 ProxyOp，ProxyAppend 转成 ncclProxyArgs 后挂入 active 链表。",
      "progressOps 对每个 active args 调用 connection->tcomm->proxyProgress；NET send/recv 的计数器就在这些回调中推进。",
      "回调把 state 置为 ncclProxyOpNone 后 removeOp 回收 Args；错误则写 proxyState->asyncResult 并退出 Progress 循环。",
    ],
    [
      "当 active Op 无进展时，args->idle 保持 1；Progress 线程重新检查 posted ops，若仍无新增便 std::this_thread::yield。",
      "opsPool 的条件变量用于没有活动任务时的睡眠/唤醒，ProgressAppendOpFreq 控制繁忙时吸收新 Op 的频率。",
      "因此它不是永久满速忙轮询：活跃时优先推进数据，空闲时让出 CPU，并用 profiler 记录 Sleep/Wakeup/Idle/Active 状态。",
    ],
  ],
  "proxy-connection": [
    [
      "proxyRank 表示实际承载 Transport Host 回调的 Rank；它可能是对端本地 Proxy，也可能因 PXN 变成中间 GPU 所在进程。",
      "ncclProxyConnect 先把用户 rank 映射为 top-parent rank，并以该索引复用 peer socket 与 proxyOps。",
      "sameProcess 由 hostHash 与 pidHash 共同判断；同机不同进程仍必须经过 Proxy socket 和可共享的连接表示。",
    ],
    [
      "Service 收到 ncclProxyMsgInit 时分配 ncclProxyConnection，并记录 transport、send/recv 方向和 transportResources。",
      "Setup/Connect 消息随后调用具体 Transport 的 proxySetup/proxyConnect，网络 listen/connect/accept 等 Host 动作在这里执行。",
      "异步 Connect 可返回 ncclInProgress，Service 保留请求并继续 poll，直到插件完成或产生错误。",
    ],
    [
      "GPU 侧 Connector 保存 ncclConnInfo；Host 的 ncclProxyConnector 则保存 connection 指针、rank/tpRank 和 Proxy 提交位置。",
      "连接成功后 Transport 把 Buffer、head/tail、flags 写入 ncclConnInfo，同时把 proxyProgress 回调留在 ProxyConnection 的 tcomm 中。",
      "两者通过同一条逻辑 send/recv Connector 对齐：Kernel 读设备视图，Proxy 读 Host transportResources，step 是共同协议。",
    ],
  ],
  "proxy-op": [
    [
      "逻辑 nsteps 来自算法 pattern、Channel 数据量、chunkSize 和 sliceSteps；不是 Proxy 根据网络 MTU临时猜出的请求数。",
      "ncclProxySaveOp 把 opCount、protocol、chunkSteps、sliceSteps、nbytes 和 pattern 固化，使 Proxy 与已生成 Kernel 使用同一分段。",
      "每个 sub 再保存 peer、channelId、base 与 transport connection，一个 Args 可以承载同一共享连接上的多个 sub。",
    ],
    [
      "ProxyAppend 只有在 connection->shared 且现有 args->opCount 与新 opCount 相同才把 sub 合并进同一 Args。",
      "不满足条件时，新 Args 通过 nextPeer 接到该连接队尾；不同连接则进入 active 的 next 链。",
      "严格合并条件用于保持同一 collective 的 step 对齐；仅因为 protocol 或 peer 相同就合并可能跨越用户操作的顺序边界。",
    ],
    [
      "发送 sub 的 posted 表示已把槽位交给 GPU，transmitted 表示 isend 已成功返回 request，done 表示 test 已确认网络完成。",
      "接收还增加 received：posted 是 irecv 已提交，received 是网络 request 完成，transmitted 是 flush 后数据已发布给 GPU。",
      "args->done 是已完成 sub 的数量，与 sub->done 的 step 位置不是同一计数；所有 sub 完成后 Args 才进入 ncclProxyOpNone。",
    ],
  ],
  "net-send-progress": [
    [
      "posted 先受 sub->done+maxDepth 限制，确保未完成的环形槽不超过 NCCL_STEPS/共享深度。",
      "共享 SIMPLE 路径在这一阶段为 connFifo[buffSlot] 写 offset，并更新 sendHead 给 GPU 释放生产空间。",
      "posted 只代表 GPU 可以生产该 Slice，数据是否已到达由 recvMem->tail、connFifo.size 或 LL/LL128 flag 再确认。",
    ],
    [
      "只有 tail/flag 表明 GPU 数据就绪后，Proxy 才调用 ncclNet->isend，并把 request 保存到该 buffSlot。",
      "isend 返回非空 request 时 transmitted 才增加；这表示发送已经提交给插件，不表示 NIC 已完成传输。",
      "如果插件暂时返回空 request，计数器保持不变并在后续 progress 重试，从而保留同一 Slice 的顺序。",
    ],
    [
      "done 阶段对 request 调用 ncclNet->test；完成后先把 connFifo.size 重置为 -1，再用顺序 fence 发布槽位可复用。",
      "非共享路径最后把 sendMem->head 更新为 base+done，GPU 发送者由此知道旧 Step 已被网络消费。",
      "只有 sub->done==sub->nsteps 才增加 args->done，所以“Kernel 写完 Buffer”和“网络发送完成”是两个不同完成点。",
    ],
  ],
  "net-recv-progress": [
    [
      "接收 Proxy 先为一个或多个 sub 计算目标 Buffer、size、tag 和 mhandle，再调用 ncclNet->irecv。",
      "irecv 返回 request 后 posted 才按 sliceSteps 增加；这是预投递接收，发生时网络数据可以尚未到达。",
      "共享 Receive 可把多个 sub 聚成 multi-recv，recvRequestsCache 记录 request 与各 sub 的对应关系。",
    ],
    [
      "ncclNet->test 确认接收 request 后，Proxy 保存返回长度到 sub->transSize、重置 connFifo.size sentinel，并推进 received。",
      "若 SIMPLE+GDR 需要可见性刷新，则通过 GDRCopy read 或 ncclNet->iflush 建立 NIC DMA 对 GPU 的完成可见性。",
      "flush request 完成前 transmitted 不会前移，因此 received 只是网络到达，尚不是 GPU 可以安全消费的承诺。",
    ],
    [
      "flush 完成后 Proxy 先做顺序 fence，再把 recvMem->tail 写为 base+transmitted，GPU 的 waitPeer 才会放行。",
      "GPU 消费完成会推进 sendMem->head；Proxy 观察 head 后才增加 sub->done 并通知可回收 multi-recv request。",
      "完整接收闭环是 posted→received→transmitted→done，分别对应提交、到达、对 GPU 可见和被 GPU 消费。",
    ],
  ],
  "shared-network": [
    [
      "NCCL_NET_MAP_GET_POINTER 根据 connectMap 中的内存类型与 offset 还原 CPU/GPU 指针，避免跨进程交换失效的裸虚拟地址。",
      "connectMap 同时描述 sendMem、recvMem、协议 buffs 和可选 GDR sync 区域，使 Setup 响应可以在另一进程重建一致视图。",
      "偏移量只有结合对应共享段基址才有意义，不能把 connectMap 的数字直接当作 GPU 地址。",
    ],
    [
      "shared 模式可复用 netComm、共享协议 Buffer 和注册资源，减少每 Channel 独立连接与 MR 的建立成本。",
      "共享会限制并发深度：maxDepth 取 NCCL_STEPS 与 NCCL_SHARED_STEPS/args->nsubs 的较小值。",
      "ProxyAppend 只合并相同 opCount 的共享连接操作，防止复用资源时破坏 collective 顺序。",
    ],
    [
      "sharedBuffersGet 以 channelId、sharedBuffSlot 和 sub 索引分配 offset，不同 Channel 不会无条件写同一物理片段。",
      "每个 sub 仍保留独立 base、posted/received/transmitted/done 与 request 槽，完成状态不会因共享 netComm 而合并。",
      "共享优化复用的是底层资源，不是取消逻辑隔离；Channel/Step/Slot 三个索引仍共同决定数据归属。",
    ],
  ],
  "proxy-failure": [
    [
      "错误可发生在 Service 的 Setup/Connect/Register，也可发生在 Progress 的 isend/irecv/test/iflush。",
      "控制请求把回调返回值写入响应；数据 Progress 则保留遇到的第一个错误并存入 proxyState->asyncResult。",
      "插件异步返回 ncclInProgress 与真正失败不同，Service 必须继续 poll，不能把尚未完成误报为错误。",
    ],
    [
      "Proxy Progress 循环同时检查 state->stop 与共享 abortFlag；错误写 asyncResult 后，Host API 的异步错误查询能够看到它。",
      "GPU Primitive 的等待循环读取 abortFlag，避免网络失败后 Kernel 永久卡在没有对端推进的 head/tail。",
      "同一个故障因此沿 Proxy asyncResult、communicator abortFlag 和设备 ncclShmem.aborted 三层传播。",
    ],
    [
      "退出时先阻止新 Op，再让 active Op 停止或完成，随后 join Progress/Service 线程并释放 connection/transportResources。",
      "Service 即使看到本地 abort，也要等待仍连接的 peer 退出；源码明确说明提前释放共享 Proxy 可导致悬空访问。",
      "故障清理不是简单 kill 线程：socket、插件 request、注册句柄和 GPU 可见内存都需要按所有权逆序回收。",
    ],
  ],
  collnet: [
    [
      "CollNet 候选需要插件报告集合能力、CollNet Graph 成功、节点/Head 数满足约束，并通过 collective/protocol 支持矩阵。",
      "任何一层失败都会把 Cost Table 中的 CollNet Direct/Chain 项标为不可选，而不是在 Kernel 内临时回退。",
      "图搜索为 CollNet 计算 nChannels、bwIntra/bwInter 与 head 排列，调优模型据此估算网络集合阶段成本。",
    ],
    [
      "ncclCollNetSetup 为本地 Rank 建立到 CollNet head/root 的专属 send/recv Connector，并通过 Proxy 调用插件 listen/connect。",
      "Setup 还分配 CollNet 共享资源、注册 Buffer 能力和 dense rank 映射，这些字段不属于普通 Ring NET Connector。",
      "初始化完成只表示路径可用；实际 collective 仍由 Planner 按所选 algorithm 保存对应 ProxyOp 和设备 Work。",
    ],
    [
      "CollNet Direct 让多个 head 直接参与分片集合，设备侧使用 ncclDirect 的 up/down 连接形状。",
      "CollNet Chain 把节点内阶段组织成链式上下行，通常拥有不同的延迟、带宽和 Channel 数模型。",
      "两者都可能由 GPU 完成节点内收集/分发、Proxy 驱动网络插件集合；算法名决定这两部分怎样拼接。",
    ],
  ],
  nvls: [
    [
      "NVLS 依赖 CUDA Multicast/cuMem 能力、支持的 GPU 架构与 NVLink 域；ncclNvlsSetup 会在条件不满足时保持 nChannels 为零。",
      "每个参与 Rank 必须能导入同一 Multicast 对象并映射权限，任一 Rank 能力不一致都不能只让部分 Rank 启用。",
      "拓扑阶段还限制本地 head/Channel 数，调优层随后才把 NVLS 或 NVLS_TREE 放入可选集合。",
    ],
    [
      "ncclNvlsBufferSetup 同时准备每 Rank 的 Unicast 映射与团队共享的 Multicast 映射。",
      "Unicast 地址用于访问某个 Rank 的普通存储，Multicast 地址让支持的 multimem load/reduce/store 对多个成员产生集合语义。",
      "注册用户 Buffer 时还要分别记录 regUCSize 与 regMCSize；二者生命周期和反注册动作不能只用一个裸地址表示。",
    ],
    [
      "NVLS 主要解决单 NVLink 域内的快速 Reduce/AllGather 阶段，跨节点时仍需要额外网络集合能力。",
      "NVLS_TREE 用 Tree 连接承接跨节点阶段，再与节点内 Multicast 组合；它不是把纯 NVLS Kernel 改个名字。",
      "纯 NVLS、NVLS_TREE 的资格与成本分别建模，选择结果会写入不同 devFuncId 和 pattern。",
    ],
  ],
  pat: [
    [
      "PAT 为每一步计算动态 partner 和数据区间，通信边随 step 变化，不是固定读取 Ring 的 prev/next。",
      "PatAGAlgorithm/PatRSAlgorithm 根据 rank、nranks 和 offset 维护 phase、lastA/lastB 等状态，生成递归式交换计划。",
      "初始化通过 ncclTransportPatConnect 预建 PAT 可能使用的 P2P 连接，设备运行时再选择本步 partner。",
    ],
    [
      "AllGather 从本 Rank 已知分片出发，逐步与 partner 交换更大的连续/分段区间，直到覆盖全体输入。",
      "ReduceScatter 方向相反：收到 partner 数据后规约，并逐步缩小当前 Rank 需要保留的目标区间。",
      "二者共享 PAT 思想但使用不同 PatAG/PatRS 状态机，不能把 ReduceScatter 简化成 AllGather 倒放。",
    ],
    [
      "当前源码只为 AllGather 与 ReduceScatter 的 PAT 特化设备算法，并在选择层施加协议、Rank 数和消息条件。",
      "PAT 减少某些规模下的阶段或链路浪费，但动态 partner、连接数和不均匀尾块也会增加固定开销。",
      "所以 PAT 只在 Cost Table 预测优于 Ring 等候选时启用，不是所有非幂次 Rank 的默认替代品。",
    ],
  ],
  "runtime-connect": [
    [
      "为每个算法、Channel 和 Peer 预先建立全部 Connector 会放大初始化控制消息、内存和插件连接成本。",
      "runtimeConn 模式让 communicator 先完成基础可用状态，再由首次使用某算法时补建其 Channel 连接。",
      "延迟建连改变的是建连时机，不改变 Bootstrap/Topo/comm 的一次性初始化，也不允许跳过 Transport canConnect。",
    ],
    [
      "P2P 任务按 connIndex 检查 send/recv Connector 的 connected 状态，并在 Prepare/Preconnect 阶段补齐指定 peer。",
      "collective 则检查 comm->initAlgoChannels[algorithm]，首次选择该算法时调用对应的算法 Channel 连接流程。",
      "两类触发都发生在 Kernel Launch 前；设备不能在 genericOp 等待时自行创建 Host Transport。",
    ],
    [
      "CUDA Graph 重放要求资源地址和依赖稳定，第一次 capture 内临时建 socket、共享内存或网络连接会破坏可捕获性。",
      "因此需要在 capture 前预热可能使用的 P2P/collective 路径，或让 Planner 采用已经完成的 runtime connection。",
      "Graph 的 persistent Work 只固定任务描述，不会自动把尚未建立的 Transport 连接变成持久资源。",
    ],
  ],
  "buffer-registration": [
    [
      "ncclRegister 把用户区间按 regCache.pageSize 向下/向上对齐，并在当前 comm->regCache 中查找可覆盖区间。",
      "命中已有更大区间时复用同一 ncclReg 并增加引用；否则按 begAddr 有序插入新槽。",
      "缓存归属于 communicator，因此相同虚拟地址在不同通信域仍需独立验证拓扑、Peer 和网络注册能力。",
    ],
    [
      "一个 ncclReg 可同时拥有 NET、IPC、NVLS、CollNet 等完成状态和句柄，Planner 以 regBufType 位图记录本次任务实际可用类型。",
      "NET 注册绑定 proxyConn/mhandle，IPC 记录 peer 导入信息，NVLS 记录 Multicast handle 与 UC/MC 大小。",
      "注册成功不等于所有算法都直达：所选 Transport、protocol 和设备 Work 还要分别检查相应位。",
    ],
    [
      "普通 ncclCommRegister 增加 localRefs，Graph 路径增加 graphRefs；两个计数分离，避免 Graph 重放期间被用户提前注销。",
      "只有相关引用都归零时 regCleanup 才按 NET、NVLS、CollNet、IPC 各自的所有权释放句柄。",
      "Graph 注册单独计数的本质是延长资源生命周期，不是复制用户 Buffer 或改变 sendbuff/recvbuff 的归属。",
    ],
  ],
  mnnvl: [
    [
      "fillInfo 收集每个 GPU 的 fabricInfo；ncclMnnvlCheck 要求所有 Rank 的 Fabric state 都是 COMPLETED 且 clusterUuid 非零。",
      "相同 clusterUuid 计入同一 NVL domain，相同 clusterUuid+cliqueId 才进入当前 comm->clique.ranks。",
      "源码同时记录 nvlDomainSize 与 clique.size，因为 split 后 Clique 可能只剩一个 Rank，但外部 NVL domain 仍然存在。",
    ],
    [
      "MNNVL 先要求 cuMem 开启和设备报告 CU_DEVICE_ATTRIBUTE_HANDLE_TYPE_FABRIC_SUPPORTED。",
      "随后实际分配 FABRIC handle 内存并执行 export/import 测试，能力位存在但 IMEX 配置不可用时会返回系统错误。",
      "验证成功后全局 ncclCuMemHandleType 被设为 CU_MEM_HANDLE_TYPE_FABRIC，comm->MNNVL 才提交为 1。",
    ],
    [
      "跨 Host P2P 检查会结合 MNNVL domain/clique 与 P2P_CUMEM 能力，决定是否能用 Fabric handle 建立直接映射。",
      "若不满足 Fabric 可达性，拓扑路径仍会落到 PATH_NET/PXN 等普通网络方案，而不是因 MNNVL 标志强行 P2P。",
      "因此 MNNVL 是 Transport/拓扑能力扩展，不是一个独立 collective；Ring、Tree 等算法可在其连接之上执行。",
    ],
  ],
  "symmetric-rma-gin": [
    [
      "对称内存要求各 Rank 在同一 Window 中使用一致 offset 布局，设备可由本地基址、peer 映射和 offset 推导远端地址。",
      "symmetric Kernel 读取 Window/Signal 等专用设备结构，不需要为每次访问在 Work 中携带所有远端裸指针。",
      "这种地址可推导性只在已建立的对称域内成立，普通 cudaMalloc Buffer 不会自动获得对称语义。",
    ],
    [
      "ncclGinConnectOnce 在 communicator 上一次性建立 GIN 连接与设备上下文，把网络插件可用能力转换为设备可消费的队列/handle。",
      "Host 仍负责插件连接、注册和错误处理，设备侧通过 GIN 描述提交工作；这与普通 Proxy 每 Slice 驱动是不同进度模型。",
      "GIN 是否可用由插件/平台能力门槛决定，不可用时普通 NET Proxy 路径仍是独立后备实现。",
    ],
    [
      "RMA 任务在 Planner 中标记 plan->isRma，uploadWork 会跳过普通 collective Work 上传。",
      "ncclLaunchRma 为 RMA Plan 执行专属 Host/设备启动与 Proxy 协调，不走 ncclDevKernelForFunc 的普通集合 Kernel 入口。",
      "因此 RMA、对称集合和普通 collective 可以共享 Group/Plan 外壳，但任务描述、Launch 与完成语义各有专用分支。",
    ],
  ],
  observability: [
    [
      "NCCL_DEBUG 控制日志级别，NCCL_DEBUG_SUBSYS 把 INIT、GRAPH、TUNING、COLL、P2P、NET、PROXY、REG、RAS 等子系统映射为位图。",
      "INIT/GRAPH 日志可反推拓扑图和连接产物，TUNING 日志解释算法协议选择，PROXY/NET 日志则定位 step/request 停滞。",
      "日志是决策结果的观测面；要回到源码判断原因，必须同时带上 rank、channel、peer、opCount 与消息大小。",
    ],
    [
      "Profiler 从 Group API/Task 延伸到 Kernel、Kernel Channel、Proxy Op、Proxy Step 和 Proxy Control 事件。",
      "Proxy Step 状态明确区分 SendGPUWait、SendPeerWait、SendWait、RecvWait、RecvFlushWait、RecvGPUWait。",
      "这些事件把 Host 规划、GPU 执行与网络进度按 opCount/channel/sub 关联，可判断耗时落在生产、网络还是消费阶段。",
    ],
    [
      "RAS 在进程内只创建一个线程/监听端口，通过 RAS_ADD_RANKS 接收 communicator 的 Rank 与 Bootstrap 地址。",
      "RAS 网络交换 keepalive、peer update 与 collective request，维护 peersHash/deadPeersHash 并向客户端报告生命周期事件。",
      "它面向长期运行中的健康与故障诊断，不参与正常 collective 数据搬运；关闭 RAS 不会替代 asyncError/abort 语义。",
    ],
  ],
};
