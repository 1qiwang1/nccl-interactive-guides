"use client";

import {
  Gauge,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  lessonVisualGroups,
  scalePhases,
  topicStoryboards,
  type StoryPhase,
} from "./visualScenarios";
import type { TopicScenario, WalkthroughTracePhase } from "./teachingContent";

type MechanismStep = {
  label: string;
  detail: string;
  actor: string;
};

type StoryController = {
  phase: number;
  playing: boolean;
  speed: number;
  reducedMotion: boolean;
  setPlaying: (playing: boolean) => void;
  setSpeed: (speed: number) => void;
  next: () => void;
  previous: () => void;
  reset: () => void;
  select: (phase: number) => void;
};

function useStoryboard(count: number): StoryController {
  const [phase, setPhase] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      setReducedMotion(media.matches);
      if (media.matches) setPlaying(false);
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!playing || reducedMotion || count <= 1) return;
    const timer = window.setInterval(
      () => setPhase((current) => (current + 1) % count),
      2300 / speed,
    );
    return () => window.clearInterval(timer);
  }, [count, playing, reducedMotion, speed]);

  return {
    phase,
    playing,
    speed,
    reducedMotion,
    setPlaying,
    setSpeed,
    next: () => setPhase((current) => (current + 1) % count),
    previous: () => setPhase((current) => (current - 1 + count) % count),
    reset: () => {
      setPhase(0);
      setPlaying(false);
    },
    select: setPhase,
  };
}

