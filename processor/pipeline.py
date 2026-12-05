"""PDF ingestion: extract -> chunk -> embed -> upsert, streaming page by page, for a page range."""
import time
from pathlib import Path

import embedder
from chunker import chunk_page
from extract import MIN_CHARS, count_pages, iter_pages
from ingest import batched
from vectorstore import delete_document, ensure_collection, upsert_chunks


def ingest_pdf(client, pdf_path: Path, doc_id: str, user_id: str, batch_size: int = 128,
               replace: bool = True, start_page: int = 1, end_page: int | None = None) -> dict:
    started = time.perf_counter()
    total_pages = count_pages(pdf_path)
    ensure_collection(client, embedder.dimension())
    if replace:
        # Only valid from page 1: removes stale points so re-indexing leaves nothing behind.
        delete_document(client, doc_id, user_id)

    stats = {"pages": 0, "weak_pages": 0}

    def chunk_stream():
        for record in iter_pages(pdf_path, start_page, end_page):
            stats["pages"] += 1
            if record["chars"] < MIN_CHARS:
                stats["weak_pages"] += 1
            yield from chunk_page(record["page"], record["text"])

    timings = {"extract_chunk_s": 0.0, "embed_s": 0.0, "upsert_s": 0.0}
    total = 0
    batches = batched(chunk_stream(), batch_size)
    while True:
        t0 = time.perf_counter()
        batch = next(batches, None)  # pulling a batch is what runs extraction and chunking
        timings["extract_chunk_s"] += time.perf_counter() - t0
        if batch is None:
            break

        t0 = time.perf_counter()
        vectors = embedder.embed_texts([c["text"] for c in batch], batch_size)
        timings["embed_s"] += time.perf_counter() - t0

        t0 = time.perf_counter()
        upsert_chunks(client, batch, vectors, doc_id, user_id)
        timings["upsert_s"] += time.perf_counter() - t0
        total += len(batch)

    return {
        "doc_id": doc_id,
        "pages": stats["pages"],
        "total_pages": total_pages,
        "chunks": total,
        "weak_pages": stats["weak_pages"],
        "seconds": round(time.perf_counter() - started, 2),
        "timings": {k: round(v, 2) for k, v in timings.items()},
    }
