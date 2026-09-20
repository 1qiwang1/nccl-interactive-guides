"use client";

import {
  ArrowLeft,
  ArrowRight,
  Binary,
  Blocks,
  BookOpen,
  Braces,
  Cable,
  Check,
  ChevronRight,
  CircleDot,
  Copy,
  Cpu,
  Database,
  FileCode2,
  GitBranch,
  Home,
  Layers3,
  ListTree,
  Moon,
  Network,
  Route,
  Search,
  ShieldCheck,
  Sun,
  Workflow,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  globalPipeline,
  layerMatrix,
  totalLessons,
  topics,
  type DiagramNode,
  type Lesson,
  type Topic,
} from "./content";
import { deepContent, type DeepActor, type LessonDeepDive } from "./deepContent";
import {
  ChunkSliceLab,
  LessonMotionDiagram,
  ScaleHierarchyAnimation,
  TopicMotionDiagram,
  WalkthroughMotionDiagram,
} from "./MotionDiagrams";
import { sourceFacts } from "./sourceFacts";
import {
  buildLessonGuide,
  buildWalkthroughGuide,
  type LessonGuide,
} from "./teachingContent";

type SearchResult = {
  topic: Topic;
  lesson?: Lesson;
  label: string;
  detail: string;
};

const topicIcons = [Home, Cpu, Network, Cable, Workflow, Binary, Braces, Blocks, Layers3, GitBranch];

const toneIcons = {
  control: Workflow,
  topology: Route,
  transport: Cable,
  gpu: Cpu,
  network: Network,
  advanced: Blocks,
};

const actorLabels: Record<DeepActor, string> = {
  api: "API",
  host: "Host",
  control: "Control",
  topology: "Topology",
  transport: "Transport",
  gpu: "GPU",
  network: "Network",
  memory: "Memory",
};

