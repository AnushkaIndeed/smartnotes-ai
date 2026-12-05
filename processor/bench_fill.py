"""Add (or remove) random noise vectors owned by another user, to test search speed in a bigger collection.

    python bench_fill.py --count 20000
    python bench_fill.py --delete
"""
import argparse
import uuid

import numpy as np
from qdrant_client import models

from settings import COLLECTION
from vectorstore import get_client

NOISE_USER = "noise-user"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--count", type=int, default=0)
    parser.add_argument("--delete", action="store_true")
    args = parser.parse_args()
    client = get_client()

    if args.delete:
        client.delete(
            collection_name=COLLECTION,
            points_selector=models.FilterSelector(filter=models.Filter(must=[
                models.FieldCondition(key="user_id", match=models.MatchValue(value=NOISE_USER))
            ])),
            wait=True,
        )
        print("noise vectors removed")
        return

    dim = client.get_collection(COLLECTION).config.params.vectors.size
    rng = np.random.default_rng()
    done = 0
    while done < args.count:
        n = min(1000, args.count - done)
        vecs = rng.standard_normal((n, dim)).astype("float32")
        vecs /= np.linalg.norm(vecs, axis=1, keepdims=True)
        points = [
            models.PointStruct(
                id=str(uuid.uuid4()),
                vector=v.tolist(),
                payload={"user_id": NOISE_USER, "doc_id": f"noise-{(done + i) // 500}", "page": 1,
                         "chunk_index": i, "chunk_id": f"noise:{done + i}", "text": "noise"},
            )
            for i, v in enumerate(vecs)
        ]
        client.upsert(collection_name=COLLECTION, points=points, wait=True)
        done += n
        print(f"{done} / {args.count}", end="\r")
    total = client.count(collection_name=COLLECTION, exact=True).count
    print(f"\nadded {done} noise vectors; the collection now holds {total} points")


if __name__ == "__main__":
    main()