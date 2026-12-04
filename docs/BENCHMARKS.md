# SmartNotes AI Performance Benchmarks

This report records local measurements for PDF extraction, indexing, retrieval, and answer generation. Results describe this development setup and workload; they are not service-level guarantees.

## Extraction-only measurements

These runs measure PDF text extraction without chunking, embedding, or vector storage.

| Document | Pages | Stage | Seconds | Peak RAM (MB) |
|---|---:|---|---:|---:|
| Synthetic text PDF | 50 | Extraction | 0.18 | 40.11 |
| Synthetic text PDF | 300 | Extraction | 0.48 | 40.80 |
| Synthetic text PDF | 1,000 | Extraction | 1.13 | 41.64 |
| CN_CIC307_Handbook_Unit1_2.pdf | 50 | Extraction | 0.12 | 37.53 |

## Embedding measurements

The table reports individual extraction-to-embedding runs. The pipeline includes Qdrant storage; `truncated_by_model` counts chunks whose text exceeds the embedding model's input limit.

| Document | Pages | Run | Chunks | Chunks/s | Total seconds | Peak RAM (MiB) | `truncated_by_model` |
|---|---:|---:|---:|---:|---:|---:|---:|
| Synthetic text PDF | 300 | 1 | 900 | 341.6 | 7.37 | — | 0 |
| Synthetic text PDF | 300 | 2 | 900 | 410.2 | 4.71 | — | 0 |
| Synthetic text PDF | 1,000 | 1 | 3,000 | 476.7 | 10.24 | 646.26 | 0 |
| CN_CIC307_Handbook_Unit1_2.pdf | 50 | 1 | 171 | 137.9 | 3.13 | — | 32 |

The 1,000-page peak is 677,773,312 bytes, converted to 646.26 MiB. Its truncation count was calculated with the model tokenizer because the terminal output omitted that field.

## Upload and chat latency

Upload response time is measured separately from time to completion for the queued worker path. A dash means the measurement was not recorded. Chat times are single-request measurements.

| Document | Pages | Processing mode | Upload response (s) | Upload to completed (s) |
|---|---:|---|---:|---:|
| `sample_300.pdf` | 300 | Synchronous | 3.301 | 3.301 |
| `sample_300.pdf` | 300 | Queued | — | — |
| `sample_1000.pdf` | 1,000 | Synchronous | — | — |
| `sample_1000.pdf` | 1,000 | Queued | 0.112 | 11.53 |

| Document | Pages | Chat answer time (s) |
|---|---:|---:|
| `sample_50.pdf` | 50 | 2.041 |
| `sample_300.pdf` | 300 | 1.805 |

## Worker page-batch experiment

These are upload-to-completion measurements for `sample_1000.pdf`.

| `BATCH_PAGES` | Total seconds |
|---:|---:|
| 10 | 18.01 |
| 25 | 12.72 |
| 100 | 10.65 |

Larger batches completed faster in these runs. Progress updates are coarser at 100 pages because the worker reports progress after each larger batch.

## Reliability and recovery

| Scenario | Observation | Vectors before full recovery | Final vectors | Recovery time |
|---|---|---:|---:|---:|
| 1,000-page crash-window recovery | The worker crashed after storing pages 51–75 before checkpointing, resumed from page 51, and completed. | Not recorded | 5,000 | 76.25 s |
| 300-page index repair | After vectors for pages 1–25 were removed, verification found 1,375 instead of 1,500; the worker restarted from page 1. | 1,375 at verification | 1,500 | Not recorded |

## Retrieval quality

Metrics use 15 answerable questions; three no-answer probes are excluded from hit rates and MRR. Average latency is query embedding plus vector search.

