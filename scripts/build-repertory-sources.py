"""Build PHC's searchable historical source text from pinned public scans."""

import concurrent.futures
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "public" / "assets"
CATALOG = ASSETS / "repertory-sources.json"
OUTPUT = ASSETS / "repertory-text"
CACHE = Path(os.environ.get("PHC_REPERTORY_SOURCE_CACHE", ROOT / ".cache" / "phc-repertory"))
ARCHIVE_OBJECT = re.compile(r"_(\d+)\.djvu$")


def download(volume):
    cache_file = CACHE / volume["input"]
    digest = volume["sha256"]
    with tempfile.NamedTemporaryFile(dir=CACHE, delete=False) as temporary:
        temporary_path = Path(temporary.name)
    try:
        if cache_file.exists() and checksum(cache_file) == digest:
            return cache_file
        for url in volume["ocr"]:
            result = subprocess.run(
                ["curl", "--fail", "--silent", "--show-error", "--location",
                 "--connect-timeout", "10", "--max-time", "90", "--retry", "1",
                 "--max-filesize", "100000000", "--output", str(temporary_path), url],
                check=False,
            )
            if result.returncode == 0 and checksum(temporary_path) == digest:
                temporary_path.replace(cache_file)
                return cache_file
        raise ValueError(f"OCR download failed or did not match the pinned scan for {volume['id']}")
    finally:
        temporary_path.unlink(missing_ok=True)


def checksum(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def archive_pages(path, volume):
    start, end = volume["leafRange"]
    pages = []
    last_leaf = -1
    page = -1
    printed_offset = volume.get("printedOffset")
    for _, item in ET.iterparse(path, events=("end",)):
        if item.tag != "OBJECT":
            continue
        match = ARCHIVE_OBJECT.search(item.get("usemap", ""))
        if not match:
            raise ValueError(f"Missing scan leaf in {path.name}")
        leaf = int(match[1]) - 1
        if leaf <= last_leaf:
            raise ValueError(f"Out-of-order scan leaf in {path.name}")
        last_leaf = leaf
        page += 1
        if start <= page <= end:
            content = " ".join(" ".join(word.text.split()) for word in item.iter("WORD") if word.text)
            if content:
                printed = None if printed_offset is None else page + printed_offset
                pages.append([page, printed, content])
        item.clear()
    if not pages or page < end or printed_offset is not None and (pages[0][0] != start or pages[-1][0] != end):
        raise ValueError(f"The expected repertory pages are missing in {path.name}")
    return pages


def build(assignment):
    volume, destination = assignment
    path = download(volume)
    if "leafRange" in volume:
        pages = archive_pages(path, volume)
    else:
        passage = " ".join(path.read_text(encoding="utf-8").split())
        if not passage:
            raise ValueError(f"Missing volume text in {path.name}")
        pages = [[None, None, passage]]
    data = json.dumps(pages, ensure_ascii=False, separators=(",", ":")).encode()
    (destination / f"{volume['id']}.json.gz").write_bytes(gzip.compress(data, compresslevel=6, mtime=0))
    print(f"Repertory source ready: {volume['id']} ({len(pages)} text blocks)", flush=True)


def main():
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    volumes = [volume for source in catalog for volume in source["volumes"]]
    CACHE.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ASSETS) as temporary:
        working = Path(temporary)
        with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
            list(pool.map(build, ((volume, working) for volume in volumes)))
        OUTPUT.mkdir(exist_ok=True)
        for generated in working.iterdir():
            shutil.move(generated, OUTPUT / generated.name)


if __name__ == "__main__":
    main()
