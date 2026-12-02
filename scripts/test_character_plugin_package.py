"""Verify resource separation and byte-preserving plugin packaging."""
import json
import sys
import zipfile
from pathlib import Path

from make_hot_zip import TEXT_NAMES, TEXT_SUFFIXES

root = Path(__file__).resolve().parent.parent
package = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "build/hot-generated.zip"
prefix = "opt/dsh/android/recommended/dha-floating-character/"
source = root / "payload/opt/dsh/android/ball-web/reference"
with zipfile.ZipFile(package) as archive:
    names = archive.namelist()
    assert "opt/dsh/android/ball-web/builtin-portrait.png" in names
    assert not any(name.startswith("opt/dsh/android/ball-web/reference/") for name in names)
    manifest = json.loads(archive.read(prefix + "manifest.json"))
    assert manifest["id"] == "dha-floating-character"
    assert manifest["type"] == "dha-character" and manifest["apiVersion"] == 1
    assert prefix + manifest["entry"] in names
    assert prefix + manifest["notice"] in names
    count = 0
    for file in source.rglob("*"):
        if not file.is_file():
            continue
        expected = file.read_bytes()
        if file.suffix.lower() in TEXT_SUFFIXES or file.name in TEXT_NAMES:
            expected = expected.replace(b"\r\n", b"\n")
        actual = archive.read(prefix + "reference/" + file.relative_to(source).as_posix())
        assert actual == expected, file
        count += 1
    print(f"PASS: {count} unchanged character resources; separate plugin manifest; zero core character resources")
