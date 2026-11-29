import argparse
import hashlib
import shutil
import tempfile
import urllib.request
import zipfile
from pathlib import Path

ESPEAK = "https://huggingface.co/facebook/wav2vec2-lv-60-espeak-cv-ft/resolve/ae45363bf3413b374fecd9dc8bc1df0e24c3b7f4"
CHARSIU = "https://huggingface.co/charsiu/en_w2v2_fc_10ms/resolve/e9bf8dd314313fc57f6e4d0b5425bde4bbeac80f"
ENGLISH_VOCABULARY = "https://raw.githubusercontent.com/lingjzhu/charsiu/13a69f2a22ca0c0962b75cc693399b0ae23a12c9/local/vocab.json"
OPENPRONOUNCE = "https://huggingface.co/OpenPronounce/wav2vec2-base-phones-en/resolve/2e12ec2f203c8bf6019647add921482fa593da21"
PASKETTI = "https://huggingface.co/drivendata/pasketti-phonetic/resolve/675dfe392a2af7050f1374eeab4458cb1f003b3e"
ESPEAK_FILES = {
    "config.json": (f"{ESPEAK}/config.json", "4609fb49b7e1d28aecb2840da1926c40bd915bc6f1120a940afacf7159bbfb13"),
    "vocab.json": (f"{ESPEAK}/vocab.json", "d732ab2456c0c017930001dc9af0b41b3b93d25b2eb9740bf9d925508d7d87d0"),
    "pytorch_model.bin": (f"{ESPEAK}/pytorch_model.bin", "3173bde9e9ce490fa0f989e413c42f25bc1820c020adc1e6b9b87025b3cfcc5e"),
}
CHARSIU_FILES = {
    "config.json": (f"{CHARSIU}/config.json", "7406aa4f917267640865688aa62f2337664a3abb9a49a2f204d932b53aeb6cb7"),
    "vocab.json": (ENGLISH_VOCABULARY, "781514e251e9615ea4a05bbf3760ffcf8ec2ebe67355f411177ea64b0602d897"),
    "pytorch_model.bin": (f"{CHARSIU}/pytorch_model.bin", "6dc8a18422db7c22e951d5f72dc2afc267b942eb0b8459ac6dcc0cf412536de1"),
}
BLACK_REVIEW_FILES = {
    "vocab.json": (f"{OPENPRONOUNCE}/vocab.json", "d732ab2456c0c017930001dc9af0b41b3b93d25b2eb9740bf9d925508d7d87d0"),
    "model_int8.onnx": (f"{OPENPRONOUNCE}/onnx/model_int8.onnx", "52103da71501481a503681ac90c6d6fcf01e08bfeeb14d155998cbf7dc6ea811"),
}
PASKETTI_FILES = {
    name: (f"{PASKETTI}/{name}", digest) for name, digest in {
        "config.json": "114f306a615f712917901943e05e1d3d7fa3ee7ae02afbfdaa8387f4f8f585d0",
        "preprocessor_config.json": "ffc72f475cd79680d5d659fbaefc691cdbcee5c9703a15faf708a5e91452a8d8",
        "special_tokens_map.json": "0d5d46448e6efaf71ac69f44931afd31718cc11f636abace7994a7b593bc52ed",
        "tokenizer_config.json": "65b5d6482500a3d90b0c47466a96744ca0bba692e5908eb2716fb22c6b76ea2d",
        "vocab.json": "b76a3e7ab86c23d775654145209a5175dcd03a4a12aa1cfb4d1d354723b2d635",
        "model.safetensors": "5b3eb5a1b7e03e25dc816ae891f18eeffa239d715a5868010b07973a077b5134",
    }.items()
}
CMU_DICTIONARY_FILES = {
    "cmudict.dict.gz": "1ee4489c70758b8c4f65c2b63aa294c7b20da7ffc7b91027d52913ba343dfc95",
    "cmudict.LICENSE": "bd4ce8e44170a5f9f481310ca85c51de3c4f851a65e679b40e603b143bd3542a",
}


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def prepare(folder, files):
    folder.mkdir(parents=True, exist_ok=True)
    for name, (url, expected) in files.items():
        destination = folder / name
        if destination.is_file() and digest(destination) == expected:
            print(name, "verified", flush=True)
            continue
        with tempfile.NamedTemporaryFile(dir=folder, prefix=name + ".", suffix=".part", delete=False) as file:
            temporary = Path(file.name)
        try:
            with urllib.request.urlopen(url + ("?download=true" if name.endswith((".bin", ".onnx", ".safetensors")) else ""), timeout=60) as response, temporary.open("wb") as file:
                shutil.copyfileobj(response, file, length=1024 * 1024)
            if digest(temporary) != expected:
                raise ValueError(f"Checksum mismatch for {name}")
            temporary.replace(destination)
        finally:
            temporary.unlink(missing_ok=True)
        print(name, "verified", flush=True)


def prepare_pasketti(runtime):
    prepare(runtime / "model", PASKETTI_FILES)
    if all((runtime / name).is_file() and digest(runtime / name) == expected
           for name, expected in CMU_DICTIONARY_FILES.items()):
        return
    # Retrieve only the fixed CMUdict data and its license. The preview does not load the wheel's code.
    with tempfile.TemporaryDirectory(dir=runtime) as directory:
        staging = Path(directory)
        prepare(staging, {"dictionary-source.whl": (
            "https://files.pythonhosted.org/packages/47/97/e9208de1736f59fdc8d8b6dfed27c0e21c69f09f28492464f6b9c02a46ca/openpronounce-1.1.0-py3-none-any.whl",
            "10eb00eeb94a3f0050619414f6bfc9160205f8bee83013ace723719ff830dd80",
        )})
        with zipfile.ZipFile(staging / "dictionary-source.whl") as archive:
            for name, expected in CMU_DICTIONARY_FILES.items():
                data = archive.read("openpronounce/data/" + name)
                if hashlib.sha256(data).hexdigest() != expected:
                    raise ValueError(f"Checksum mismatch for {name}")
                temporary = staging / name
                temporary.write_bytes(data)
                temporary.replace(runtime / name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("runtime", type=Path)
    parser.add_argument("--pasketti", action="store_true")
    args = parser.parse_args()
    if args.pasketti:
        prepare_pasketti(args.runtime)
    else:
        prepare(args.runtime / "wav2vec-espeak", ESPEAK_FILES)
        prepare(args.runtime / "charsiu", CHARSIU_FILES)
        prepare(args.runtime / "english-phones", BLACK_REVIEW_FILES)
