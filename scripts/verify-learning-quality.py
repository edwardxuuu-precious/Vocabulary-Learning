"""Drive the normal Vite build on a disposable server. Real browser audio capture, synthetic audio/ASR."""
import argparse
import hashlib
import json
import os
import re
import subprocess
from time import perf_counter
from pathlib import Path
from urllib.request import Request, build_opener, ProxyHandler
local_open = build_opener(ProxyHandler({})).open
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("--browser-executable")
parser.add_argument("--dist", type=Path, help="验证指定的本机构建，保留已安装的桌面版")
parser.add_argument("--repeats", type=int, default=3)
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
bundle = {}
if args.dist:
    # Use only the entry and its exact hashed assets. API calls still go to the disposable server.
    index = args.dist.resolve(strict=True) / "index.html"
    bundle["/"] = index
    for name in re.findall(r'["\'](/assets/index-[\w-]+\.(?:js|css))["\']', index.read_text(encoding="utf8")):
        bundle[name] = (index.parent / name[1:]).resolve(strict=True)
    if len(bundle) < 3:
        parser.error("没有找到完整的页面、脚本和样式")
out = root / "artifacts" / "approved-learning-quality"
out.mkdir(parents=True, exist_ok=True)
proc = subprocess.Popen(["node", "--import", "tsx", "scripts/learning-quality-fixture.ts"], cwd=root,
                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=None, text=True, encoding="utf8")
def port():
    for line in proc.stdout:
        if line.startswith("QUALITY_PORT="):
            return int(line.partition("=")[2])
    raise RuntimeError("隔离服务未能启动")
cases, samples, unhandled, timings = [], [], [], []
def response_time(group,width,name,started):
    timings.append(dict(group=group,width=width,case=name,ms=round((perf_counter()-started)*1000,2)))
completed=False
def check(group, width, name, passed):
    cases.append(dict(group=group, width=width, case=name, passed=bool(passed)))
    if not passed:
        raise AssertionError((width, name))
