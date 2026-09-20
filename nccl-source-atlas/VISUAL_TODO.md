# NCCL Visual Explanation Todo

| ID | Visual module | What must become visible | Status |
| --- | --- | --- | --- |
| V01 | Scale hierarchy | Scale-in, scale-up and scale-out ownership boundaries | Complete |
| V02 | Communicator initialization | Root discovery, all-gather, graph build and device commit | Complete |
| V03 | Topology and graph search | Discovery, path relaxation, policy rewrite and Ring/Tree selection | Complete |
| V04 | Transport connection | Selection, setup, connect-info exchange, connect and device publication | Complete |
| V05 | Group and Planner | API task accumulation, Plan batching, Work upload and launch | Complete |
| V06 | Algorithm selection | Eligibility filtering, cost filling, comparison and winner selection | Complete |
| V07 | Chunk/Slice/Step lab | Channel split, Chunk ceiling, Slice count, logical Step and physical slot | Complete |
| V08 | Kernel and Primitives | Block-to-Channel mapping, Work decoding and Primitive pipeline | Complete |
| V09 | Proxy and network | Send and receive state counters, request completion and head/tail publication | Complete |
| V10 | Advanced paths | CollNet, NVLS, PAT, Runtime Connect, MNNVL and RMA/GIN | Complete |
| V11 | Lesson coverage | One staged animation for every one of the 71 lessons | Complete |
| V12 | Final audit | Content accuracy, reduced motion, desktop rendering and automated coverage tests | Complete |

## Acceptance criteria

- Every lesson renders a play/pause/step animation aligned with its mechanism stages.
- Every topic has a domain-specific animation, not only a generic arrow chain.
- The overview distinguishes GPU-local, node-local and cross-node communication.
- Data ownership, control messages and completion publication use different visual marks.
- Animation never replaces the source explanation; the current phase names the exact state transition.
- Motion can be paused, stepped and disabled through `prefers-reduced-motion`.
- All visual labels remain searchable and all controls remain keyboard accessible.

## Final audit evidence

| Check | Result |
| --- | --- |
| Scale hierarchy | 6 phases covering Scale-in, Scale-up and Scale-out |
| Topic storyboards | 9 of 9 rendered and visually inspected |
| Lesson animations | 71 unique lesson routes; 5-6 mechanism phases per lesson |
| Lesson consistency | 0 title mismatches; 0 node/phase-count mismatches |
| Chunk/Slice lab | Parameter interaction verified for chunkSteps=8 and sliceSteps=4 |
| Source accuracy | Animation anchors resolved against NCCL 2.30.7-1 implementation files |
| Desktop layout | 1440 px viewport, no document-width overflow or clipped explanatory text |
| Accessibility | No unlabeled animation buttons, no duplicate IDs, labeled range input |
| Theme and console | Light/dark themes pass; no application console errors or warnings |
| Automation | Lint, production build and 6 test cases pass |
