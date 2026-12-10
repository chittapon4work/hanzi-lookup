# Handwriting benchmark results (feat/handwriting-v2)

`node tools/hw-bench.mjs [--engine tools/hw-engine-site.mjs] [--model] [--fair]`, 300 characters from HSK 1–3, seed 1, 2 drawings per kind.
`--model` in Node needs `ORT_WEB_DIST` pointing at the onnxruntime-web 1.31.1 package `dist` folder.

Two test sets:

- **original**: drawings made from the same stroke medians (Make Me a Hanzi) that the new shape matcher is built from, so step 1 is flattered.
- **fair** (`--fair`): every drawing first goes through a smooth random warp, each stroke is re-drawn as a curve from a few jittered control points, then turned, stretched and moved on its own. Messy but readable (samples: shots/hw2/fair-set-samples.png).

| | Original top-1 | Original top-10 | Fair top-1 | Fair top-10 |
|---|---:|---:|---:|---:|
| before (HanziLookupJS) | 20.3% | 44.9% | 8.1% | 24.6% |
| step 1 (smoothing + shape matcher + HSK) | 85.2% | 96.1% | 55.7% | 77.5% |
| step 1 + 2 (+ PP-OCRv6 tiny) | 96.0% | 99.2% | 81.7% | 96.5% |

| Case (top-10) | before | step 1 | step 1+2 | fair: before | fair: step 1 | fair: step 1+2 |
|---|---:|---:|---:|---:|---:|---:|
| wrong order, one swap | 34.2% | 97.3% | 100% | 17.8% | 75.0% | 98.0% |
| wrong order, two swaps | 18.4% | 91.9% | 100% | 8.1% | 61.9% | 96.2% |
| missing stroke | 58.0% | 88.0% | 94.8% | 35.0% | 72.2% | 87.7% |
| slow / mouse | 0% (243 crashes) | 99.0% | 100% | 0% (247 crashes) | 83.7% | 99.3% |
| 我 loose | 0% | 95.0% | 100% | 2.5% | 90.0% | 97.5% |
| 我 loose + slow | 0% | 87.5% | 100% | 0% | 77.5% | 97.5% |
| 我 loose, top-1 | 0% | 75.0% | 100% | 0% | 77.5% | 92.5% |

Not checked: real handwriting from people, speed on a phone. Both test sets are synthetic.
