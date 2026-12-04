"""Benchmark the full ingestion pipeline (extract, chunk, embed, store) in-process.

    python bench.py samples/sample_300.pdf --label synthetic --batch-size 64
    python bench.py samples/sample_100.pdf --label synthetic --no-record     (warm-up run)
    python bench.py --summarize

Run each configuration in a FRESH process: peak memory is a high-water mark and never goes down.
"""
import argparse
import json
import statistics
import subprocess
import sys
import time
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent
RESULTS = HERE / "output" / "bench_results.jsonl"
BENCH_USER = "bench-user"


def _sh(cmd: list[str]) -> str:
    return subprocess.run(cmd, cwd=REPO_ROOT, capture_output=True, text=True, timeout=30, check=True).stdout


def qdrant_disk_kb() -> int | None:
    """Size of Qdrant's storage folder inside the container (None if docker is unavailable)."""
    try:
        return int(_sh(["docker", "compose", "exec", "-T", "qdrant", "du", "-sk", "/qdrant/storage"]).split()[0])
    except Exception:
        return None


def qdrant_memory() -> str | None:
    try:
        container = _sh(["docker", "compose", "ps", "-q", "qdrant"]).strip()
        return _sh(["docker", "stats", "--no-stream", "--format", "{{.MemUsage}}", container]).strip()
    except Exception:
        return None


def run(args) -> None:
    import embedder
    import metrics
    from extract import count_pages
    from pipeline import ingest_pdf
    from vectorstore import count_points, delete_document, get_client

    pdf = Path(args.pdf)
    pages = count_pages(pdf)

    t0 = time.perf_counter()
    embedder.get_model()
    model_load_s = time.perf_counter() - t0
    embedder.embed_texts(["warm up"])  # the first call has one-time setup costs
    rss_baseline = metrics.current_rss_mb()

    client = get_client()
    doc_id = f"bench-{uuid.uuid4().hex[:8]}"
    disk_before = qdrant_disk_kb()

    t0 = time.perf_counter()
    result = ingest_pdf(client, pdf, doc_id, BENCH_USER, batch_size=args.batch_size)
    wall_s = time.perf_counter() - t0

    time.sleep(5)  # give Qdrant a moment to flush before measuring disk
    disk_after = qdrant_disk_kb()
    chunks = result["chunks"]
    stored = count_points(client, doc_id, BENCH_USER)
    if stored != chunks:
        print(f"WARNING: stored {stored} vectors but expected {chunks}", file=sys.stderr)

    delta_kb = disk_after - disk_before if disk_before is not None and disk_after is not None else None
    t = result["timings"]
    record = {
        "ts": time.strftime("%Y-%m-%d %H:%M:%S"),
        "label": args.label,
        "pdf": pdf.name,
        "pages": pages,
        "chunks": chunks,
        "batch_size": args.batch_size,
        "model_load_s": round(model_load_s, 2),
        "wall_s": round(wall_s, 2),
        "extract_chunk_s": t["extract_chunk_s"],
        "embed_s": t["embed_s"],
        "upsert_s": t["upsert_s"],
        "pages_per_s": round(pages / wall_s, 2),
        "chunks_per_s": round(chunks / wall_s, 1),
        "rss_baseline_mb": rss_baseline,
        "peak_rss_mb": metrics.peak_rss_mb(),
        "disk_delta_kb": delta_kb,
        "kb_per_chunk": round(delta_kb / chunks, 2) if delta_kb is not None and chunks else None,
        "qdrant_mem": qdrant_memory(),
    }

    if not args.keep:
        delete_document(client, doc_id, BENCH_USER)

    print(json.dumps(record, indent=2))
    if not args.no_record:
        RESULTS.parent.mkdir(parents=True, exist_ok=True)
        with RESULTS.open("a", encoding="utf-8") as f:
            f.write(json.dumps(record) + "\n")


def summarize() -> None:
    if not RESULTS.exists():
        sys.exit("No results yet. Run some benchmarks first.")
    rows = [json.loads(line) for line in RESULTS.read_text().splitlines() if line.strip()]
    groups: dict[tuple, list[dict]] = {}
    for r in rows:
        groups.setdefault((r["label"], r["pages"], r["batch_size"]), []).append(r)

    def med(rs, f):
        vals = [v for v in (f(r) for r in rs) if v is not None]
        return statistics.median(vals) if vals else None

    def fmt(v, nd=1):
        return "n/a" if v is None else f"{v:.{nd}f}"

    print("| Dataset | Pages | Chunks | Embed batch | Runs | Total s (median) | Range s | Pages/s | Embed share | Peak RAM MB | Disk MB | KB/chunk |")
    print("|---|---|---|---|---|---|---|---|---|---|---|---|")
    for (label, pages, batch), rs in sorted(groups.items()):
        walls = [r["wall_s"] for r in rs]
        print("| " + " | ".join([
            label, str(pages), fmt(med(rs, lambda r: r["chunks"]), 0), str(batch), str(len(rs)),
            fmt(med(rs, lambda r: r["wall_s"])), f"{min(walls):.0f}-{max(walls):.0f}",
            fmt(med(rs, lambda r: r["pages_per_s"]), 2),
            f"{med(rs, lambda r: r['embed_s'] / r['wall_s']) * 100:.0f}%",
            fmt(med(rs, lambda r: r["peak_rss_mb"]), 0),
            fmt(med(rs, lambda r: r["disk_delta_kb"] / 1024 if r["disk_delta_kb"] is not None else None)),
            fmt(med(rs, lambda r: r["kb_per_chunk"]), 2),
        ]) + " |")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("pdf", nargs="?")
    parser.add_argument("--label", default="unlabelled", help="e.g. synthetic or real")
    parser.add_argument("--batch-size", type=int, default=64)
    parser.add_argument("--keep", action="store_true", help="keep the vectors after the run")
    parser.add_argument("--no-record", action="store_true", help="do not save this run (use for warm-ups)")
    parser.add_argument("--summarize", action="store_true")
    a = parser.parse_args()
    if a.summarize:
        summarize()
    elif a.pdf:
        run(a)
    else:
        parser.error("give a PDF path, or --summarize")