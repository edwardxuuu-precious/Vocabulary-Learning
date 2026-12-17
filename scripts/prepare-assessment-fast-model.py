"""Install the pinned English fast pass beside the existing private local recognition runtime."""
from pathlib import Path
import hashlib
import os
import tempfile
import urllib.request

revision = "0d3d19a32d3338f10357c0889762bd8d64bbdeba"
base = "https://huggingface.co/Systran/faster-whisper-tiny.en/resolve/" + revision + "/"
dest = Path(os.environ["LOCALAPPDATA"], "WordPlayroom", "speech-models", "assessment", "model-tiny.en")
files = {"model.bin": 75537502, "tokenizer.json": 2128466, "vocabulary.txt": 422309, "config.json": 2317}
digest = "1a5afae06a4db91c975c9a9d78be5cc110ee4ea022ad57d55492e4550e936b2a"
git_blobs = {"config.json": "4065bb3bed375b176d5465be117d2d202e210434",
             "tokenizer.json": "15d7bdf9ba25718ca2504eec6a8f02bc55af0a6a",
             "vocabulary.txt": "ee695b8d3e3c10d488304e04468efec4ca27554a"}
def verified(path, name):
    if not path.is_file() or path.stat().st_size != files[name]:
        return False
    with path.open("rb") as stream:
        if name == "model.bin":
            return hashlib.file_digest(stream, "sha256").hexdigest() == digest
        data = stream.read()
    return hashlib.sha1(b"blob " + str(len(data)).encode() + bytes(1) + data).hexdigest() == git_blobs[name]

dest.mkdir(parents=True, exist_ok=True)
for name, size in files.items():
    path = dest / name
    if verified(path, name):
        continue
    with tempfile.NamedTemporaryFile(dir=dest, delete=False) as tmp:
        staged = Path(tmp.name)
    try:
        with urllib.request.urlopen(base + name + "?download=true", timeout=60) as stream, staged.open("wb") as output:
            while piece := stream.read(1024 * 1024):
                output.write(piece)
        if not verified(staged, name):
            raise ValueError("本机模型校验失败")
        staged.replace(path)
    finally:
        staged.unlink(missing_ok=True)
print("本机英文快速识别模型已校验。")
