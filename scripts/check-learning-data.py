"""Read only. Compare content fingerprints of the child's database collections and private learning media."""
from pathlib import Path
from urllib.parse import unquote
import argparse
import hashlib
import json
import sqlite3
import re
from time import perf_counter
from urllib.request import build_opener, ProxyHandler

parser=argparse.ArgumentParser()
parser.add_argument("output",type=Path)
parser.add_argument("--compare",type=Path)
parser.add_argument("--desktop",action="store_true",help="核对桌面服务、构建和本机首次学习响应")
args=parser.parse_args()
root=Path(__file__).resolve().parents[1]
data=root/"data"
with sqlite3.connect((data/"playroom.sqlite").as_uri()+"?mode=ro",uri=True) as db:
    state=json.loads(db.execute("SELECT body FROM documents WHERE id=1").fetchone()[0])
def digest(value):
    return hashlib.sha256(json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(",",":")).encode()).hexdigest()
def files(paths):
    hashes=[]
    for path in sorted(set(paths)):
        if path.is_file():
            with path.open("rb") as stream: hashes.append((str(path.relative_to(root)),hashlib.file_digest(stream,"sha256").hexdigest()))
        else: hashes.append((str(path.relative_to(root)),None))
    return {"count":len(hashes),"missing":sum(v is None for _,v in hashes),"sha256":digest(hashes)}
collections=["profile","settings","words","packs","sessions","attempts","assessmentAttempts","assessments",
             "assessmentProgress","studyReceipts","companionRewards","activeLearningSessionId","sentenceStudies",
             "progress","practiceRecordings","dailyLearningChoice","animationWatch","learningTaskPolicy"]
signatures={name: digest(state.get(name)) for name in collections}
images=[]
for w in state["words"]:
    url=unquote(w.get("imageUrl",""))
    if w.get("assetStatus")!="approved":continue
    if url.startswith("/assets/"): images.append(root/"public"/url.lstrip("/"))
    elif url.startswith("/media/images/"):images.append(data/"images"/url.removeprefix("/media/images/"))
roots=["assessment-recordings","practice-recordings","speech"]
media={name:files(p for p in (data/name).rglob("*") if p.is_file()) for name in roots}
report={"database":signatures,"approvedImages":files(images),"media":media}
outdir=(root/"artifacts"/"approved-learning-quality").resolve()
outdir.mkdir(parents=True,exist_ok=True)
dest=args.output.resolve()
if dest.parent!=outdir or dest.suffix!=".json":raise SystemExit("摘要请保存在工程验收目录内。")
if args.compare and dest==args.compare.resolve():raise SystemExit("请选择另一个对比文件名。")
dest.write_text(json.dumps(report,indent=2),encoding="utf8")
print("数据库分组",len(signatures),"批准词图",report["approvedImages"]["count"],"录音、教学缓存文件数",[(k,v["count"]) for k,v in media.items()])
if args.compare:
    previous=json.loads(args.compare.read_text(encoding="utf8"))
    changed=[k for k in report["database"] if report["database"][k]!=previous.get("database",{}).get(k)]
    if changed or report["media"]!=previous["media"] or report["approvedImages"]!=previous["approvedImages"]:
        raise SystemExit("两次读取之间有变化。数据库组 "+",".join(changed))
    print("学习档案与素材内容指纹一致。")

if args.desktop:
    opener=build_opener(ProxyHandler({}))
    def get(route):
        with opener.open("http://127.0.0.1:8787"+route,timeout=30) as response:
            return response.read()
    health=json.loads(get("/api/health"))
    if not health.get("ok") or health.get("app")!="little-word-playroom":raise RuntimeError("正式服务未就绪")
    urls=re.findall(r'(?:src|href)="(/assets/[a-zA-Z0-9_./-]+\.(?:js|css))"',get("/").decode())
    if len(urls)<2 or any(get(url)!=(root/"dist"/url.lstrip("/")).read_bytes() for url in urls):
        raise RuntimeError("桌面资源与当前构建不符")
    timings=[]
    for _ in range(6):
        start=perf_counter()
        profile=json.loads(get("/api/state?view=learning"))
        timings.append(round((perf_counter()-start)*1000,2))
        if not profile.get("words") or profile.get("learningMode")!="child":raise RuntimeError("学习档案未就绪")
    (outdir/"desktop.json").write_text(json.dumps({"readyMs":timings,"assets":len(urls)}),encoding="utf8")
    print("正式服务与构建一致，桌面学习档案耗时 ms",timings)
