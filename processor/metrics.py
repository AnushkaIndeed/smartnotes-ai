import math
import resource
import sys

import psutil


def current_rss_mb() -> float:
    return round(psutil.Process().memory_info().rss / (1024 * 1024), 1)


def peak_rss_mb() -> float:
    """High-water mark of this process's memory since it started. It never goes down."""
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    divisor = 1024 * 1024 if sys.platform == "darwin" else 1024  # macOS reports bytes, Linux kilobytes
    return round(peak / divisor, 1)


def percentile(values, p):
    """Nearest-rank percentile: the smallest value that at least p% of the values do not exceed."""
    if not values:
        raise ValueError("no values")
    ordered = sorted(values)
    rank = max(1, math.ceil(p / 100 * len(ordered)))
    return ordered[min(rank, len(ordered)) - 1]