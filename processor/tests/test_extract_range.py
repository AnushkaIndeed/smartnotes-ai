import pymupdf
import pytest

from extract import count_pages, iter_pages


def make_pdf(path, pages):
    doc = pymupdf.open()
    for i in range(1, pages + 1):
        doc.new_page().insert_text((72, 72), f"Page {i} " + "word " * 20)
    doc.save(str(path))
    doc.close()
    return path


def test_count_pages(tmp_path):
    assert count_pages(make_pdf(tmp_path / "a.pdf", 7)) == 7


def test_iter_pages_defaults_to_all_pages(tmp_path):
    pdf = make_pdf(tmp_path / "a.pdf", 5)
    assert [r["page"] for r in iter_pages(pdf)] == [1, 2, 3, 4, 5]


def test_range_is_inclusive_and_keeps_real_page_numbers(tmp_path):
    pdf = make_pdf(tmp_path / "a.pdf", 10)
    pages = list(iter_pages(pdf, 4, 6))
    assert [r["page"] for r in pages] == [4, 5, 6]
    assert "Page 4" in pages[0]["text"]


def test_end_is_clamped_to_the_last_page(tmp_path):
    pdf = make_pdf(tmp_path / "a.pdf", 5)
    assert [r["page"] for r in iter_pages(pdf, 4, 99)] == [4, 5]


def test_start_beyond_the_end_raises(tmp_path):
    pdf = make_pdf(tmp_path / "a.pdf", 3)
    with pytest.raises(ValueError):
        list(iter_pages(pdf, 10, 12))


def test_batches_cover_every_page_exactly_once(tmp_path):
    pdf = make_pdf(tmp_path / "a.pdf", 23)
    seen = []
    for start in range(1, 24, 10):
        seen += [r["page"] for r in iter_pages(pdf, start, start + 9)]
    assert seen == list(range(1, 24))