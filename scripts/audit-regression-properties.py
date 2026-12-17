"""Index historical project records and their cited executable checks without reading private app data."""
from pathlib import Path
import csv
import re
from collections import Counter

root = Path(__file__).resolve().parents[1]
tests = {p.name: p for p in (root / 'tests').iterdir() if p.name.endswith(('.test.ts', '_test.py'))}
report = root / 'artifacts' / 'historical-properties' / 'inventory'
report.mkdir(parents=True, exist_ok=True)
# Keyword groups label a search direction. They never certify that an assertion exercises a bug.
families = [
    ('伙伴奖励及看片', '图鉴|动画|看片|角色奖励|伙伴解锁', 'companion-unlocks.test.ts,child-invariants.test.ts'),
    ('录音识别与正式成绩', '原音|识别|判音|口答|朗读|口头|补答|批注', 'assessment-answer-turn.test.ts,challenges.test.ts,child-invariants.test.ts'),
    ('语音播放与录制生命周期', '语音|麦克风|接话|听音|发音|音色|录音|字幕|tts|soniox', 'word-introduction.test.ts,microphone-access.test.ts,frontend-voice-lifecycle.test.ts'),
    ('词表和素材', '词表|词图|词义|配图|备课|生图|审核|素材|拼写|import|词书', 'pack-images.test.ts,pack-editing.test.ts,import-draft.test.ts'),
    ('权限、预算与恢复', '家长密码|pin|额度|预算|授权|隐私|备份|用屏|休息', 'parent-gate.test.ts,screen-time.test.ts,test-mode.test.ts'),
    ('学习状态与重试', '词量|新词|续学|续接|选词|中断|进度|练习|补句|回忆', 'single-learning-task.test.ts,study-execution.test.ts,learning-evidence.test.ts'),
    ('成绩与测评', '测评|成绩|评测|复习|成长|四项', 'assessments.test.ts,learning-evidence.test.ts,companion-unlocks.test.ts'),
    ('布局与入口', '界面|布局|留白|全屏|首页|按钮|入口|展示|界面|桌面|裁切', 'learning-task-ui.test.ts,entry-integration.test.ts'),
    ('材料与小游戏', '游戏|选图|图片|选择题', 'game-materials.test.ts,game-rendering.test.ts,child-invariants.test.ts'),
    ('服务集成', '接口|路由|生产静态|codex|服务|流式|握手', 'core-api.test.ts,integrations-codex.test.ts,integrations-speech.test.ts'),
]
def section(text, name):
    hit = re.search(r'^##\s*' + name + r'\s*$\s*(.*?)(?=^##\s|\Z)', text, re.M | re.S)
    return hit[1].strip() if hit else ''

# Read the outcomes of records that cite no surviving test filename. These are
# explicit scope notes; a nearby suite is not evidence of real device behavior.
reviewed = {}
def classify(stamps, status, checks=''):
    names=checks.split()
    assert all(name in tests for name in names)
    for stamp in stamps.split():
        assert stamp not in reviewed
        reviewed[stamp]=(status,' '.join(names))

