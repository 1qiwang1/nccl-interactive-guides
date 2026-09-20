import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

async function loadTsModule(relativePath) {
  const source = await readFile(new URL(relativePath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const compiledModule = { exports: {} };
  new Function("module", "exports", compiled)(compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the NCCL source atlas", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>NCCL Source Atlas<\/title>/i);
  assert.match(html, /从通信域到 GPU 数据通路/);
  assert.match(html, /九个源码专题/);
  assert.match(html, /Communicator 初始化/);
  assert.match(html, /Transport 与连接建立/);
  assert.match(html, /GPU Kernel 与 Primitives/);
});

test("curriculum keeps nine topics and source-backed lessons", async () => {
  const content = await readFile(new URL("../app/content.ts", import.meta.url), "utf8");
  const deepContent = await readFile(new URL("../app/deepContent.ts", import.meta.url), "utf8");
  const topicNumbers = [...content.matchAll(/\n\s+number:\s+([1-9]),/g)];
  const sourceRefs = [...content.matchAll(/\bs\("src\//g)];
  const deepLessonIds = [
    ...deepContent.matchAll(/^\s{2}(?:"[a-z0-9-]+"|[a-z][a-z0-9]*):\s+\{/gm),
  ];

  assert.equal(topicNumbers.length, 9);
  assert.ok(sourceRefs.length >= 200);
  assert.match(content, /export const totalLessons/);
  assert.equal(deepLessonIds.length, 71);
  assert.equal([...deepContent.matchAll(/^\s{4}framing:/gm)].length, 71);
  assert.equal([...deepContent.matchAll(/^\s{4}mechanism:/gm)].length, 71);
  assert.equal([...deepContent.matchAll(/^\s{4}walkthrough:/gm)].length, 71);
  assert.equal([...deepContent.matchAll(/^\s{4}stateRows:/gm)].length, 71);
  assert.equal([...deepContent.matchAll(/^\s{4}invariants:/gm)].length, 71);
});

test("all 71 lessons keep full deep-reading content", async () => {
  const { topics } = await loadTsModule("../app/content.ts");
  const { deepContent } = await loadTsModule("../app/deepContent.ts");
  const { sourceFacts } = await loadTsModule("../app/sourceFacts.ts");
  const lessonIds = topics.flatMap((topic) => topic.lessons.map((lesson) => lesson.id));

  assert.equal(lessonIds.length, 71);
  assert.equal(new Set(lessonIds).size, 71);
  assert.deepEqual(Object.keys(deepContent).sort(), [...lessonIds].sort());
  assert.deepEqual(Object.keys(sourceFacts).sort(), [...lessonIds].sort());

  for (const id of lessonIds) {
    const deep = deepContent[id];
    const facts = sourceFacts[id];

    assert.ok(deep.framing.length >= 2, `${id}: missing framing`);
    assert.ok(deep.mechanism.length >= 5, `${id}: incomplete mechanism`);
    assert.equal(deep.walkthrough.length, 3, `${id}: walkthrough must have three sections`);
    assert.ok(
      deep.walkthrough.every((section) => section.paragraphs.length >= 2),
      `${id}: each walkthrough section needs at least two paragraphs`,
    );
    assert.ok(deep.stateRows.length >= 4, `${id}: incomplete state transition table`);
    assert.ok(deep.invariants.length >= 3, `${id}: missing invariants`);
    assert.equal(facts.length, 3, `${id}: source facts must align with walkthrough sections`);
    assert.ok(
      facts.every((group) => group.length === 3 && group.every((fact) => fact.length >= 20)),
      `${id}: each walkthrough section needs three substantive source facts`,
    );
  }
});

test("animated explanations cover every topic and lesson", async () => {
  const { topics } = await loadTsModule("../app/content.ts");
  const {
    lessonVisualGroups,
    scalePhases,
    topicStoryboards,
  } = await loadTsModule("../app/visualScenarios.ts");
  const lessonIds = topics.flatMap((topic) => topic.lessons.map((lesson) => lesson.id));
  const visualSource = await readFile(
    new URL("../app/MotionDiagrams.tsx", import.meta.url),
    "utf8",
  );
  const atlasSource = await readFile(new URL("../app/Atlas.tsx", import.meta.url), "utf8");

  assert.equal(scalePhases.length, 6);
  assert.ok(scalePhases.some((phase) => phase.label.startsWith("Scale-in")));
  assert.ok(scalePhases.some((phase) => phase.label.startsWith("Scale-up")));
  assert.ok(scalePhases.some((phase) => phase.label.startsWith("Scale-out")));

  assert.deepEqual(
    Object.keys(topicStoryboards).map(Number).sort((a, b) => a - b),
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
  );
  for (const [topicNumber, storyboard] of Object.entries(topicStoryboards)) {
    assert.ok(storyboard.phases.length >= 5, `topic ${topicNumber}: incomplete animation`);
    assert.ok(
      storyboard.phases.every(
        (phase) => phase.label && phase.detail.length >= 20 && phase.code && phase.token,
      ),
      `topic ${topicNumber}: every phase needs an explanation, code anchor and token`,
    );
  }

  assert.deepEqual(Object.keys(lessonVisualGroups).sort(), [...lessonIds].sort());
  assert.deepEqual(
    [...new Set(Object.values(lessonVisualGroups))].sort(),
    [
      "advanced",
      "initialization",
      "kernel",
      "planner",
      "proxy",
      "slicing",
      "topology",
      "transport",
      "tuning",
    ],
  );

  assert.match(visualSource, /export function ScaleHierarchyAnimation/);
  assert.match(visualSource, /export function TopicMotionDiagram/);
  assert.match(visualSource, /export function LessonMotionDiagram/);
  assert.match(visualSource, /export function ChunkSliceLab/);
  assert.match(visualSource, /const activeSlot = logicalStep % 8/);
  assert.match(visualSource, /const chunkBytes = stepBytes \* chunkSteps/);
  assert.match(visualSource, /const slicesPerChunk = chunkSteps \/ sliceSteps/);
  assert.match(visualSource, /prefers-reduced-motion: reduce/);
  assert.match(atlasSource, /<ScaleHierarchyAnimation \/>/);
  assert.match(atlasSource, /<TopicMotionDiagram/);
  assert.match(atlasSource, /<LessonMotionDiagram/);
  assert.match(atlasSource, /<ChunkSliceLab \/>/);
});

test("all 71 lessons include the teaching bridge and multi-layer diagrams", async () => {
  const { topics } = await loadTsModule("../app/content.ts");
  const { deepContent } = await loadTsModule("../app/deepContent.ts");
  const { sourceFacts } = await loadTsModule("../app/sourceFacts.ts");
  const teaching = await loadTsModule("../app/teachingContent.ts");
  const atlasSource = await readFile(new URL("../app/Atlas.tsx", import.meta.url), "utf8");
  const motionSource = await readFile(
    new URL("../app/MotionDiagrams.tsx", import.meta.url),
    "utf8",
  );

  assert.deepEqual(
    Object.keys(teaching.topicScenarios).map(Number).sort((a, b) => a - b),
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
  );

  for (const topic of topics) {
    for (const [lessonIndex, lesson] of topic.lessons.entries()) {
      const guide = teaching.buildLessonGuide(
        topic,
        lesson,
        lessonIndex,
        deepContent[lesson.id],
      );
      assert.equal(guide.contract.length, 4, `${lesson.id}: incomplete input/output contract`);
      assert.ok(guide.glossary.length >= 6, `${lesson.id}: missing prerequisite terms`);
      assert.equal(guide.scenario.facts.length, 3, `${lesson.id}: incomplete worked scenario`);
      assert.equal(guide.checks.length, 3, `${lesson.id}: incomplete self-check`);
      assert.ok(
        guide.contract.every((item) => item.value.length >= 8 && item.note.length >= 12),
        `${lesson.id}: teaching bridge is too shallow`,
      );

      for (const [sectionIndex, section] of deepContent[lesson.id].walkthrough.entries()) {
        const walkthrough = teaching.buildWalkthroughGuide(
          topic,
          lesson,
          lessonIndex,
          deepContent[lesson.id],
          sectionIndex,
          sourceFacts[lesson.id][sectionIndex],
        );
        assert.equal(walkthrough.contract.length, 5, `${lesson.id}/${section.title}: incomplete explanation ladder`);
        assert.ok(
          walkthrough.contract.every((item) => item.value.length >= 24),
          `${lesson.id}/${section.title}: explanation ladder is too terse`,
        );
        assert.equal(walkthrough.readingPath.length, 4, `${lesson.id}/${section.title}: incomplete source-reading path`);
        assert.ok(
          walkthrough.readingPath.every((step) => step.explanation.length >= 45 && step.evidence.length >= 8),
          `${lesson.id}/${section.title}: source-reading path is too shallow`,
        );
        assert.equal(walkthrough.trace.length, 5, `${lesson.id}/${section.title}: incomplete source trace`);
        assert.equal(walkthrough.terms.length, 4, `${lesson.id}/${section.title}: missing local glossary`);
        assert.ok(walkthrough.boundary.length >= 20, `${lesson.id}/${section.title}: missing scope boundary`);
        assert.ok(walkthrough.conclusion.length >= 30, `${lesson.id}/${section.title}: missing state conclusion`);
        assert.ok(
          walkthrough.trace.every((phase) => phase.label && phase.detail.length >= 18 && phase.code && phase.token),
          `${lesson.id}/${section.title}: source trace phase is too shallow`,
        );
      }
    }
  }

  assert.match(atlasSource, /function LessonOrientation/);
  assert.match(atlasSource, /function TopicKnowledgeMap/);
  assert.match(atlasSource, /function StateFlowDiagram/);
  assert.match(atlasSource, /function SourceEvidenceMap/);
  assert.match(atlasSource, /function LessonChecks/);
  assert.match(atlasSource, /walkthrough-continuity/);
  assert.match(atlasSource, /walkthrough-contract-grid/);
  assert.match(atlasSource, /walkthrough-reading-path/);
  assert.match(atlasSource, /walkthrough-local-glossary/);
  assert.match(atlasSource, /walkthrough-boundary/);
  assert.match(atlasSource, /<WalkthroughMotionDiagram/);
  assert.match(atlasSource, /const jumpTo = \(selector: string\)/);
  assert.doesNotMatch(atlasSource, /href="#lesson-/);
  assert.match(motionSource, /lesson-handoff-map/);
  assert.match(motionSource, /lesson-scenario-brief/);
  assert.match(motionSource, /export function WalkthroughMotionDiagram/);
  assert.match(motionSource, /walkthrough-trace-token/);
});

test("animation code anchors resolve to NCCL implementation symbols", async () => {
  const anchors = {
    "../../src/init.cc": ["commAlloc", "initTransportsRank", "devCommSetup"],
    "../../src/bootstrap.cc": ["bootstrapInit", "bootstrapAllGather"],
    "../../src/transport.cc": ["selectTransport", "ncclTransportP2pSetup"],
    "../../src/graph/topo.cc": ["ncclTopoGetSystem"],
    "../../src/graph/paths.cc": [
      "ncclTopoSetPaths",
      "ncclTopoComputePaths",
      "ncclTopoTrimSystem",
    ],
    "../../src/graph/search.cc": ["ncclTopoSearchRec"],
    "../../src/graph/connect.cc": ["ncclTopoPostset"],
    "../../src/enqueue.cc": [
      "ncclPrepareTasks",
      "scheduleCollTasksToPlan",
      "scheduleP2pTasksToPlan",
      "finishPlan",
      "uploadWork",
      "ncclLaunchKernel",
      "updateCollCostTable",
      "topoGetAlgoInfo",
    ],
    "../../src/graph/tuning.cc": ["ncclTopoGetAlgoTime"],
    "../../src/device/common.h": ["copyToShmem16", "loadWorkBatchToShmem"],
    "../../src/device/prims_simple.h": [
      "StepPerSlice",
      "SlicePerChunk",
      "step % NCCL_STEPS",
    ],
    "../../src/proxy.cc": ["ProxyAppend", "ncclProxySaveOp"],
    "../../src/transport/coll_net.cc": ["ncclCollNetSetup"],
    "../../src/transport/nvls.cc": ["ncclNvlsSetup"],
    "../../src/mnnvl.cc": ["ncclMnnvlCheck"],
    "../../src/gin/gin_host.cc": ["ncclGinConnectOnce"],
    "../../src/rma/rma.cc": ["ncclLaunchRma"],
  };

  for (const [path, symbols] of Object.entries(anchors)) {
    const source = await readFile(new URL(path, import.meta.url), "utf8");
    for (const symbol of symbols) {
      assert.ok(source.includes(symbol), `${path}: missing animation anchor ${symbol}`);
    }
  }
});

test("every source reference resolves to a real file and symbol", async () => {
  const content = await readFile(new URL("../app/content.ts", import.meta.url), "utf8");
  const refs = [...content.matchAll(/s\("([^"]+)",\s*"([^"]+)"/g)].flatMap((match) =>
    match[2].split(/\s*\/\s*/).map((symbol) => ({ file: match[1], symbol })),
  );

  assert.ok(refs.length >= 250);
  for (const ref of refs) {
    const source = await readFile(new URL(`../../${ref.file}`, import.meta.url), "utf8");
    assert.ok(source.includes(ref.symbol), `${ref.file}: missing source symbol ${ref.symbol}`);
  }
});