function FlowMap({
  title,
  nodes,
  compact = false,
}: {
  title: string;
  nodes: DiagramNode[];
  compact?: boolean;
}) {
  return (
    <section className={`flow-map ${compact ? "flow-map-compact" : ""}`} aria-label={title}>
      <div className="section-heading flow-heading">
        <div>
          <span className="eyebrow">Architecture map</span>
          <h2>{title}</h2>
        </div>
        <span className="flow-legend">控制 → 拓扑 → 连接 → 执行</span>
      </div>
      <div className="flow-track">
        {nodes.map((node, index) => {
          const Icon = toneIcons[node.tone];
          return (
            <div className="flow-item-wrap" key={`${node.label}-${index}`}>
              <div className={`flow-item tone-${node.tone}`}>
                <span className="flow-index">{String(index + 1).padStart(2, "0")}</span>
                <Icon aria-hidden="true" />
                <strong>{node.label}</strong>
                <small>{node.detail}</small>
              </div>
              {index < nodes.length - 1 ? <ArrowRight className="flow-arrow" aria-hidden="true" /> : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function SearchBox({
  onNavigate,
}: {
  onNavigate: (topic: Topic, lesson?: Lesson) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  const results = useMemo<SearchResult[]>(() => {
    const value = query.trim().toLocaleLowerCase();
    if (!value) return [];

    const matches: SearchResult[] = [];
    for (const topic of topics) {
      const topicHaystack = `${topic.title} ${topic.english} ${topic.summary} ${topic.question}`.toLocaleLowerCase();
      if (topicHaystack.includes(value)) {
        matches.push({
          topic,
          label: `专题 ${topic.number} · ${topic.title}`,
          detail: topic.summary,
        });
      }
      for (const lesson of topic.lessons) {
        const deep = deepContent[lesson.id];
        const guide = deep
          ? buildLessonGuide(topic, lesson, topic.lessons.indexOf(lesson), deep)
          : null;
        const facts = sourceFacts[lesson.id];
        const lessonHaystack = [
          lesson.title,
          lesson.lead,
          ...lesson.flow,
          ...lesson.takeaways,
          ...lesson.sources.flatMap((source) => [source.file, source.symbol, source.note]),
          ...(deep?.framing ?? []),
          ...(deep?.mechanism.flatMap((step) => [step.label, step.detail]) ?? []),
          ...(deep?.walkthrough.flatMap((section) => [
            section.title,
            ...section.paragraphs,
            ...(section.facts ?? []),
          ]) ?? []),
          ...(facts?.flat() ?? []),
          ...(deep?.stateRows.flatMap((row) => [
            row.phase,
            row.reads,
            row.action,
            row.writes,
          ]) ?? []),
          ...(deep?.invariants ?? []),
          ...(guide?.glossary.flatMap((entry) => [entry.term, entry.definition]) ?? []),
          ...(guide ? [guide.scenario.title, guide.scenario.context, ...guide.scenario.facts] : []),
        ]
          .join(" ")
          .toLocaleLowerCase();
        if (lessonHaystack.includes(value)) {
          matches.push({
            topic,
            lesson,
            label: `${topic.number}.${topic.lessons.indexOf(lesson) + 1} ${lesson.title}`,
            detail: lesson.lead,
          });
        }
      }
    }
    return matches.slice(0, 8);
  }, [query]);

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const choose = (result: SearchResult) => {
    onNavigate(result.topic, result.lesson);
    setQuery("");
    setOpen(false);
  };

  return (
    <div className="search-wrap" ref={wrapperRef}>
      <Search aria-hidden="true" />
      <input
        aria-label="搜索专题、课程、函数或源码文件"
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        placeholder="搜索函数、结构体、源码文件…"
        value={query}
      />
      {query ? (
        <button
          aria-label="清空搜索"
          className="icon-button search-clear"
          onClick={() => setQuery("")}
          type="button"
        >
          <X aria-hidden="true" />
        </button>
      ) : (
        <kbd>⌘ K</kbd>
      )}
      {open && query ? (
        <div className="search-results">
          {results.length ? (
            results.map((result, index) => (
              <button
                className="search-result"
                key={`${result.topic.id}-${result.lesson?.id ?? "topic"}-${index}`}
                onClick={() => choose(result)}
                type="button"
              >
                <span>
                  <strong>{result.label}</strong>
                  <small>{result.detail}</small>
                </span>
                <ChevronRight aria-hidden="true" />
              </button>
            ))
          ) : (
            <div className="search-empty">
              <Search aria-hidden="true" />
              <span>没有匹配内容，试试函数名或文件名。</span>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function Sidebar({
  activeTopic,
  onOverview,
  onTopic,
}: {
  activeTopic: Topic | null;
  onOverview: () => void;
  onTopic: (topic: Topic) => void;
}) {
  return (
    <aside className="sidebar glass-surface">
      <div className="brand">
        <div className="brand-mark" aria-hidden="true">
          <Network />
        </div>
        <div>
          <strong>NCCL Source Atlas</strong>
          <span>v2.30.7-1 · 源码精读</span>
        </div>
      </div>

      <nav aria-label="NCCL 源码专题">
        <span className="nav-label">学习地图</span>
        <button
          className={`nav-item nav-overview ${activeTopic === null ? "is-active" : ""}`}
          onClick={onOverview}
          type="button"
        >
          <Home aria-hidden="true" />
          <span>
            <strong>全局框架</strong>
            <small>端到端执行路径</small>
          </span>
          <ChevronRight aria-hidden="true" />
        </button>

        <div className="topic-nav-list">
          {topics.map((topic) => {
            const Icon = topicIcons[topic.number];
            return (
              <button
                className={`nav-item topic-nav topic-accent-${topic.accent} ${
                  activeTopic?.id === topic.id ? "is-active" : ""
                }`}
                key={topic.id}
                onClick={() => onTopic(topic)}
                type="button"
              >
                <span className="topic-number">{String(topic.number).padStart(2, "0")}</span>
                <Icon aria-hidden="true" />
                <span>
                  <strong>{topic.title}</strong>
                  <small>{topic.lessons.length} 讲</small>
                </span>
                <ChevronRight aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </nav>

      <div className="sidebar-footer">
        <div className="version-line">
          <CircleDot aria-hidden="true" />
          <span>源码基线</span>
          <strong>2.30.7-1</strong>
        </div>
        <p>内容按当前工作区源码组织，函数与文件路径可直接用于检索。</p>
      </div>
    </aside>
  );
}

function Overview({
  onTopic,
}: {
  onTopic: (topic: Topic) => void;
}) {
  return (
    <>
      <header className="page-intro overview-intro">
        <div>
          <span className="eyebrow">NCCL 2.30.7-1 Source Guide</span>
          <h1>从通信域到 GPU 数据通路</h1>
          <p>
            这不是按目录逐文件翻译，而是沿 NCCL 的真实执行链拆成 9 个专题、{totalLessons} 讲。
            先建立控制面、拓扑面、连接面、执行面与进度面的整体关系，再进入每个函数和结构体。
          </p>
        </div>
        <div className="overview-metrics" aria-label="内容规模">
          <div>
            <strong>9</strong>
            <span>专题</span>
          </div>
          <div>
            <strong>{totalLessons}</strong>
            <span>课程</span>
          </div>
          <div>
            <strong>5</strong>
            <span>核心层</span>
          </div>
        </div>
      </header>

      <ScaleHierarchyAnimation />

      <FlowMap nodes={globalPipeline} title="一次集合通信的端到端路径" />

      <section className="overview-section" id="topics">
        <div className="section-heading">
          <div>
            <span className="eyebrow">Curriculum</span>
            <h2>九个源码专题</h2>
          </div>
          <p>每个专题先讲边界和产物，再进入关键数据结构、调用链与源码证据。</p>
        </div>
        <div className="topic-grid">
          {topics.map((topic) => {
            const Icon = topicIcons[topic.number];
            return (
              <button
                className={`topic-card topic-accent-${topic.accent}`}
                key={topic.id}
                onClick={() => onTopic(topic)}
                type="button"
              >
                <div className="topic-card-top">
                  <span className="topic-card-number">{String(topic.number).padStart(2, "0")}</span>
                  <Icon aria-hidden="true" />
                  <span className="lesson-count">{topic.lessons.length} 讲</span>
                </div>
                <strong>{topic.title}</strong>
                <small>{topic.english}</small>
                <p>{topic.summary}</p>
                <span className="card-link">
                  进入专题
                  <ArrowRight aria-hidden="true" />
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="overview-section" id="layers">
        <div className="section-heading">
          <div>
            <span className="eyebrow">Layer model</span>
            <h2>五层源码框架</h2>
          </div>
          <p>看到一个函数时，先判断它属于哪一层，再判断它消费什么、产出什么。</p>
        </div>
        <div className="matrix-table-wrap">
          <table className="matrix-table">
            <thead>
              <tr>
                <th>层次</th>
                <th>主要职责</th>
                <th>核心结构</th>
                <th>源码入口</th>
              </tr>
            </thead>
            <tbody>
              {layerMatrix.map((row, index) => (
                <tr key={row.layer}>
                  <td>
                    <span className="matrix-index">{String(index + 1).padStart(2, "0")}</span>
                    <strong>{row.layer}</strong>
                  </td>
                  <td>{row.owns}</td>
                  <td>
                    <code>{row.structures}</code>
                  </td>
                  <td>
                    <code>{row.files}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function LessonOrientation({
  guide,
  lesson,
}: {
  guide: LessonGuide;
  lesson: Lesson;
}) {
  return (
    <section className="lesson-section lesson-orientation" id="lesson-guide">
      <div className="section-title">
        <Route aria-hidden="true" />
        <div>
          <span>Learning bridge</span>
          <h3>先把本讲放回完整主线</h3>
        </div>
      </div>

      <div className="lesson-position-map" aria-label={`${lesson.title} 在专题中的位置`}>
        <div className="position-node">
          <span>上一段</span>
          <strong>{guide.previous?.title ?? "专题入口"}</strong>
          <p>{guide.previous ? "这里已经建立本讲需要的前提。" : "先认识本专题的输入、边界和目标。"}</p>
        </div>
        <ChevronRight aria-hidden="true" />
        <div className="position-node is-current">
          <span>正在学习</span>
          <strong>{lesson.title}</strong>
          <p>{lesson.lead}</p>
        </div>
        <ChevronRight aria-hidden="true" />
        <div className="position-node">
          <span>下一段</span>
          <strong>{guide.next?.title ?? "专题结果"}</strong>
          <p>{guide.next ? "下一讲会继续消费本讲产物。" : "把本讲结果并入专题整体结论。"}</p>
        </div>
      </div>

      <div className="lesson-contract" aria-label={`${lesson.title} 输入输出契约`}>
        {guide.contract.map((item, index) => (
          <div className="contract-row" key={item.label}>
            <code>{String(index + 1).padStart(2, "0")}</code>
            <span>{item.label}</span>
            <strong>{item.value}</strong>
            <p>{item.note}</p>
          </div>
        ))}
      </div>

      <div className="scenario-primer">
        <div className="scenario-heading">
          <span>贯穿案例</span>
          <strong>{guide.scenario.title}</strong>
          <p>{guide.scenario.context}</p>
        </div>
        <ol>
          {guide.scenario.facts.map((fact, index) => (
            <li key={fact}>
              <span>{index + 1}</span>
              <p>{fact}</p>
            </li>
          ))}
        </ol>
        <div className="scenario-result">
          <span>观察目标</span>
          <p>{guide.scenario.goal}</p>
        </div>
      </div>

      <div className="glossary-section">
        <div className="subsection-heading">
          <span>术语预热</span>
          <strong>先认识本讲会反复出现的对象</strong>
        </div>
        <dl className="glossary-grid">
          {guide.glossary.map((entry) => (
            <div key={entry.term}>
              <dt>{entry.term}</dt>
              <dd>{entry.definition}</dd>
            </div>
          ))}
        </dl>
      </div>

      <aside className="scope-boundary">
        <Binary aria-hidden="true" />
        <div>
          <strong>本讲边界</strong>
          <p>{guide.scopeBoundary}</p>
          <small>{guide.scenario.boundary}</small>
        </div>
      </aside>
    </section>
  );
}

function StateFlowDiagram({ deep, lesson }: { deep: LessonDeepDive; lesson: Lesson }) {
  return (
    <div className="state-flow-diagram" aria-label={`${lesson.title} 状态流图`}>
      {deep.stateRows.map((row, index) => (
        <div className="state-flow-row" key={`${row.phase}-${row.action}`}>
          <div className="state-phase">
            <code>{String(index + 1).padStart(2, "0")}</code>
            <strong>{row.phase}</strong>
          </div>
          <div className="state-node state-read">
            <span>读取</span>
            <p>{row.reads}</p>
          </div>
          <ChevronRight aria-hidden="true" />
          <div className="state-node state-action">
            <span>动作</span>
            <p>{row.action}</p>
          </div>
          <ChevronRight aria-hidden="true" />
          <div className="state-node state-write">
            <span>写入 / 产出</span>
            <p>{row.writes}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

function SourceEvidenceMap({ lesson }: { lesson: Lesson }) {
  return (
    <div className="source-evidence-map" aria-label={`${lesson.title} 源码证据路径`}>
      {lesson.sources.map((source, index) => (
        <div className="source-evidence-wrap" key={`${source.file}-${source.symbol}`}>
          <div className="source-evidence-node">
            <span>{String(index + 1).padStart(2, "0")}</span>
            <code>{source.file}</code>
            <strong>{source.symbol}</strong>
            <p>{source.note}</p>
          </div>
          {index < lesson.sources.length - 1 ? <ChevronRight aria-hidden="true" /> : null}
        </div>
      ))}
    </div>
  );
}

function LessonChecks({ guide, lesson }: { guide: LessonGuide; lesson: Lesson }) {
  return (
    <section className="lesson-section lesson-checks" id="lesson-check">
      <div className="section-title">
        <CircleDot aria-hidden="true" />
        <div>
          <span>Understanding check</span>
          <h3>先自己回答，再展开答案</h3>
        </div>
      </div>
      <div className="check-list">
        {guide.checks.map((check, index) => (
          <details key={check.question}>
            <summary>
              <span>{String(index + 1).padStart(2, "0")}</span>
              <strong>{check.question}</strong>
            </summary>
            <p>{check.answer}</p>
          </details>
        ))}
      </div>
      <p className="check-hint">能够不看答案说清这三件事，再继续阅读「{lesson.title}」的源码分支。</p>
    </section>
  );
}

function TopicKnowledgeMap({ topic, activeLesson }: { topic: Topic; activeLesson: Lesson }) {
  return (
    <section className="topic-knowledge-map" aria-labelledby="topic-knowledge-title">
      <div className="section-heading">
        <div>
          <span className="eyebrow">Complete learning map</span>
          <h2 id="topic-knowledge-title">专题完整知识地图</h2>
        </div>
        <p>先看每讲接收什么、产出什么，再进入单个函数。</p>
      </div>
      <div className="knowledge-map-list">
        {topic.lessons.map((lesson, index) => {
          const deep = deepContent[lesson.id];
          const first = deep.stateRows[0];
          const last = deep.stateRows[deep.stateRows.length - 1];
          return (
            <div className={`knowledge-map-row ${lesson.id === activeLesson.id ? "is-active" : ""}`} key={lesson.id}>
              <code>{String(index + 1).padStart(2, "0")}</code>
              <strong>{lesson.title}</strong>
              <div>
                <span>输入</span>
                <p>{first.reads}</p>
              </div>
              <ChevronRight aria-hidden="true" />
              <div>
                <span>产物</span>
                <p>{last.writes}</p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function LessonContent({
  lesson,
  lessonIndex,
  topic,
  onLesson,
}: {
  lesson: Lesson;
  lessonIndex: number;
  topic: Topic;
  onLesson: (lesson: Lesson) => void;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const previous = topic.lessons[lessonIndex - 1];
  const next = topic.lessons[lessonIndex + 1];
  const deep = deepContent[lesson.id];
  const guide = deep ? buildLessonGuide(topic, lesson, lessonIndex, deep) : null;

  const copyPath = async (path: string) => {
    await navigator.clipboard.writeText(path);
    setCopied(path);
    window.setTimeout(() => setCopied(null), 1400);
  };

  return (
    <article className="lesson-article">
      <header className="lesson-header" id="lesson-overview">
        <span className="lesson-kicker">
          第 {lessonIndex + 1} 讲 · {topic.title}
        </span>
        <h2>{lesson.title}</h2>
        <p>{lesson.lead}</p>
      </header>

      {deep && guide ? <LessonOrientation guide={guide} lesson={lesson} /> : null}

      {deep && guide ? (
        <>
          <section className="lesson-section framing-section" id="lesson-model">
            <div className="section-title">
              <BookOpen aria-hidden="true" />
              <div>
                <span>Mental model</span>
                <h3>先建立正确的心智模型</h3>
              </div>
            </div>
            <div className="framing-copy">
              {deep.framing.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </div>
          </section>

          <section className="lesson-section mechanism-section" id="lesson-diagram">
            <div className="section-title">
              <Workflow aria-hidden="true" />
              <div>
                <span>Mechanism diagram</span>
                <h3>本讲动态机制与全阶段结构</h3>
              </div>
            </div>
            <LessonMotionDiagram
              key={lesson.id}
              lessonId={lesson.id}
              lessonTitle={lesson.title}
              scenario={guide.scenario}
              steps={deep.mechanism}
            />
            <div className="mechanism-canvas" aria-label={`${lesson.title} 机制图`}>
              <div className="mechanism-track">
                {deep.mechanism.map((step, index) => (
                  <div className="mechanism-step-wrap" key={`${step.label}-${index}`}>
                    <div className={`mechanism-step actor-${step.actor}`}>
                      <div className="mechanism-meta">
                        <span>{actorLabels[step.actor]}</span>
                        <code>{String(index + 1).padStart(2, "0")}</code>
                      </div>
                      <strong>{step.label}</strong>
                      <p>{step.detail}</p>
                    </div>
                    {index < deep.mechanism.length - 1 ? (
                      <ArrowRight className="mechanism-arrow" aria-hidden="true" />
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          </section>
        </>
      ) : null}

      <section className="call-path" id="lesson-flow" aria-label={`${lesson.title} 调用链`}>
        <div className="call-path-label">
          <Route aria-hidden="true" />
          <span>调用链 / 数据流</span>
        </div>
        <div className="call-path-track">
          {lesson.flow.map((step, index) => (
            <div className="call-step-wrap" key={`${step}-${index}`}>
              <code>{step}</code>
              {index < lesson.flow.length - 1 ? <ChevronRight aria-hidden="true" /> : null}
            </div>
          ))}
        </div>
      </section>

      {deep ? (
        <section className="lesson-section walkthrough-section" id="lesson-analysis">
          <div className="section-title">
            <ListTree aria-hidden="true" />
            <div>
              <span>Source walkthrough</span>
              <h3>逐层精读与源码解析</h3>
            </div>
          </div>
          <div className="walkthrough-list">
            {deep.walkthrough.map((section, index) => {
              const facts = sourceFacts[lesson.id]?.[index] ?? section.facts ?? [];
              const sectionGuide = buildWalkthroughGuide(
                topic,
                lesson,
                lessonIndex,
                deep,
                index,
                facts,
              );
              return (
                <section className="walkthrough-block" key={`${section.title}-${index}`}>
                  <div className="walkthrough-index">
                    <span>{section.eyebrow}</span>
                    <code>{String(index + 1).padStart(2, "0")}</code>
                  </div>
                  <div className="walkthrough-content">
                    <div className="walkthrough-continuity" aria-label={`${section.title} 上下文承接`}>
                      <div>
                        <span>承接上一段</span>
                        <strong>{sectionGuide.previousLabel}</strong>
                      </div>
                      <ChevronRight aria-hidden="true" />
                      <div className="is-current">
                        <span>当前精读段</span>
                        <strong>{section.title}</strong>
                      </div>
                      <ChevronRight aria-hidden="true" />
                      <div>
                        <span>完成后交给</span>
                        <strong>{sectionGuide.nextLabel}</strong>
                      </div>
                    </div>

                    <h4>{section.title}</h4>
                    <div className="walkthrough-source-entry">
                      <span>源码入口</span>
                      <code>{sectionGuide.source.file}</code>
                      <strong>{sectionGuide.source.symbol}</strong>
                      <p>{sectionGuide.source.note}</p>
                    </div>

                    <WalkthroughMotionDiagram
                      lessonTitle={lesson.title}
                      phases={sectionGuide.trace}
                      sectionIndex={index}
                      sectionTitle={section.title}
                      totalSections={deep.walkthrough.length}
                    />

                    <div className="walkthrough-contract-grid">
                      {sectionGuide.contract.map((item, contractIndex) => (
                        <div key={item.label}>
                          <code>{String(contractIndex + 1).padStart(2, "0")}</code>
                          <span>{item.label}</span>
                          <p>{item.value}</p>
                        </div>
                      ))}
                    </div>

                    <div className="walkthrough-prose">
                      <div className="subsection-heading">
                        <span>机制解释</span>
                        <strong>把源码动作拆成因果关系</strong>
                      </div>
                      {section.paragraphs.map((paragraph) => (
                        <p key={paragraph}>{paragraph}</p>
                      ))}
                    </div>

                    <div className="walkthrough-reading-path">
                      <div className="subsection-heading">
                        <span>源码阅读顺序</span>
                        <strong>沿入口、分支、状态与交接逐层核对</strong>
                      </div>
                      {sectionGuide.readingPath.map((step, readingIndex) => (
                        <div key={step.label}>
                          <code>{String(readingIndex + 1).padStart(2, "0")}</code>
                          <span>{step.label}</span>
                          <div>
                            <strong>{step.title}</strong>
                            <p>{step.explanation}</p>
                            <code>{step.evidence}</code>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="source-fact-list">
                      <div className="subsection-heading">
                        <span>源码事实</span>
                        <strong>可以回到实现中逐条验证</strong>
                      </div>
                      {facts.map((fact, factIndex) => (
                        <div key={fact}>
                          <span>{String(factIndex + 1).padStart(2, "0")}</span>
                          <p>{fact}</p>
                        </div>
                      ))}
                    </div>

                    <div className="walkthrough-local-glossary">
                      <div className="subsection-heading">
                        <span>本段术语</span>
                        <strong>只解释这一段真正会用到的名词</strong>
                      </div>
                      <dl>
                        {sectionGuide.terms.map((term) => (
                          <div key={term.term}>
                            <dt>{term.term}</dt>
                            <dd>{term.definition}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>

                    <aside className="walkthrough-boundary">
                      <span>这一段不能越过的边界</span>
                      <p>{sectionGuide.boundary}</p>
                    </aside>

                    <p className="walkthrough-conclusion">{sectionGuide.conclusion}</p>
                  </div>
                </section>
              );
            })}
          </div>
        </section>
      ) : null}

      {deep ? (
        <section className="lesson-section state-section" id="lesson-state">
          <div className="section-title">
            <Database aria-hidden="true" />
            <div>
              <span>State transition</span>
              <h3>每个阶段读什么、做什么、写什么</h3>
            </div>
          </div>
          <StateFlowDiagram deep={deep} lesson={lesson} />
          <div className="state-table-wrap">
            <table className="state-table">
              <thead>
                <tr>
                  <th>阶段</th>
                  <th>读取</th>
                  <th>核心动作</th>
                  <th>产出 / 写入</th>
                </tr>
              </thead>
              <tbody>
                {deep.stateRows.map((row) => (
                  <tr key={`${row.phase}-${row.action}`}>
                    <td>{row.phase}</td>
                    <td>{row.reads}</td>
                    <td>{row.action}</td>
                    <td>{row.writes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="lesson-section" id="lesson-points">
        <div className="section-title">
          <ListTree aria-hidden="true" />
          <div>
            <span>Key reasoning</span>
            <h3>这一讲要建立的判断</h3>
          </div>
        </div>
        <div className="takeaway-list">
          {lesson.takeaways.map((takeaway, index) => (
            <div className="takeaway" key={takeaway}>
              <span>{String(index + 1).padStart(2, "0")}</span>
              <p>{takeaway}</p>
            </div>
          ))}
        </div>
      </section>

      {lesson.caution ? (
        <aside className="caution-note">
          <Binary aria-hidden="true" />
          <div>
            <strong>易混点</strong>
            <p>{lesson.caution}</p>
          </div>
        </aside>
      ) : null}

      {deep ? (
        <aside className="invariant-panel">
          <div className="invariant-title">
            <ShieldCheck aria-hidden="true" />
            <div>
              <span>Invariants</span>
              <strong>读完源码后应能守住的不变量</strong>
            </div>
          </div>
          <ol>
            {deep.invariants.map((invariant, index) => (
              <li key={invariant}>
                <span>{index + 1}</span>
                <p>{invariant}</p>
              </li>
            ))}
          </ol>
        </aside>
      ) : null}

      {guide ? <LessonChecks guide={guide} lesson={lesson} /> : null}

      <section className="lesson-section" id="lesson-source">
        <div className="section-title">
          <FileCode2 aria-hidden="true" />
          <div>
            <span>Source evidence</span>
            <h3>源码定位</h3>
          </div>
        </div>
        <SourceEvidenceMap lesson={lesson} />
        <div className="source-list">
          {lesson.sources.map((source) => (
            <div className="source-row" key={`${source.file}-${source.symbol}`}>
              <div className="source-file">
                <code>{source.file}</code>
                <button
                  aria-label={`复制路径 ${source.file}`}
                  className="icon-button copy-button"
                  onClick={() => copyPath(source.file)}
                  type="button"
                >
                  {copied === source.file ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                </button>
              </div>
              <strong>{source.symbol}</strong>
              <p>{source.note}</p>
            </div>
          ))}
        </div>
      </section>

      <nav className="lesson-pager" aria-label="课程翻页">
        {previous ? (
          <button onClick={() => onLesson(previous)} type="button">
            <ArrowLeft aria-hidden="true" />
            <span>
              <small>上一讲</small>
              <strong>{previous.title}</strong>
            </span>
          </button>
        ) : (
          <span />
        )}
        {next ? (
          <button className="pager-next" onClick={() => onLesson(next)} type="button">
            <span>
              <small>下一讲</small>
              <strong>{next.title}</strong>
            </span>
            <ArrowRight aria-hidden="true" />
          </button>
        ) : null}
      </nav>
    </article>
  );
}

function TopicDetail({
  topic,
  lesson,
  onLesson,
}: {
  topic: Topic;
  lesson: Lesson;
  onLesson: (lesson: Lesson) => void;
}) {
  const lessonIndex = topic.lessons.findIndex((item) => item.id === lesson.id);

  return (
    <>
      <header className={`page-intro topic-intro topic-accent-${topic.accent}`}>
        <div className="topic-title-line">
          <span className="hero-topic-number">{String(topic.number).padStart(2, "0")}</span>
          <div>
            <span className="eyebrow">{topic.english}</span>
            <h1>{topic.title}</h1>
          </div>
        </div>
        <p>{topic.summary}</p>
        <div className="topic-question">
          <span>核心问题</span>
          <strong>{topic.question}</strong>
        </div>
        <div className="topic-outcome">
          <span>学完能够</span>
          <p>{topic.outcome}</p>
        </div>
      </header>

      <FlowMap nodes={topic.diagram} title={topic.diagramTitle} />

      <TopicKnowledgeMap activeLesson={lesson} topic={topic} />

      <TopicMotionDiagram key={topic.id} topicNumber={topic.number} />

      {topic.number === 6 ? <ChunkSliceLab /> : null}

      <section className="lesson-index" aria-labelledby="lesson-index-title">
        <div className="section-heading">
          <div>
            <span className="eyebrow">Lessons</span>
            <h2 id="lesson-index-title">专题课程</h2>
          </div>
          <p>{topic.lessons.length} 讲按整体框架、核心机制、具体实现和阅读路线展开。</p>
        </div>
        <div className="lesson-tabs">
          {topic.lessons.map((item, index) => (
            <button
              className={item.id === lesson.id ? "is-active" : ""}
              key={item.id}
              onClick={() => onLesson(item)}
              type="button"
            >
              <span>{String(index + 1).padStart(2, "0")}</span>
              <strong>{item.title}</strong>
              <ChevronRight aria-hidden="true" />
            </button>
          ))}
        </div>
      </section>

      <LessonContent lesson={lesson} lessonIndex={lessonIndex} onLesson={onLesson} topic={topic} />
    </>
  );
}

function ContextRail({
  activeTopic,
  activeLesson,
  onLesson,
  onTopic,
}: {
  activeTopic: Topic | null;
  activeLesson: Lesson | null;
  onLesson: (lesson: Lesson) => void;
  onTopic: (topic: Topic) => void;
}) {
  const jumpTo = (selector: string) => {
    document.querySelector(selector)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  if (!activeTopic || !activeLesson) {
    return (
      <aside className="context-rail">
        <div className="rail-section">
          <span className="nav-label">推荐顺序</span>
          <ol className="reading-order">
            <li>
              <span>01</span>
              <div>
                <strong>先看全局路径</strong>
                <small>知道 API、Graph、Transport、Kernel 的边界</small>
              </div>
            </li>
            <li>
              <span>02</span>
              <div>
                <strong>完成专题 1–3</strong>
                <small>建立通信域、拓扑和连接三层基础</small>
              </div>
            </li>
            <li>
              <span>03</span>
              <div>
                <strong>进入执行主线</strong>
                <small>Planner、算法、Step 与 Primitive</small>
              </div>
            </li>
            <li>
              <span>04</span>
              <div>
                <strong>最后看高级能力</strong>
                <small>将新机制放回五层框架定位</small>
              </div>
            </li>
          </ol>
        </div>
        <div className="rail-section rail-callout">
          <BookOpen aria-hidden="true" />
          <strong>阅读方法</strong>
          <p>每次只追一条 Rank-to-Rank 边或一个 Channel，记录输入结构、输出结构和资源所有者。</p>
        </div>
      </aside>
    );
  }

  return (
    <aside className="context-rail">
      <div className="rail-section">
        <span className="nav-label">本讲目录</span>
        <div className="anchor-list">
          <button onClick={() => jumpTo("#lesson-overview")} type="button">核心概念</button>
          <button onClick={() => jumpTo("#lesson-guide")} type="button">本讲位置与术语</button>
          <button onClick={() => jumpTo("#lesson-model")} type="button">心智模型</button>
          <button onClick={() => jumpTo("#topic-animation")} type="button">专题动画</button>
          <button onClick={() => jumpTo("#lesson-motion")} type="button">本讲动画</button>
          <button onClick={() => jumpTo("#lesson-diagram")} type="button">全阶段机制图</button>
          <button onClick={() => jumpTo("#lesson-flow")} type="button">调用链 / 数据流</button>
          <button onClick={() => jumpTo("#lesson-analysis")} type="button">逐层源码解析</button>
          <button onClick={() => jumpTo("#lesson-state")} type="button">状态变化</button>
          <button onClick={() => jumpTo("#lesson-points")} type="button">关键判断</button>
          <button onClick={() => jumpTo("#lesson-check")} type="button">理解检查</button>
          <button onClick={() => jumpTo("#lesson-source")} type="button">源码定位</button>
        </div>
      </div>

      <div className="rail-section">
        <span className="nav-label">专题进度</span>
        <div className="rail-lessons">
          {activeTopic.lessons.map((lesson, index) => (
            <button
              className={lesson.id === activeLesson.id ? "is-active" : ""}
              key={lesson.id}
              onClick={() => onLesson(lesson)}
              type="button"
            >
              <span>{String(index + 1).padStart(2, "0")}</span>
              <strong>{lesson.title}</strong>
            </button>
          ))}
        </div>
      </div>

      <div className="rail-section next-topic">
        <span className="nav-label">下一专题</span>
        {topics[activeTopic.number] ? (
          <button onClick={() => onTopic(topics[activeTopic.number])} type="button">
            <span>{String(activeTopic.number + 1).padStart(2, "0")}</span>
            <strong>{topics[activeTopic.number].title}</strong>
            <ArrowRight aria-hidden="true" />
          </button>
        ) : (
          <p>已到达完整学习路径的最后一个专题。</p>
        )}
      </div>
    </aside>
  );
}

export default function Atlas() {
  const [activeTopic, setActiveTopic] = useState<Topic | null>(null);
  const [activeLesson, setActiveLesson] = useState<Lesson | null>(null);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const [topicId, lessonId] = window.location.hash.replace(/^#\/?/, "").split("/");
      const topic = topics.find((item) => item.id === topicId);
      if (topic) {
        setActiveTopic(topic);
        setActiveLesson(topic.lessons.find((item) => item.id === lessonId) ?? topic.lessons[0]);
      }
      setDark(window.localStorage.getItem("nccl-atlas-theme") === "dark");
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLocaleLowerCase() === "k") {
        event.preventDefault();
        document.querySelector<HTMLInputElement>(".search-wrap input")?.focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const navigate = (topic: Topic, lesson = topic.lessons[0], scrollToLesson = false) => {
    setActiveTopic(topic);
    setActiveLesson(lesson);
    window.history.replaceState(null, "", `#/${topic.id}/${lesson.id}`);
    window.requestAnimationFrame(() => {
      if (scrollToLesson) {
        document.querySelector("#lesson-overview")?.scrollIntoView({ behavior: "smooth", block: "start" });
      } else {
        document.querySelector(".main-scroll")?.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
  };

  const overview = () => {
    setActiveTopic(null);
    setActiveLesson(null);
    window.history.replaceState(null, "", window.location.pathname);
    document.querySelector(".main-scroll")?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    window.localStorage.setItem("nccl-atlas-theme", next ? "dark" : "light");
  };

  return (
    <div className={`atlas-app ${dark ? "theme-dark" : "theme-light"}`}>
      <a className="skip-link" href="#main-content">
        跳到主要内容
      </a>
      <Sidebar activeTopic={activeTopic} onOverview={overview} onTopic={(topic) => navigate(topic)} />

      <div className="workspace">
        <header className="topbar glass-surface">
          <div className="breadcrumbs">
            <button onClick={overview} type="button">
              源码总览
            </button>
            {activeTopic ? (
              <>
                <ChevronRight aria-hidden="true" />
                <span>专题 {activeTopic.number}</span>
                <ChevronRight aria-hidden="true" />
                <strong>{activeLesson?.title}</strong>
              </>
            ) : (
              <>
                <ChevronRight aria-hidden="true" />
                <strong>全局框架</strong>
              </>
            )}
          </div>
          <div className="topbar-actions">
            <SearchBox onNavigate={(topic, lesson) => navigate(topic, lesson, Boolean(lesson))} />
            <button
              aria-label={dark ? "切换到浅色模式" : "切换到深色模式"}
              className="icon-button theme-toggle"
              onClick={toggleTheme}
              type="button"
            >
              {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
            </button>
          </div>
        </header>

        <div className="main-scroll">
          <main id="main-content">
            {activeTopic && activeLesson ? (
              <TopicDetail
                lesson={activeLesson}
                onLesson={(lesson) => navigate(activeTopic, lesson, true)}
                topic={activeTopic}
              />
            ) : (
              <Overview onTopic={(topic) => navigate(topic)} />
            )}
          </main>
          <ContextRail
            activeLesson={activeLesson}
            activeTopic={activeTopic}
            onLesson={(lesson) => activeTopic && navigate(activeTopic, lesson, true)}
            onTopic={(topic) => navigate(topic)}
          />
        </div>
      </div>
    </div>
  );
}
