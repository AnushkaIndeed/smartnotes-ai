"""Measure /search latency over HTTP.

    python bench_search.py --doc-id real1 --user-id user-a -n 100 --label idle
"""
import argparse
import itertools
import json
import os
import time
from pathlib import Path

import httpx

from metrics import percentile


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--doc-id", required=True)
    parser.add_argument("--user-id", required=True)
    parser.add_argument("--url", default="http://localhost:8001")
    parser.add_argument("--questions", default="eval/questions.json")
    parser.add_argument("-n", type=int, default=100)
    parser.add_argument("--label", default="")
    args = parser.parse_args()

    questions = [q["question"] for q in json.loads(Path(args.questions).read_text(encoding="utf-8"))]
    headers = {"X-Internal-Key": os.environ["PROCESSOR_API_KEY"]} if os.getenv("PROCESSOR_API_KEY") else {}

    def body(q):
        return {"question": q, "user_id": args.user_id, "doc_ids": [args.doc_id], "top_k": 5}

    total_ms, embed_ms, search_ms = [], [], []
    with httpx.Client(timeout=120, headers=headers) as http:
        for q in itertools.islice(itertools.cycle(questions), 5):  # warm-up, discarded
            http.post(f"{args.url}/search", json=body(q)).raise_for_status()
        for q in itertools.islice(itertools.cycle(questions), args.n):
            t0 = time.perf_counter()
            r = http.post(f"{args.url}/search", json=body(q))
            elapsed = (time.perf_counter() - t0) * 1000
            r.raise_for_status()
            data = r.json()
            total_ms.append(elapsed)
            embed_ms.append(data["embed_ms"])
            search_ms.append(data["search_ms"])

    print(f"\nSearch latency, {args.n} requests {('(' + args.label + ')') if args.label else ''}")
    print("| Part | p50 ms | p95 ms | max ms |")
    print("|---|---|---|---|")
    for name, values in [("whole request", total_ms), ("embed the question", embed_ms), ("Qdrant search", search_ms)]:
        print(f"| {name} | {percentile(values, 50):.0f} | {percentile(values, 95):.0f} | {max(values):.0f} |")


if __name__ == "__main__":
    main()