| Chunk size (chars) | Overlap (chars) | Chunks | Hit@1 | Hit@3 | Hit@5 | MRR | Average latency (ms) | `truncated_by_model` |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 500 | 80 | 307 | 11/15 (73%) | 13/15 (87%) | 14/15 (93%) | 0.817 | 19 | 4 |
| 900 | 150 | 171 | 12/15 (80%) | 12/15 (80%) | 13/15 (87%) | 0.833 | 21 | 32 |
| 1,400 | 200 | 114 | 13/15 (87%) | 14/15 (93%) | 15/15 (100%) | 0.906 | 19 | 77 |

The lower-ranked results were usually related but incomplete. The IP/MAC hop-address question was drawn toward packet-switching address text on page 21, while the expected answer is on page 12. The PPP query matched its introduction on page 29 more strongly than its phases on page 30 and comparison table on page 31. At 500/80, a transmission-modes query also missed page 14 in favor of related physical-layer pages. The 1,400-character setting scored highest, but truncates 77 of 114 chunks, so its hit@5 does not mean all chunk content was searchable.

## Similarity check

Using `sentence-transformers/all-MiniLM-L6-v2`:

| Text pair | Similarity |
|---|---:|
| “How do I reset my password?” / “I forgot my login credentials” | 0.678 |
| “How do I reset my password?” / “Banana bread needs ripe bananas” | 0.043 |

## LLM comparison

One run used 18 questions (15 answerable and three no-answer probes) about the 50-page Computer Networks handbook, with temperature 0.2, on this MacBook Air. Models compared were Gemini 2.5 Flash and Ollama Qwen3 4B. `ollama ps` reported Qwen3 4B at 3.2 GB, using 100% GPU, during the measurement session.

| Model | Average score (0–2) | Full marks | Invented claims | Median latency (ms) | Cites on answerable questions | Cited an expected page |
|---|---:|---:|---:|---:|---:|---:|
| Gemini 2.5 Flash | 1.94 | 17/18 | 0 | 1,379 | 14/15 | 13/15 |
| Ollama Qwen3 4B | 1.22 | 11/18 | 0 | 100,154 | 7/15 | 7/15 |

Gemini completed all 18 questions; Ollama timed out on 7. Both models refused all three no-answer probes correctly, and blind grading found no unsupported claims. Gemini scored higher on 7 questions and the models tied on 11. This is a small sample from one document and one run; results vary with hardware and load, and Gemini's hosted model may change over time. Ollama processes prompts locally, while Gemini sends prompts and retrieved document excerpts to Google.

## Ingestion and search performance

### Environment and method

| Component | Configuration |
|---|---|
| Computer | MacBook Air, Apple M4, 16 GB RAM |
| Operating system | macOS 26.5.2 |
| Python | 3.15.2 |
| FastAPI | 0.165.0 |
| PyMuPDF | 1.28.2 |
| qdrant-client | 1.20.0 |
| sentence-transformers | 6.3.0 |
| PyTorch | 2.15.0, 4 threads |
| Qdrant server | 1.20.2 |

Pipeline measurements warmed the embedding model, then timed extraction/chunking, embedding, and Qdrant upsert separately in fresh processes. The pipeline times below exclude model loading. Synthetic PDFs repeat a paragraph and measure speed and resource use, not search quality. Values are medians with the observed range. The 500-page, batch-64 configuration has six recorded runs because it was measured in two sets.

### Ingestion scaling (embedding batch 64)

| Dataset | Pages | Chunks | Runs | Pipeline seconds (median; range) | Pages/s | Embed share | Peak RSS (MB) | Disk delta (MB) | KB/chunk |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Synthetic | 100 | 500 | 3 | 0.82 (0.81–0.85) | 121.42 | 67% | 693 | 1.1 | 2.18 |
| Synthetic | 500 | 2,500 | 6 | 3.94 (3.88–4.19) | 126.88 | 67% | 702 | 10.5 | 4.29 |
| Synthetic | 1,000 | 5,000 | 3 | 7.93 (7.88–8.13) | 126.03 | 67% | 711 | 20.9 | 4.28 |
| Real: *AI Engineering* | 991 | 3,117 | 3 | 7.76 (7.74–7.97) | 127.78 | 76% | 774 | 13.9 | 4.55 |

