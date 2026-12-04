**# Benchmarks**

| Document | Pages | Stage | Seconds | Peak RAM (MB) |
|---|---:|---|---:|---:|
| Synthetic text PDF | 50 | extraction | 0.18 | 40.11 |
| Synthetic text PDF | 300 | extraction | 0.48 | 40.80 |
| Synthetic text PDF | 1000 | extraction | 1.13 | 41.64 |
| CN_CIC307_Handbook_Unit1_2.pdf | 50 | extraction | 0.12 | 37.53 |

## Embedding benchmarks

| Document | Pages | Run | Chunks | Chunks/s | Total seconds | Peak RAM (MiB) | `truncated_by_model` |
|---|---:|---:|---:|---:|---:|---:|---:|
| Synthetic text PDF | 300 | 1 | 900 | 341.6 | 7.37 | — | 0 |
| Synthetic text PDF | 300 | 2 | 900 | 410.2 | 4.71 | — | 0 |
| Synthetic text PDF | 1000 | 1 | 3000 | 476.7 | 10.24 | 646.26 | 0 |
| CN_CIC307_Handbook_Unit1_2.pdf | 50 | 1 | 171 | 137.9 | 3.13 | — | 32 |

 The 1000-page peak is 677,773,312 bytes, converted to 646.26 MiB. Its truncation count was calculated with the same model tokenizer because the terminal filter omitted that JSON field.

## Day 6 blocking API timings

These upload timings are elapsed `curl` `time_total` measurements from the Day 6 synchronous flow, where the request waits for extraction, embedding, and Qdrant storage. Chat timings measure one request through answer generation.

| Document | Pages | Upload total (s) | Chat answer (s) |
|---|---:|---:|---:|
| Synthetic text PDF (`sample_50.pdf`) | 50 | 0.923 | 2.041 |
| Synthetic text PDF (`sample_300.pdf`) | 300 | 3.301 | 1.805 |

For each PDF, record `curl -w '%{time_total}\n'` for its upload and for one chat request against its returned file ID. Keep Qdrant, the processor, and Express running, and use the same question for both chat measurements so the results are comparable.

## Upload timing comparison

Day 6 handled indexing before responding, so the response time also represents time to completion. Day 8 responds after queueing; its completion duration includes queue wait and background processing. Day 8 completion duration is measured from the file record's `createdAt` to its `updatedAt` when marked `completed`. The 300-page Day 6 upload returned `completed` with 1,500 chunks in 3.301 seconds.

| Document | Pages | Day 6 blocking response (s) | Day 6 upload to completed (s) | Day 8 queued response (s) | Day 8 upload to completed (s) |
|---|---:|---:|---:|---:|---:|
| Synthetic text PDF (`sample_300.pdf`) | 300 | 3.301 | 3.301 | pending | pending |
| Synthetic text PDF (`sample_1000.pdf`) | 1000 | pending | pending | 0.112 | 11.53 |

For Day 8, record `curl` `time_total` for the upload response. Measure time to completion as the difference between the file record's `createdAt` and its `updatedAt` after status becomes `completed`.

## Batch-size experiment

Measured upload-to-completed time for `sample_1000.pdf`. Each run used a separate upload and the indicated worker `BATCH_PAGES` setting.

| `BATCH_PAGES` | Total seconds |
|---:|---:|
| 10 | 18.01 |
| 25 | 12.72 |
| 100 | 10.65 |

Larger batches completed faster in these runs. Progress feels coarser at 100 pages because the worker reports progress after each larger batch rather than in smaller increments.

## Reliability tests

| Test | Observation | Vectors before full recovery | Final vectors | Recovery time |
|---|---|---:|---:|---:|
| Test 2: 1,000-page crash-window recovery | Crashed after storing pages 51–75 without checkpointing; resumed from page 51 and completed. | Not recorded | 5,000 | 76.25 s |
| Test 3: 300-page self-healing | After deleting vectors for pages 1–25, verification found 1,375 vectors instead of 1,500. The worker restarted from page 1 and completed. | 1,375 at verification | 1,500 | Not recorded |

## Retrieval quality

Results use 15 answerable questions; the three no-answer probes are excluded from hit-rate and MRR. Average latency is the evaluation script's query-embedding-plus-search time.

| Chunk size (chars) | Overlap (chars) | Chunks | Hit@1 | Hit@3 | Hit@5 | MRR | Avg latency (ms) | `truncated_by_model` |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 500 | 80 | 307 | 11/15 (73%) | 13/15 (87%) | 14/15 (93%) | 0.817 | 19 | 4 |
| 900 | 150 | 171 | 12/15 (80%) | 12/15 (80%) | 13/15 (87%) | 0.833 | 21 | 32 |
| 1400 | 200 | 114 | 13/15 (87%) | 14/15 (93%) | 15/15 (100%) | 0.906 | 19 | 77 |

The lower-ranked results were usually related but incomplete: the IP/MAC hop-address question was drawn toward packet-switching address text on page 21, while the expected answer is on page 12. The PPP query matched the introduction on page 29 more strongly than its phases on page 30 and comparison table on page 31; at 500/80, a transmission-modes query also missed page 14 in favor of related physical-layer pages. The 1400-character run scores highest, but truncates 77 of 114 chunks, so its perfect hit@5 does not mean all chunk content was searchable.

## Similarity sanity check

Using `sentence-transformers/all-MiniLM-L6-v2`:

| Text pair | Similarity |
|---|---:|
| “How do I reset my password?” ↔ “I forgot my login credentials” | 0.678 |
| “How do I reset my password?” ↔ “Banana bread needs ripe bananas” | 0.043 |

## Observations

