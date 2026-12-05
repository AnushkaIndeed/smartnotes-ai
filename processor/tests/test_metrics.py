import pytest

from metrics import current_rss_mb, peak_rss_mb, percentile


def test_memory_readings_are_positive():
    assert current_rss_mb() > 0
    assert peak_rss_mb() > 0


def test_percentile_nearest_rank():
    values = list(range(1, 101))
    assert percentile(values, 50) == 50
    assert percentile(values, 95) == 95
    assert percentile(values, 100) == 100


def test_percentile_small_samples():
    assert percentile([7], 95) == 7
    assert percentile([3, 1, 2], 50) == 2


def test_percentile_of_nothing_raises():
    with pytest.raises(ValueError):
        percentile([], 50)