### Embedding batch size (synthetic 500-page PDF)

| Embedding batch | Runs | Pipeline seconds (median; range) | Chunks/s | Peak RSS (MB) |
|---:|---:|---:|---:|---:|
| 16 | 3 | 5.84 (5.68–6.01) | 85.67 | 656 |
| 32 | 3 | 4.30 (4.27–4.31) | 116.18 | 700 |
| 64 | 6 | 3.94 (3.88–4.19) | 126.88 | 702 |
| 128 | 3 | 3.74 (3.72–3.89) | 133.75 | 711 |

Batch 128 had the best median throughput, about 5.4% higher than batch 64, with about 9 MB more peak RSS. The ingestion pipeline default is 128.

### Worker page batch (synthetic 500-page PDF)

| `BATCH_PAGES` | Runs | Upload-to-completed seconds | Note |
|---:|---:|---:|---|
| 10 | 1 | 11.3 | |
| 25 | 1 | 7.5 | |
| 50 (intended) | 1 | 6.1 | The benchmark output recorded `default`; setting attribution is unverified. |
| 100 | 2 | 5.4 (5.4–5.4) | Progress updates are coarser. |

The two confirmed 100-page runs were fastest, so the worker default is 100. The 50-page result needs a clearly labelled repeat before the “smallest setting within 5% of fastest” rule is verified; the other settings also have fewer than three runs.

### Search latency as the collection grows

| Load | Requests | Whole request p50/p95 (ms) | Question embedding p50/p95 (ms) | Qdrant search p50/p95 (ms) |
|---|---:|---:|---:|---:|
| Baseline | 100 | 11 / 15 | 7 / 11 | 2 / 3 |
| +20k other-user vectors | 100 | 11 / 14 | 8 / 11 | 2 / 4 |
| +100k other-user vectors | 100 | 12 / 18 | 8 / 13 | 2 / 6 |
| Idle | 40 | 12 / 21 | 7 / 11 | 3 / 11 |
| During upload/indexing attempt | 40 | 12 / 24 | 8 / 11 | 3 / 12 |

The 100k measurement is provisional: Qdrant was still `yellow`, with 143,869 indexed vectors out of 173,869 points. `docker stats` showed about 850 MiB for Qdrant at that point, so search may have overlapped optimizer work. The “during indexing” p95 was 24 ms versus 21 ms idle, a small increase; the 500-page upload completed in about 5.4 seconds, so overlap with the full search run was not guaranteed.

## Capacity forecast

The synthetic 1,000-page run used about 4.28 KB per chunk and five chunks per page. That gives roughly 21.4 MB (20.9 MiB) per 1,000 pages on this setup. The measured pipeline time was 7.93 seconds per 1,000 pages; a 2,000-page estimate is about 16 seconds if throughput stays similar. These are forecasts, not measured larger documents.

## Largest tested

The largest synthetic document was 1,000 pages: median pipeline time 7.93 seconds, peak RSS 711 MB, and about 20.9 MiB of Qdrant storage delta. The largest real PDF was 991 pages: median pipeline time 7.76 seconds, peak RSS 774 MB, and about 13.9 MB of storage delta.

## Findings and limitations

Embedding consumed about two-thirds of synthetic pipeline time and 76% for the real PDF. Increasing the embedding batch from 64 to 128 improved median throughput by about 5.4% and raised peak RSS by about 9 MB. Search p95 rose from 21 ms idle to 24 ms in the attempted concurrent-indexing run, but the overlap was not guaranteed; the 100k-vector measurement also ran before Qdrant finished indexing. Disk deltas varied sharply, including negative values during Qdrant storage changes, so disk-per-chunk figures are approximate; repeated-paragraph PDFs measure performance, not real-world search relevance.