def layout(page, width, name, group=8):
    check(group,width,name,page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
try:
    origin = f"http://127.0.0.1:{port()}"
    with sync_playwright() as pw:
        paths = [args.browser_executable, "C:/Program Files/Google/Chrome/Application/chrome.exe",
                 "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"]
        executable = next((p for p in paths if p and Path(p).is_file()), None)
        browser = pw.chromium.launch(executable_path=executable, headless=True,
                    args=["--autoplay-policy=no-user-gesture-required", "--mute-audio"])
        for width in [1280,390,320]:
            for run in range(args.repeats):
                muted = run == 1
                rid = json.load(local_open(Request(origin+"/__quality/round?mute="+str(int(muted)),data=b"")))["id"]
                ctx = browser.new_context(viewport={"width":width,"height":850},reduced_motion="reduce")
                page = ctx.new_page()
                page.set_default_timeout(8500)
                page.on("pageerror",lambda err:unhandled.append(str(err)))
                # The browser exercises its own audio graph and PCM encoder, without opening a household microphone.
                page.add_init_script("""navigator.mediaDevices.getUserMedia=async()=>{
                  window.micCount=(window.micCount||0)+1;const ctx=new AudioContext(); await ctx.resume();
                  const osc=ctx.createOscillator(),dest=ctx.createMediaStreamDestination();osc.connect(dest);osc.start();
                  for(const track of dest.stream.getTracks()){const end=track.stop.bind(track);track.stop=()=>{end();osc.stop();void ctx.close()}}
                  return dest.stream;};
                  window.saved=[];window.readyTimes=[];const original=window.fetch;
                  window.fetch=async(...args)=>{const r=await original(...args);
                    if(String(args[0]).includes('/recordings?')&&r.ok)window.saved.push(performance.now());return r;};
                  new MutationObserver(()=>{let n=window.saved.length;if(n>window.readyTimes.length){
                    const button=[...document.querySelectorAll('button')].find(b=>!b.disabled&&b.offsetHeight&&
                    (b.closest('.answer-pronunciation')&&b.textContent.includes('下一题')||
                    (!document.querySelector('.answer-pronunciation')&&b.closest('.quest-instruction,.quest-instruction-actions'))));
                    if(button)window.readyTimes.push(performance.now()-window.saved[n-1]);}}).observe(document,{subtree:true,childList:true,attributes:true});""")
                errors = []; blobs = []; fail_once = width==390 and run==0
                def uploads(route):
                    blobs.append(hashlib.sha256(route.request.post_data_buffer).hexdigest())
                    if fail_once and len(blobs)==1:
                        route.fulfill(status=503,content_type="application/json",body='{"error":"隔离重试"}')
                    else:
                        route.continue_()
                page.route("**/recordings?*", uploads)
                voices=[]
                fail_demo=(width==320 and run==2)
                demo_faults=[]
                def tts(route):
                    body=route.request.post_data_json
                    voices.append(body)
                    if fail_demo and body.get("locale")=="en-US" and not demo_faults:
                        demo_faults.append(body["text"]);route.fulfill(status=503,json={"error":"示范不可用"})
                    else:route.fulfill(json={"mode":"api","audioUrl":"/__quality/tone.wav"})
                page.route("**/api/speech/tts", tts)
                for url,asset in bundle.items():
                    page.route(origin + url, lambda route, request, path=asset: route.fulfill(path=path))
                page.goto(origin+"/#learn",wait_until="domcontentloaded")
                start=page.get_by_role("button",name=re.compile("开始新一组")).first
                start.wait_for();layout(page,width,"新组入口",1)
                started=perf_counter();start.click()
                stage=page.locator(".stage-books button:not([disabled])").first
                stage.wait_for();response_time(1,width,"进入阶段词表",started)
                layout(page,width,"阶段词表",1)
                cover=stage.locator('.album-portrait img').get_attribute("src")
                check(1,width,"词表封面有独立的插画区",stage.evaluate("""el=>{
                    const art=el.querySelector('.album-portrait img').getBoundingClientRect();
                    const title=el.querySelector('.stage-name').getBoundingClientRect();
                    return art.width>0 && art.left>=title.right-1 && art.right<=el.getBoundingClientRect().right+1;
                }"""))
                progress_button=page.locator(".pack-progress> .lesson-counts button:enabled").first
                progress_button.click()
                gallery=page.locator(".pack-progress dialog[open]")
                cards=gallery.locator(".lesson-tile")
                word=gallery.locator(".lesson-spotlight strong")
                cards.first.wait_for()
                check(1,width,"词表与图册沿用同一角色",gallery.locator(".album-portrait img").get_attribute("src")==cover)
                check(1,width,"每页至多四词，不重复铺开详情",1<=cards.count()<=4 and word.count()==0)
                check(1,width,"图册占满窗口，封面角色完整显示",gallery.evaluate("""el=>{
                    const portrait=el.querySelector('.album-portrait img').getBoundingClientRect();
                    const sheet=el.querySelector('.album-sheet').getBoundingClientRect();
                    return el.clientWidth===innerWidth && el.clientHeight===innerHeight &&
                        portrait.height>0 && portrait.top>=0 && portrait.bottom<=sheet.top;
                }"""))
                columns=4 if width==1280 else 2
                rows=cards.evaluate_all("list=>new Set(list.map(el=>el.offsetTop)).size")
                check(1,width,"横屏每行四词，窄屏每行两词",rows==(cards.count()+columns-1)//columns)
                check(1,width,"词图浏览无横溢",gallery.locator(".album-scroll").evaluate("el=>el.scrollWidth<=el.clientWidth"))
                first_page=cards.all_text_contents()
                next_page=gallery.get_by_role("button",name="下一页")
                if next_page.count():
                    next_page.click()
                    check(1,width,"翻页显示新词",cards.all_text_contents()!=first_page)
                    second_page=cards.all_text_contents()
                    cards.first.focus()
                    page.keyboard.press("ArrowLeft")
                    check(1,width,"方向键回到图册首页",cards.all_text_contents()==first_page)
                    page.keyboard.press("ArrowRight")
                    check(1,width,"词卡切换后仍可连续用方向键翻页",cards.all_text_contents()==second_page)
                selected=cards.last.locator("strong").inner_text()
                cards.last.click()
                check(1,width,"详情只显示选中的单词",cards.count()==0 and word.count()==1 and word.inner_text()==selected)
                check(1,width,"词表明细无横溢",gallery.locator(".album-scroll").evaluate("el=>el.scrollWidth<=el.clientWidth"))
                page.keyboard.press("Escape")
                cards.last.wait_for()
                check(1,width,"返回图册保留页码和焦点",cards.last.locator("strong").inner_text()==selected and
                      cards.last.evaluate("el=>el===document.activeElement"))
                page.keyboard.press("Escape")
                gallery.wait_for(state="detached")
                check(1,width,"关闭进度回到原词表",progress_button.evaluate("el=>el===document.activeElement"))
                started=perf_counter();stage.click()
                amount=page.locator("#group-quantity");amount.wait_for();response_time(1,width,"进入词量和换词",started)
                amount.select_option("1")
                change=page.locator(".today-word-list button").first
                if not change.count(): change=page.get_by_role("button",name=re.compile("换掉|替换|换一个")).first
                change.click()
                replacement=page.locator("dialog.word-replace-dialog[open]")
                replacement.wait_for()
                check(1,width,"换词在独立弹窗内显示词图",replacement.locator("li img").count()>0)
                page.keyboard.press("Escape")
                replacement.wait_for(state="detached")
                page.wait_for_function("()=>document.activeElement?.getAttribute('aria-haspopup')==='dialog'")
                check(1,width,"取消换词回到原按钮",change.evaluate("el=>el===document.activeElement"))
                change.click()
                choices=page.get_by_role("button",name=re.compile("^换成 "))
                check(1,width,"词表有局部替换候选",choices.count()>0)
                choices.first.click();layout(page,width,"换词后任务预览",1)
                page.goto(origin+"/#challenge/"+rid,wait_until="domcontentloaded")
                # A fragment change within one app does not remount React; reload the normal bookmarked entry.
                started=perf_counter()
                page.reload(wait_until="domcontentloaded")
                page.get_by_role("button",name="开始答题").wait_for()
                response_time(8,width,"打开测试至可开始",started)
                def guide():
                    skip=page.get_by_role("button",name="开始答题")
                    skip.wait_for()
                    check(3,width,"题型切换可直接开始",skip.bounding_box()["height"]>=48)
                    layout(page,width,"切换说明无横溢")
                    skip.focus();started=perf_counter();page.keyboard.press("Enter")
                    page.locator(".quest-question-body, .quest-meaning-options, .quest-picture-choices").first.wait_for()
                    response_time(3,width,"跳过说明至题面",started)
                def record(fail=False):
                    mic=page.get_by_role("button",name=re.compile("录下(英文单词|空格里的词)"))
                    mic.wait_for();layout(page,width,"录音题面无横溢")
                    check(3,width,"录音按钮尺寸",mic.bounding_box()["height"]>=48)
                    mic.click();done=page.get_by_role("button",name="说好了");done.wait_for()
                    if width==390 and run==3 and len(blobs)==2:
                        page.wait_for_timeout(3400)
                        check(4,width,"上一题的判定晚到时本题仍在录音",done.is_visible())
                    page.wait_for_timeout(600);done.click()
                    if fail:
                        again=page.get_by_role("button",name="重试保存");again.wait_for()
                        before=page.evaluate("window.micCount");again.click()
                        page.wait_for_function("window.saved.length>0")
                        check(4,width,"重试原音一致且麦克风未重开",blobs[0]==blobs[1] and before==page.evaluate("window.micCount"))
                    if not muted:
                        next_button=page.locator(".answer-pronunciation").get_by_role("button",name=re.compile("下一题"))
                        next_button.wait_for()
                        check(4,width,"示范使用当前词的批准词图",page.locator(".answer-pronunciation img").count()==1)
                        check(4,width,"随时能进入下一题",next_button.is_enabled())
                        layout(page,width,"示范无横溢")
                        if fail_demo and len(blobs)==1:
                            page.get_by_text("示范暂时没播出来。").wait_for()
                            check(4,width,"教学音失败仍能继续",next_button.is_enabled())
                        if width==1280 and run==2 and len(blobs)==1:
                            page.get_by_role("button",name="休息一下").click()
                            page.get_by_role("button",name="继续挑战").click()
                            page.get_by_text("示范已暂停。").wait_for()
                            check(4,width,"休息回来由孩子决定是否重听",next_button.is_enabled())
                        next_button.focus();page.keyboard.press("Enter")
                guide()
                check(3,width,"语境填空说明动作",page.get_by_role("button",name="录下空格里的词").is_visible())
                record(fail_once)
                guide();record();record()
                guide()
                options=page.locator(".quest-meaning-options button")
                check(3,width,"英译中是中文文字选项",options.count()>=2 and options.locator("img").count()==0)
                options.first.click()
                guide()
                pics=page.locator(".quest-picture-choices button")
                pics.first.wait_for()
                layout(page,width,"图片选项无横溢",3);pics.first.click()
                submit=page.get_by_role("button",name="提交测试");submit.wait_for()
                layout(page,width,"检查回答无横溢",6);started=perf_counter();submit.click()
                page.get_by_text("本轮测试结果",exact=True).first.wait_for()
                response_time(6,width,"提交至成绩页",started)
                summary=page.locator("summary").filter(has_text="查看每题结果")
                summary.first.wait_for(timeout=35000)
                check(6,width,"结果主操作在首屏",page.locator(".quest-result .ui-result-banner .ui-primary").evaluate(
                    "el => {const b=el.getBoundingClientRect();return b.top>=0 && b.bottom<=innerHeight && b.width>0}"))
                summary.first.click()
                check(6,width,"结果明细可以展开",page.locator(".quest-system-details[open]").count()>0)
                layout(page,width,"展开结果无横溢",6)
                stages=page.locator(".result-stage-switch button")
                check(6,width,"可选择四个关卡",stages.count()==4)
                for stage_button in stages.all():
                    stage_button.click()
                    check(6,width,"只显示选中关卡",stage_button.get_attribute("aria-pressed")=="true" and
                          page.locator(".result-breakdown .quest-answer-group").count()==1)
                    details=page.locator(".result-breakdown .quest-recognition-detail>summary")
                    if details.count():
                        details.first.click()
                        layout(page,width,"识别说明无横溢",6)
                        if details.count()>1:
                            details.last.click()
                            check(6,width,"只展开当前口答的识别详情",page.locator(".quest-recognition-detail[open]").count()==1)
                check(4,width,"三题只录三次",page.evaluate("window.micCount")==3)
                check(4,width,"静音设置和词音来源",not any(x.get("teachingWord") for x in voices) if muted else
                        any(x.get("locale")=="en-US" and x.get("cacheOnly") for x in voices))
                latencies=page.evaluate("window.readyTimes")
                if not muted:
                    check(4,width,"三次成功保存均有可操作时刻",len(latencies)==3);samples.extend(latencies)
                    timings.extend(dict(group=4,width=width,case="保存成功至下一题可操作",ms=value) for value in latencies)
                ctx.close()
            print("已通过视口",width,flush=True)
        browser.close()
    if unhandled: raise RuntimeError(unhandled)
    completed=True
finally:
    if proc.stdin: proc.stdin.close()
    try: proc.wait(timeout=8)
    except subprocess.TimeoutExpired: proc.terminate();proc.wait()
    report=dict(completed=completed,repeats=args.repeats,cases=cases,readyMs=samples,timings=timings,pageErrors=unhandled)
    (out/"browser.json").write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf8")
if not samples: raise RuntimeError("未测得下一题操作耗时")
print(f"浏览器 {len(cases)} 个断言；保存到可继续 {len(samples)} 次，P95 {sorted(samples)[(95*len(samples)+99)//100-1]:.0f} ms")