classify('163802 105039', '供应商政策或授权核实；保留服务端预算回归，实际额度另验', 'elevenlabs-free-quota.test.ts')
classify('173331','旧语音流程多个竞态；覆盖采集分帧、就绪、取消及过期回调，设备回放另验','frontend-voice-buffer.test.ts frontend-voice-lifecycle.test.ts frontend-voice-stream.test.ts')
classify('194614','占位资源不能变成批准图或释放词书','frontend-pack-image-review.test.ts')
classify('210414 093142 111709 160901 205056 115557 172034','视觉修复；静态测试与历史截图另列，原页面尺寸的几何反例仍需逐项配对','entry-prototype.test.ts learning-task-ui.test.ts')
classify('225623 100558','增量词表、素材准备和批准快照；差异组合已覆盖','import-draft.test.ts frontend-pack-workflow.test.ts frontend-pack-image-review.test.ts')
classify('093254 094900','原素材构图或人工换图；用 assets:check 检查批准版本，构图需要人工验收')
classify('232139','原词表确有重复；校验按预期拒绝','core-packs.test.ts import-draft.test.ts')
classify('235700 103645 225643 095507 183953 181500 191825','设计或诊断记录；单独登记后续实现，不计作该轮已修故障')
classify('073957 212802','未恢复具体上游错误或当次原音；保留真实复现缺口')
classify('175642','强制休息的 PIN 焦点曾被倒计时夺走；三个宽度的实际页面已逐秒核对输入中焦点','screen-time.test.ts')
classify('091412 192629 190725 182745 231744 220850','现场进度、成绩或入口核对；没有新增该轮修复义务')
classify('161129','选图点选的即时反馈；设备或清晰度体验需另验','game-rendering.test.ts')
classify('183817','交付已验收的旧修复，不能重复计数')
classify('191420','完整词组的进度、自动续接和可恢复性','continuous-learning.test.ts single-learning-task.test.ts')
classify('212010 114851 123211 131002 141210','历史声学样本或系统判据；口答、末次完整、自我纠正与歧义独立验证','assessment-answer-turn.test.ts challenges.test.ts reading_pronunciation_test.py')
classify('172733 093545 100456','逐题反馈须对应本次结果、转写与来源；原录音单独验证','auto-oral-preview.test.ts challenges.test.ts child-invariants.test.ts')
classify('213005','本次计时、解锁、补答、跨端隔离及实际播放','child-invariants.test.ts companion-unlocks.test.ts')

counts = Counter()
with (report / 'tasks.csv').open('w', encoding='utf-8-sig', newline='') as file:
    writer = csv.writer(file)
    writer.writerow(['任务记录', '范围', '识别依据', '可能涉及的领域', '原记录明确引用且仍存在的测试文件', '按领域可核对的测试文件','已复核的任务范围','复核指向的当前测试'])
    for path in sorted((root / 'Work_Progress').rglob('*.md')):
        text = path.read_text(encoding='utf-8-sig', errors='replace')
        title = section(text,'任务名称').strip('- \n') or path.stem
        evidence = title + ' ' + section(text,'任务背景') + ' ' + section(text,'结果')
        outside = re.search('书架孔|型材|柜体|床体|收纳床|嘉立创|家具|宠物用品|阿里国际站|黄金分割|淘股吧|定时关机|SolidWorks|抽屉|Shopify',title,re.I)
        candidate = re.search('修复|修正|纠正|误判|漏判|错判|不响应|无响应|不稳定|竞态|缺陷|bug|排查|不准确|失败|失效|误拦|重复计|丢失|超时|错误|卡住|裁切|不一致|错误计|外跳|不正确|不对|异常|误认|没听清|误听|不播放|未确认|不通过|退化|回归问题|不生效',evidence,re.I)
        scope = '其他项目' if outside else '缺陷线索' if candidate else '其余记录'
        groups = [g for g in families if re.search(g[1],title,re.I)]
        explicit = sorted({name for name in re.findall(r'[\w.-]+(?:\.test\.ts|_test\.py)',text) if name in tests})
        related = sorted({name for g in groups for name in g[2].split(',')})
        assert all(name in tests for name in related)
        counts[scope] += 1
        if scope == '缺陷线索':
            counts['线索明确引用测试' if explicit else '线索无直接测试引用'] += 1
        status,checks=reviewed.get(path.stem[:6],('','')) if scope=='缺陷线索' else ('','')
        writer.writerow([path.relative_to(root).as_posix(),scope,candidate[0] if candidate else '', ' / '.join(g[0] for g in groups), ' '.join(explicit), ' '.join(related),status,checks])
with (report / 'assertions.csv').open('w',encoding='utf-8-sig',newline='') as file:
    writer=csv.writer(file)
    writer.writerow(['文件','行','测试声明（模板在运行时可展开为多个用例）'])
    for path in sorted(tests.values()):
        for line_no,line in enumerate(path.read_text(encoding='utf-8-sig').splitlines(),1):
            hit=re.search(r"""\b(?:test|it)\s*\(\s*(['"`])(.+?)\1\s*,""",line)
            py=re.match(r'\s*def (test_[\w]+)\(',line)
            if hit or py: writer.writerow([path.relative_to(root).as_posix(),line_no,hit[2] if hit else py[1]])
print('任务记录',sum(counts[k] for k in ['其他项目','缺陷线索','其余记录']),dict(counts))
print('测试文件',len(tests),'结果目录',report.relative_to(root))