function StoryControls({
  controller,
  label,
}: {
  controller: StoryController;
  label: string;
}) {
  return (
    <div className="story-controls" aria-label={`${label} 播放控制`}>
      <button
        aria-label="回到第一阶段"
        className="story-icon-button"
        onClick={controller.reset}
        title="回到第一阶段"
        type="button"
      >
        <RotateCcw aria-hidden="true" />
      </button>
      <button
        aria-label="上一阶段"
        className="story-icon-button"
        onClick={controller.previous}
        title="上一阶段"
        type="button"
      >
        <SkipBack aria-hidden="true" />
      </button>
      <button
        aria-label={controller.playing ? "暂停动画" : "播放动画"}
        className="story-icon-button story-play-button"
        onClick={() => controller.setPlaying(!controller.playing)}
        title={controller.playing ? "暂停动画" : "播放动画"}
        type="button"
      >
        {controller.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
      </button>
      <button
        aria-label="下一阶段"
        className="story-icon-button"
        onClick={controller.next}
        title="下一阶段"
        type="button"
      >
        <SkipForward aria-hidden="true" />
      </button>
      <div className="speed-control" aria-label="动画速度">
        <Gauge aria-hidden="true" />
        {[0.75, 1, 1.5].map((speed) => (
          <button
            aria-pressed={controller.speed === speed}
            key={speed}
            onClick={() => controller.setSpeed(speed)}
            type="button"
          >
            {speed}×
          </button>
        ))}
      </div>
    </div>
  );
}

function StoryReadout({
  phase,
  index,
  total,
}: {
  phase: StoryPhase;
  index: number;
  total: number;
}) {
  return (
    <div className="story-readout" aria-live="polite">
      <span>
        {String(index + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}
      </span>
      <div>
        <strong>{phase.label}</strong>
        <p>{phase.detail}</p>
      </div>
      <code>{phase.code}</code>
    </div>
  );
}

function StoryPhaseStrip({
  controller,
  phases,
}: {
  controller: StoryController;
  phases: StoryPhase[];
}) {
  return (
    <div className="story-phase-strip" aria-label="动画阶段">
      {phases.map((phase, index) => (
        <button
          aria-label={`跳到阶段 ${index + 1}：${phase.label}`}
          aria-pressed={controller.phase === index}
          className={controller.phase === index ? "is-active" : ""}
          key={phase.label}
          onClick={() => controller.select(index)}
          title={phase.label}
          type="button"
        >
          <span>{String(index + 1).padStart(2, "0")}</span>
        </button>
      ))}
    </div>
  );
}

function MotionLegend() {
  return (
    <div className="motion-legend" aria-label="动画符号图例">
      <span className="legend-data"><i />数据载荷</span>
      <span className="legend-control"><i />控制消息</span>
      <span className="legend-completion"><i />完成 / 信用发布</span>
    </div>
  );
}

export function ScaleHierarchyAnimation() {
  const controller = useStoryboard(scalePhases.length);
  const phase = scalePhases[controller.phase];
  const tier = controller.phase < 2 ? 0 : controller.phase < 4 ? 1 : 2;

  return (
    <section className="motion-panel scale-hierarchy" id="scale-hierarchy">
      <div className="motion-panel-heading">
        <div>
          <span className="motion-eyebrow">Animated hierarchy</span>
          <h2>Scale-in、Scale-up、Scale-out 数据路径</h2>
          <p>这里的 Scale-in 是 GPU 内部执行层，Scale-up 是节点内 GPU 互联，Scale-out 是跨节点网络层。</p>
        </div>
        <StoryControls controller={controller} label="通信层次动画" />
      </div>
      <MotionLegend />

      <div className="scale-stage" data-active-tier={tier}>
        <div className={`scale-tier scale-in-tier ${tier === 0 ? "is-active" : ""}`}>
          <div className="scale-tier-title">
            <span>01</span>
            <div>
              <strong>Scale-in</strong>
              <small>单 GPU 内部</small>
            </div>
          </div>
          <div className="scale-tier-canvas local-canvas">
            <div className="hardware-node thread-node">Threads</div>
            <div className="hardware-link">
              <i />
            </div>
            <div className="hardware-node sm-node">Warp / SM</div>
            <div className="hardware-link">
              <i />
            </div>
            <div className="hardware-node memory-node">Shared / HBM</div>
            {tier === 0 ? <span className="data-packet">{phase.token}</span> : null}
          </div>
        </div>

        <div className={`scale-tier scale-up-tier ${tier === 1 ? "is-active" : ""}`}>
          <div className="scale-tier-title">
            <span>02</span>
            <div>
              <strong>Scale-up</strong>
              <small>单节点多 GPU</small>
            </div>
          </div>
          <div className="scale-tier-canvas node-canvas">
            <div className="gpu-cluster">
              <span className="mini-gpu">GPU 0</span>
              <span className="mini-gpu">GPU 1</span>
              <span className="switch-node">NVSwitch / PCIe</span>
              <span className="mini-gpu">GPU 2</span>
              <span className="mini-gpu">GPU 3</span>
            </div>
            {tier === 1 ? <span className="data-packet">{phase.token}</span> : null}
          </div>
        </div>

        <div className={`scale-tier scale-out-tier ${tier === 2 ? "is-active" : ""}`}>
          <div className="scale-tier-title">
            <span>03</span>
            <div>
              <strong>Scale-out</strong>
              <small>跨节点网络</small>
            </div>
          </div>
          <div className="scale-tier-canvas fabric-canvas">
            <div className="fabric-endpoint">
              <span>GPU</span>
              <strong>NIC A</strong>
            </div>
            <div className="fabric-wire">
              <i />
              <em>RDMA Fabric</em>
            </div>
            <div className="fabric-endpoint">
              <strong>NIC B</strong>
              <span>GPU</span>
            </div>
            {tier === 2 ? <span className="data-packet">{phase.token}</span> : null}
          </div>
        </div>
      </div>

      <StoryReadout index={controller.phase} phase={phase} total={scalePhases.length} />
      <StoryPhaseStrip controller={controller} phases={scalePhases} />
    </section>
  );
}

function InitScene({ phase }: { phase: number }) {
  return (
    <div className="topic-scene init-scene" data-phase={phase}>
      <div className="bootstrap-root-node">
        <span>UniqueId</span>
        <strong>Bootstrap Root</strong>
      </div>
      <div className="rank-row">
        {[0, 1, 2, 3].map((rank) => (
          <div className={`rank-machine rank-${rank}`} key={rank}>
            <span>Rank {rank}</span>
            <strong>{phase === 0 ? "ncclComm" : phase < 3 ? "PeerInfo" : phase < 5 ? "Channel" : "devComm"}</strong>
            <i />
          </div>
        ))}
      </div>
      <div className="scene-bus">
        <span className="moving-control-token">{phase < 2 ? "控制连接" : phase === 2 ? "AllGather" : phase === 4 ? "connectInfo" : "设备提交"}</span>
      </div>
    </div>
  );
}

function TopologyScene({ phase }: { phase: number }) {
  return (
    <div className="topic-scene topology-scene" data-phase={phase}>
      <div className="topology-node topo-gpu0">GPU 0</div>
      <div className="topology-node topo-gpu1">GPU 1</div>
      <div className="topology-node topo-cpu">CPU / PCI</div>
      <div className="topology-node topo-nic">NIC 0</div>
      <div className="topology-node topo-nvs">NVSwitch</div>
      <span className="topo-edge edge-g0-nvs" />
      <span className="topo-edge edge-g1-nvs" />
      <span className="topo-edge edge-g0-cpu" />
      <span className="topo-edge edge-g1-cpu" />
      <span className="topo-edge edge-cpu-nic" />
      <span className="topology-token">{phase < 2 ? "Link" : phase < 4 ? "Path" : "Candidate"}</span>
      <div className="graph-result">
        <strong>{phase < 4 ? "ncclTopoSystem" : phase === 4 ? "Ring: 0 → 1 → 0" : "Global Ring / Tree"}</strong>
        <small>{phase < 2 ? "物理事实" : phase < 4 ? "策略后的可达性" : "搜索产物"}</small>
      </div>
    </div>
  );
}

function TransportScene({ phase }: { phase: number }) {
  const modes = ["P2P", "SHM", "NET"];
  return (
    <div className="topic-scene transport-scene" data-phase={phase}>
      <div className="transport-peer">
        <span>Rank A · send</span>
        <strong>{phase < 2 ? "Connector" : phase < 5 ? "resources" : "devPeers"}</strong>
      </div>
      <div className="transport-handshake">
        <div className="transport-mode-row">
          {modes.map((mode, index) => (
            <span className={(phase + index) % 3 === 1 ? "is-active" : ""} key={mode}>{mode}</span>
          ))}
        </div>
        <div className="handshake-wire">
          <i />
          <strong>{phase === 0 ? "connect bit" : phase === 1 ? "canConnect" : phase === 2 ? "setup" : phase === 3 ? "Bootstrap exchange" : phase === 4 ? "connect" : "ncclConnInfo"}</strong>
          <span className="moving-control-token">handle</span>
        </div>
      </div>
      <div className="transport-peer">
        <span>Rank B · recv</span>
        <strong>{phase < 2 ? "Connector" : phase < 5 ? "resources" : "devPeers"}</strong>
      </div>
    </div>
  );
}

function PlannerScene({ phase }: { phase: number }) {
  return (
    <div className="topic-scene planner-scene" data-phase={phase}>
      <div className="task-stack">
        {["AllReduce", "Send", "Broadcast"].map((task, index) => (
          <span className={phase === 0 || phase === 1 ? "is-active" : ""} key={task}>
            <small>Task {index + 1}</small>
            {task}
          </span>
        ))}
      </div>
      <div className="planner-core">
        <span>Planner</span>
        <strong>{phase < 2 ? "collTaskQueue / p2pTaskQueue" : phase < 4 ? "scheduleTasksToPlan" : "finishPlan"}</strong>
        <i />
      </div>
      <div className="plan-output">
        <div className="plan-channel"><span>Ch 0</span><i /><i /></div>
        <div className="plan-channel"><span>Ch 1</span><i /></div>
        <div className="plan-channel"><span>Ch 2</span><i /><i /></div>
        <div className="kernel-grid">
          <span>Block 0</span><span>Block 1</span><span>Block 2</span>
        </div>
      </div>
      <span className="planner-token">{phase < 2 ? "Task" : phase < 4 ? "Work" : phase === 4 ? "Plan" : "Launch"}</span>
    </div>
  );
}

function SelectionScene({ phase }: { phase: number }) {
  const rows = ["Ring", "Tree", "PAT", "CollNet", "NVLS"];
  const columns = ["LL", "LL128", "SIMPLE"];
  return (
    <div className="topic-scene selection-scene" data-phase={phase}>
      <div className="cost-matrix">
        <span className="matrix-corner">Cost Table</span>
        {columns.map((column) => <strong key={column}>{column}</strong>)}
        {rows.flatMap((row, rowIndex) => [
          <strong className="matrix-row-label" key={`${row}-label`}>{row}</strong>,
          ...columns.map((column, columnIndex) => {
            const ignored = phase >= 1 && ((rowIndex + columnIndex) % 4 === 0 || (row === "PAT" && column !== "SIMPLE"));
            const winner = phase === 4 && row === "Ring" && column === "SIMPLE";
            return (
              <span className={`${ignored ? "is-ignored" : ""} ${winner ? "is-winner" : ""}`} key={`${row}-${column}`}>
                {ignored ? "×" : phase < 3 ? "候选" : `${(rowIndex + 1) * 3 + columnIndex + 2}. ${rowIndex % 2 ? "8" : "2"} μs`}
              </span>
            );
          }),
        ])}
      </div>
      <div className="selection-result">
        <span>{phase < 3 ? "过滤候选" : phase === 3 ? "填入预计时间" : "Winner"}</span>
        <strong>{phase === 4 ? "Ring + SIMPLE" : "algorithm × protocol"}</strong>
      </div>
    </div>
  );
}

function ChunkScene({ phase }: { phase: number }) {
  return (
    <div className="topic-scene chunk-scene" data-phase={phase}>
      <div className="message-bar">
        <span>用户消息</span>
        <i />
      </div>
      <div className="channel-bars">
        {[0, 1, 2, 3].map((channel) => (
          <div className={channel === 1 ? "is-selected" : ""} key={channel}>
            <span>Channel {channel}</span>
            <i />
          </div>
        ))}
      </div>
      <div className="chunk-zoom">
        <strong>Channel 1 · Chunk</strong>
        <div className="slice-row">
          {[0, 1, 2, 3].map((slice) => <span className={phase >= 3 && slice === (phase - 3) % 4 ? "is-active" : ""} key={slice}>Slice {slice}</span>)}
        </div>
        <div className="step-slots">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((slot) => <span className={slot === phase ? "is-active" : ""} key={slot}>{slot}</span>)}
        </div>
      </div>
      <span className="chunk-token">{phase < 2 ? "channel" : phase === 2 ? "Chunk" : phase === 3 ? "Slice" : phase === 4 ? "Step" : "slot"}</span>
    </div>
  );
}

function KernelScene({ phase }: { phase: number }) {
  return (
    <div className="topic-scene kernel-scene" data-phase={phase}>
      <div className="kernel-blocks">
        {[0, 1, 2].map((block) => (
          <div className={block === 1 ? "is-active" : ""} key={block}>
            <span>blockIdx.x = {block}</span>
            <strong>Channel {block === 1 ? 3 : block}</strong>
          </div>
        ))}
      </div>
      <div className="shared-work">
        <span>Shared Memory</span>
        <strong>{phase < 2 ? "ncclKernelComm + ncclDevChannel" : phase === 2 ? "ncclDevWorkBatch" : phase === 3 ? "RunWorkBatch" : phase === 4 ? "RunWorkColl" : "Primitives"}</strong>
      </div>
      <div className="primitive-pipeline">
        {["waitPeer", "reduceCopy", "barrier", "postPeer"].map((stage, index) => (
          <span className={phase === 5 && index <= 2 ? "is-active" : ""} key={stage}>{stage}</span>
        ))}
      </div>
      <span className="kernel-token">{phase < 2 ? "context" : phase < 4 ? "Work" : phase === 4 ? "Chunk" : "Slice"}</span>
    </div>
  );
}

function ProxyScene({ phase }: { phase: number }) {
  const lanes = [
    ["GPU Send", phase < 3 ? "tail / connFifo" : "head credit"],
    ["Send Proxy", phase < 3 ? "posted → transmitted" : "test → done"],
    ["NIC / Fabric", phase === 3 ? "request in flight" : "network"],
    ["Recv Proxy", phase < 4 ? "irecv posted" : phase === 4 ? "received → flush" : "tail publish"],
    ["GPU Recv", phase === 5 ? "waitPeer released" : "waiting tail"],
  ];
  return (
    <div className="topic-scene proxy-scene" data-phase={phase}>
      {lanes.map(([label, state], index) => (
        <div className={`proxy-lane proxy-lane-${index}`} key={label}>
          <strong>{label}</strong>
          <i />
          <code>{state}</code>
        </div>
      ))}
      <span className="proxy-token">{phase < 2 ? "ProxyOp" : phase === 2 ? "Slice" : phase === 3 ? "request" : phase === 4 ? "DMA" : "credit"}</span>
      <div className="proxy-counters">
        <span>posted {phase >= 2 ? 1 : 0}</span>
        <span>received {phase >= 4 ? 1 : 0}</span>
        <span>transmitted {phase >= 3 ? 1 : 0}</span>
        <span>done {phase >= 5 ? 1 : 0}</span>
      </div>
    </div>
  );
}

function AdvancedScene({ phase }: { phase: number }) {
  const technologies = ["CollNet", "NVLS", "PAT", "Runtime", "Register", "MNNVL", "RMA / GIN", "Profiler / RAS"];
  return (
    <div className="topic-scene advanced-scene" data-phase={phase}>
      <div className="advanced-rail">
        {technologies.map((technology, index) => (
          <span className={phase === index ? "is-active" : ""} key={technology}>{technology}</span>
        ))}
      </div>
      <div className={`advanced-topology advanced-topology-${phase}`}>
        <div className="advanced-node node-a">GPU A</div>
        <div className="advanced-node node-b">{phase === 0 ? "Head" : phase === 1 ? "Multicast" : phase === 2 ? "Partner" : phase === 5 ? "Fabric" : "Runtime"}</div>
        <div className="advanced-node node-c">GPU B</div>
        <div className="advanced-node node-d">{phase === 7 ? "RAS" : "NIC / Memory"}</div>
        <span className="advanced-link link-a" />
        <span className="advanced-link link-b" />
        <span className="advanced-link link-c" />
        <span className="advanced-token">{technologies[phase]}</span>
      </div>
    </div>
  );
}

function TopicScene({ phase, topicNumber }: { phase: number; topicNumber: number }) {
  switch (topicNumber) {
    case 1:
      return <InitScene phase={phase} />;
    case 2:
      return <TopologyScene phase={phase} />;
    case 3:
      return <TransportScene phase={phase} />;
    case 4:
      return <PlannerScene phase={phase} />;
    case 5:
      return <SelectionScene phase={phase} />;
    case 6:
      return <ChunkScene phase={phase} />;
    case 7:
      return <KernelScene phase={phase} />;
    case 8:
      return <ProxyScene phase={phase} />;
    default:
      return <AdvancedScene phase={phase} />;
  }
}

export function TopicMotionDiagram({ topicNumber }: { topicNumber: number }) {
  const storyboard = topicStoryboards[topicNumber];
  const controller = useStoryboard(storyboard.phases.length);
  const phase = storyboard.phases[controller.phase];

  return (
    <section className={`motion-panel topic-motion-panel topic-motion-${topicNumber}`} id="topic-animation">
      <div className="motion-panel-heading">
        <div>
          <span className="motion-eyebrow">Topic animation</span>
          <h2>{storyboard.title}</h2>
          <p>{storyboard.subtitle}</p>
        </div>
        <StoryControls controller={controller} label={storyboard.title} />
      </div>
      <MotionLegend />
      <TopicScene phase={controller.phase} topicNumber={topicNumber} />
      <StoryReadout index={controller.phase} phase={phase} total={storyboard.phases.length} />
      <StoryPhaseStrip controller={controller} phases={storyboard.phases} />
    </section>
  );
}

export function LessonMotionDiagram({
  lessonId,
  lessonTitle,
  scenario,
  steps,
}: {
  lessonId: string;
  lessonTitle: string;
  scenario: TopicScenario;
  steps: MechanismStep[];
}) {
  const controller = useStoryboard(steps.length);
  const current = steps[controller.phase];
  const previous = steps[controller.phase - 1];
  const next = steps[controller.phase + 1];
  const visualGroup = lessonVisualGroups[lessonId] ?? "execution";
  const phases = useMemo<StoryPhase[]>(
    () =>
      steps.map((step) => ({
        label: step.label,
        detail: step.detail,
        code: step.actor,
        token: step.label,
      })),
    [steps],
  );

  return (
    <div
      className={`lesson-motion lesson-motion-${visualGroup}`}
      id="lesson-motion"
      aria-label={`${lessonTitle} 动态机制图`}
    >
      <div className="lesson-motion-toolbar">
        <div>
          <span>Staged data flow</span>
          <strong>逐阶段观察状态与数据所有权</strong>
        </div>
        <StoryControls controller={controller} label={`${lessonTitle} 动画`} />
      </div>

      <div className="lesson-scenario-brief">
        <span>贯穿案例</span>
        <div>
          <strong>{scenario.title}</strong>
          <p>{scenario.context}</p>
        </div>
      </div>

      <div className="lesson-handoff-map" aria-label={`${lessonTitle} 当前阶段交接图`}>
        <div className="handoff-node handoff-before">
          <span>进入当前阶段前</span>
          <strong>{previous?.label ?? scenario.facts[0]}</strong>
          <p>{previous?.detail ?? "先确认案例前提和输入对象已经成立。"}</p>
        </div>
        <div className="handoff-arrow" aria-hidden="true">
          <i />
          <span>{current.actor}</span>
        </div>
        <div className="handoff-node handoff-current">
          <span>当前动作 · {String(controller.phase + 1).padStart(2, "0")}</span>
          <strong>{current.label}</strong>
          <p>{current.detail}</p>
        </div>
        <div className="handoff-arrow" aria-hidden="true">
          <i />
          <span>handoff</span>
        </div>
        <div className="handoff-node handoff-after">
          <span>完成后交给</span>
          <strong>{next?.label ?? "本讲最终产物"}</strong>
          <p>{next?.detail ?? scenario.goal}</p>
        </div>
      </div>

      <div className="lesson-motion-track">
        {steps.map((step, index) => (
          <div className="lesson-motion-node-wrap" key={`${step.label}-${index}`}>
            <button
              aria-label={`查看阶段 ${index + 1}：${step.label}`}
              aria-pressed={controller.phase === index}
              className={`${index < controller.phase ? "is-complete" : ""} ${index === controller.phase ? "is-active" : ""}`}
              onClick={() => controller.select(index)}
              type="button"
            >
              <span>{step.actor}</span>
              <strong>{step.label}</strong>
              <small>{step.detail}</small>
            </button>
            {index < steps.length - 1 ? (
              <div className={`lesson-motion-edge ${index === controller.phase ? "is-active" : ""}`}>
                <i />
                {index === controller.phase ? <em>{current.label}</em> : null}
              </div>
            ) : null}
          </div>
        ))}
      </div>

      <StoryReadout index={controller.phase} phase={phases[controller.phase]} total={phases.length} />
      <StoryPhaseStrip controller={controller} phases={phases} />
    </div>
  );
}

export function WalkthroughMotionDiagram({
  lessonTitle,
  phases,
  sectionIndex,
  sectionTitle,
  totalSections,
}: {
  lessonTitle: string;
  phases: WalkthroughTracePhase[];
  sectionIndex: number;
  sectionTitle: string;
  totalSections: number;
}) {
  const controller = useStoryboard(phases.length);
  const current = phases[controller.phase];
  const traceStyle = {
    "--trace-position": `${10 + (controller.phase / Math.max(1, phases.length - 1)) * 80}%`,
  } as CSSProperties;

  return (
    <div
      className="walkthrough-motion"
      aria-label={`${lessonTitle} · ${sectionTitle} 源码执行轨迹图`}
      style={traceStyle}
    >
      <div className="walkthrough-motion-toolbar">
        <div>
          <span>Source execution trace</span>
          <strong>精读段 {sectionIndex + 1} / {totalSections} · {sectionTitle}</strong>
        </div>
        <StoryControls controller={controller} label={`${sectionTitle} 源码轨迹`} />
      </div>

      <div className="walkthrough-trace-rail">
        <i className="walkthrough-trace-line" aria-hidden="true" />
        <i className="walkthrough-trace-token" aria-hidden="true" />
        {phases.map((phase, index) => (
          <button
            aria-label={`查看源码阶段 ${index + 1}：${phase.label}`}
            aria-pressed={controller.phase === index}
            className={`${index < controller.phase ? "is-complete" : ""} ${controller.phase === index ? "is-active" : ""}`}
            key={`${phase.label}-${index}`}
            onClick={() => controller.select(index)}
            type="button"
          >
            <span>{String(index + 1).padStart(2, "0")}</span>
            <strong>{phase.label}</strong>
            <code>{phase.code}</code>
          </button>
        ))}
      </div>

      <div className="walkthrough-trace-explanation">
        <span>当前阶段</span>
        <strong>{current.label}</strong>
        <p>{current.detail}</p>
        <code>{current.token}</code>
      </div>

      <StoryPhaseStrip controller={controller} phases={phases} />
    </div>
  );
}

const chunkStepOptions = [1, 2, 4, 8];
const sliceStepOptions = [1, 2, 4];

export function ChunkSliceLab() {
  const [channels, setChannels] = useState(4);
  const [chunkSteps, setChunkSteps] = useState(4);
  const [sliceSteps, setSliceSteps] = useState(2);
  const [logicalStep, setLogicalStep] = useState(0);
  const [playing, setPlaying] = useState(true);

  const stepBytes = 4 * 1024 * 1024 / 8;
  const chunkBytes = stepBytes * chunkSteps;
  const slicesPerChunk = chunkSteps / sliceSteps;
  const sliceBytes = stepBytes * sliceSteps;
  const activeSlot = logicalStep % 8;
  const validSliceSteps = useMemo(
    () =>
      sliceStepOptions.filter(
        (value) => value <= chunkSteps && chunkSteps % value === 0,
      ),
    [chunkSteps],
  );

  useEffect(() => {
    if (!playing || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(
      () => setLogicalStep((current) => current + sliceSteps),
      1500,
    );
    return () => window.clearInterval(timer);
  }, [playing, sliceSteps]);

  const formatBytes = (bytes: number) =>
    bytes >= 1024 * 1024
      ? `${Number((bytes / 1024 / 1024).toFixed(2))} MiB`
      : `${Number((bytes / 1024).toFixed(0))} KiB`;

  const chooseChunkSteps = (value: number) => {
    setChunkSteps(value);
    if (sliceSteps > value || value % sliceSteps !== 0) setSliceSteps(1);
  };

  return (
    <section className="motion-panel chunk-lab" id="chunk-lab">
      <div className="motion-panel-heading">
        <div>
          <span className="motion-eyebrow">Interactive lab</span>
          <h2>一个 Channel 内 Chunk、Slice 与 Step 的关系</h2>
          <p>SIMPLE 通信 Buffer 以默认 4 MiB、NCCL_STEPS=8 为基准；不同算法模板会选择不同的 chunkSteps 与 sliceSteps。</p>
        </div>
        <div className="chunk-lab-playback">
          <button
            aria-label={playing ? "暂停 Step 动画" : "播放 Step 动画"}
            className="story-icon-button story-play-button"
            onClick={() => setPlaying(!playing)}
            type="button"
          >
            {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          </button>
          <button
            aria-label="重置逻辑 Step"
            className="story-icon-button"
            onClick={() => {
              setLogicalStep(0);
              setPlaying(false);
            }}
            type="button"
          >
            <RotateCcw aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="chunk-lab-controls">
        <label>
          <span>活动 Channel 数</span>
          <strong>{channels}</strong>
          <input
            aria-label="活动 Channel 数"
            max="8"
            min="1"
            onChange={(event) => setChannels(Number(event.target.value))}
            type="range"
            value={channels}
          />
        </label>
        <div className="chunk-option-control">
          <span>chunkSteps</span>
          <div>
            {chunkStepOptions.map((value) => (
              <button
                aria-pressed={chunkSteps === value}
                key={value}
                onClick={() => chooseChunkSteps(value)}
                type="button"
              >
                {value}
              </button>
            ))}
          </div>
        </div>
        <div className="chunk-option-control">
          <span>sliceSteps</span>
          <div>
            {validSliceSteps.map((value) => (
              <button
                aria-pressed={sliceSteps === value}
                key={value}
                onClick={() => setSliceSteps(value)}
                type="button"
              >
                {value}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="chunk-lab-canvas">
        <div className="channel-lane-stack" style={{ "--channel-count": channels } as CSSProperties}>
          {Array.from({ length: channels }, (_, channel) => (
            <div className={channel === 0 ? "is-selected" : ""} key={channel}>
              <span>Ch {channel}</span>
              <i />
            </div>
          ))}
        </div>
        <div className="chunk-detail">
          <div className="chunk-bracket">
            <span>一个满 Chunk：{formatBytes(chunkBytes)}</span>
            <div className="slice-segments">
              {Array.from({ length: slicesPerChunk }, (_, slice) => (
                <i
                  className={slice === Math.floor(logicalStep / sliceSteps) % slicesPerChunk ? "is-active" : ""}
                  key={slice}
                >
                  Slice {slice}
                </i>
              ))}
            </div>
          </div>
          <div className="physical-step-ring">
            <span>逻辑 Step {logicalStep}</span>
            <div>
              {Array.from({ length: 8 }, (_, slot) => (
                <i className={slot === activeSlot ? "is-active" : ""} key={slot}>
                  {slot}
                </i>
              ))}
            </div>
          </div>
        </div>
        <span className="chunk-lab-token">Slice 上限 {formatBytes(sliceBytes)} → slot {activeSlot}</span>
      </div>

      <div className="chunk-formulas">
        <code>stepSize = 4 MiB / 8 = 512 KiB</code>
        <code>chunk ceiling = stepSize × chunkSteps = {formatBytes(chunkBytes)}</code>
        <code>SlicePerChunk = chunkSteps / sliceSteps = {slicesPerChunk}</code>
        <code>nominal slice ceiling = stepSize × sliceSteps = {formatBytes(sliceBytes)}</code>
      </div>
      <p className="chunk-lab-note">
        这里画的是满 Chunk 的名义上限。Channel 数只控制并行 Lane 数，单条 Connector 的 4 MiB Buffer 不会随
        Channel 增加而自动相除；尾部 Chunk 和短消息的实际 Slice 还会在 genericOp 中按 nelem 自适应缩小，实际
        Channel count 也受算法 offset 与 countLo/Mid/Hi 影响。
      </p>
    </section>
  );
}