- The opening and ending look sensible: page 1 begins with the handbook title, and the final chunk ends with the complete U2-Q32 question. The table of contents on page 2 is also extracted, including dot leaders, so front matter may appear in search results.
- A running header is repeated throughout the handbook (`Computer Networks (CIC-307) | GGSIPU B.Tech IT | Unit I & II Handbook | Page … | Q&A format …`). It adds noise to chunks; page numbers are embedded in that header rather than appearing as separate lines.
- Tables are flattened into a single text stream. For example, the Stop-and-Wait / Go-Back-N / Selective Repeat comparison on page 28 loses clear column alignment, and its rows continue across the page 27–28 boundary.
- Some chunks start or end mid-sentence or mid-value. Page 20 chunk 1 starts with “up end-to-end” and splits the crosspoint calculation; page 49 chunks split the sliding-window question. Neighboring chunks overlap these boundaries, preserving some context but repeating text.
- The page 20 crosspoint example extracts `1000 x 1000 needs 106`; the intended exponent or superscript appears to be lost or flattened. Numeric and table-heavy content should be checked against the source PDF before relying on it.

## LLM comparison

One run on the 50-page Computer Networks handbook, using 18 questions (15 answerable and 3 no-answer probes), temperature 0.2, and this MacBook Air. The comparison used Gemini 2.5 Flash and Ollama Qwen3 4B. `ollama ps` reported Qwen3 4B at 3.2 GB, using 100% GPU, during the measurement session.

| Model | Avg score (0–2) | Full marks | Invented claims | Median latency (ms) | Automatic citations on answerable questions | Cited an expected page |
|---|---:|---:|---:|---:|---:|---:|
| Gemini 2.5 Flash | 1.94 | 17/18 | 0 | 1,379 | 14/15 | 13/15 |
| Ollama Qwen3 4B | 1.22 | 11/18 | 0 | 100,154 | 7/15 | 7/15 |

Gemini completed all 18 questions; Ollama timed out on 7, and its reported median response time was about 100 seconds. Both models refused all three no-answer probes correctly, and the blind grading found no unsupported claims in either model’s answers. Gemini scored higher on 7 questions and the models tied on 11; this is a small sample, so the result is directional rather than conclusive. This was one run on one document on this machine; results may vary with hardware and load, and Gemini’s hosted model can change over time. Ollama processes the prompt locally, while Gemini sends the prompt and retrieved document excerpts to Google.

## Day 13: ingestion and search performance

### Environment and method

Apple M4 MacBook Air, 16 GB RAM, macOS 26.5.2, Python 3.15.2, PyTorch 2.15.0 (4 threads), PyMuPDF 1.28.2, Qdrant server 1.20.2, and qdrant-client 1.20.0. Pipeline runs warmed the embedding model, then measured extraction/chunking, embedding, and Qdrant upsert separately in fresh processes. Times below exclude model loading. Synthetic PDFs repeat a paragraph and measure throughput/resource use, not retrieval quality. Values are medians; ranges show the observed runs. The batch-64, 500-page case has six recorded runs because it was measured in two sets.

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

Batch 128 had the best median throughput, about 5.4% higher than batch 64, with about 9 MB more peak RSS. `ingest_pdf` now defaults to 128.

### Worker page batch (synthetic 500-page PDF)

| `BATCH_PAGES` | Runs | Upload-to-completed seconds | Note |
|---:|---:|---:|---|
| 10 | 1 | 11.3 | |
| 25 | 1 | 7.5 | |
| 50 (intended) | 1 | 6.1 | `bench-e2e` recorded `default`; setting attribution is unverified. |
| 100 | 2 | 5.4 (5.4–5.4) | Progress updates are coarser. |

The two confirmed 100-page runs were fastest, so the worker default is now 100. The 50-page run needs a clearly labelled repeat before treating the “smallest setting within 5% of fastest” rule as fully verified; the other page-batch settings also have only one run.

### Search latency as the collection grows

| Load | Requests | Whole request p50/p95 (ms) | Question embedding p50/p95 (ms) | Qdrant search p50/p95 (ms) |
|---|---:|---:|---:|---:|
| Baseline | 100 | 11 / 15 | 7 / 11 | 2 / 3 |
| +20k other-user vectors | 100 | 11 / 14 | 8 / 11 | 2 / 4 |
| +100k other-user vectors | 100 | 12 / 18 | 8 / 13 | 2 / 6 |
| Idle | 40 | 12 / 21 | 7 / 11 | 3 / 11 |
| During upload/indexing attempt | 40 | 12 / 24 | 8 / 11 | 3 / 12 |

The 100k measurement is provisional: Qdrant was still `yellow`, with 143,869 indexed vectors out of 173,869 points. `docker stats` showed about 850 MiB for Qdrant at that point, so search may have overlapped optimizer work. The “during indexing” p95 was 24 ms versus 21 ms idle, a small increase; the 500-page upload completed in about 5.4 seconds, so overlap with the full search run was not guaranteed.

### Capacity forecast and limits

The synthetic 1,000-page run used about 4.28 KB per chunk and five chunks per page, or roughly 20.9 MiB per 1,000 pages on this setup. The measured pipeline time was 7.93 seconds per 1,000 pages; a 2,000-page estimate is about 16 seconds if throughput stays similar. These are forecasts, not measured larger documents. Embedding took about two-thirds of synthetic pipeline time and 76% on the real PDF. Disk deltas varied sharply, including negative values when Qdrant storage changed between measurements, so disk-per-chunk figures are approximate. The repeated-paragraph PDFs do not represent real search quality, and the collection-growth and contention measurements should be repeated after Qdrant indexing fully catches up.
