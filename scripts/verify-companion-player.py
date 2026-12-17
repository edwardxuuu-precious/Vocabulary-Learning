"""Browser properties for the disposable companion-unlocks QA profile."""
import argparse
from time import perf_counter
import json
import re
from pathlib import Path
from playwright.sync_api import sync_playwright

parser=argparse.ArgumentParser()
parser.add_argument('--port',type=int,required=True)
parser.add_argument('--browser-executable',type=Path)
parser.add_argument('--real-media',action='store_true')
args=parser.parse_args()
if args.port==8787 or not 1024<=args.port<=65535:
    parser.error('请选择专用工程验收端口')
origin=f'http://127.0.0.1:{args.port}'

def open_detail(page):
    page.goto(origin,wait_until='domcontentloaded')
    page.get_by_text('角色解锁 · 隔离工程示例',exact=False).first.wait_for()
    page.get_by_role('button',name=re.compile('伙伴图鉴')).first.click()
    page.get_by_role('button',name='认识擎天柱',exact=True).click()

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=args.browser_executable,args=['--no-proxy-server'])
    try:
        for width in [320,390,1280]:
            context=browser.new_context(viewport={'width':width,'height':800})
            page=context.new_page()
            responses=[]
            page.on('response',lambda r:responses.append(r.status) if r.url.endswith('/api/animation/watch') else None)
            # Local test double contains real external-looking controls. The overlay must shield them.
            context.route('https://player.bilibili.com/**',lambda route:route.fulfill(content_type='text/html',body='<a target="_blank" href="https://example.invalid">Open</a>'))
            open_detail(page)
            dialog=page.get_by_role('dialog')
            assert not dialog.locator('a[href],iframe').count()
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            dialog.get_by_label('从哪里开始看').select_option('5')
            page.reload(wait_until='domcontentloaded')
            open_detail(page)
            assert dialog.get_by_label('从哪里开始看').input_value()=='5'
            play=page.get_by_role('button',name='看中文动画',exact=True)
            frame=dialog.locator('iframe')
            started=perf_counter();play.click()
            frame.wait_for(state='attached')
            print(f'{width}px: frame ready {round((perf_counter()-started)*1000)} ms',flush=True)
            assert 'episodeId=1922163' in frame.get_attribute('src') and 't=300' in frame.get_attribute('src')
            assert set(frame.get_attribute('sandbox').split())=={'allow-scripts','allow-same-origin'}
            assert frame.evaluate("el=>el.parentElement.inert&&getComputedStyle(el).pointerEvents==='none'")
            frame.scroll_into_view_if_needed()
            box=frame.bounding_box()
            page.mouse.click(box['x']+10,box['y']+10)
            for _ in range(18):
                page.keyboard.press('Tab')
                assert page.evaluate("document.activeElement.tagName!=='IFRAME'")
            assert len(context.pages)==1 and page.url.startswith(origin)
            page.get_by_role('button',name='全屏观看').click()
            assert page.evaluate("document.fullscreenElement?.className==='companion-watch-area'")
            page.evaluate('document.exitFullscreen()')
            page.get_by_role('button',name='收起动画').click();frame.wait_for(state='detached')
            play.click();frame.wait_for(state='attached')
            page.get_by_role('button',name='下一位伙伴').click();frame.wait_for(state='detached')
            page.get_by_role('button',name='回到伙伴图鉴').click()
            page.get_by_role('button',name='认识擎天柱',exact=True).click()
            play.click();frame.wait_for(state='attached')
            page.evaluate("window.dispatchEvent(new Event('blur'))");frame.wait_for(state='detached')
            def shortened(route):
                action=route.request.post_data_json['action']
                route.fulfill(json={'state':'open','validForMs':800,'remainingMs':800} if action!='stop' else {'state':'closed','validForMs':0,'remainingMs':0})
            page.route('**/api/animation/watch',shortened)
            play.click();frame.wait_for(state='attached');frame.wait_for(state='detached',timeout=4000)
            assert page.get_by_text('今天的动画时间用完了。',exact=True).is_visible()
            assert responses and all(code==200 for code in responses)
            print(f'{width}px: no external controls, app fullscreen, close, switch, blur and deadline passed',flush=True)
            context.close()
        # Countdown redraws once a second. It must not steal focus while typing a PIN.
        for width in [320,390,1280]:
            page=browser.new_page(viewport={'width':width,'height':800})
            page.route('**/api/screen-time',lambda route:route.fulfill(json={
                'serverNow':'2026-12-01T02:00:00Z','usedMs':900000,'limitMs':900000,
                'restMs':300000,'breakUntil':'2026-12-01T02:05:00Z'}))
            page.goto(origin,wait_until='domcontentloaded')
            page.get_by_role('button',name='请家长提前解锁').click()
            field=page.locator('input[type="password"]').first
            field.click()
            for digit in '123':
                page.keyboard.type(digit)
                page.wait_for_timeout(1100)
                assert field.evaluate('node=>node===document.activeElement')
            assert field.input_value()=='123'
            print(f'{width}px: three countdown renders preserve PIN input focus',flush=True)
            page.close()
        if args.real_media:
            for role,episode in [('擎天柱',1922163),('大黄蜂',1922164)]:
                page=browser.new_page()
                # The marker was verified above. Only this disposable fixture can be reset.
                page.goto(origin+'/__qa/scenario?name=new20',wait_until='domcontentloaded')
                page.get_by_role('button',name=re.compile('伙伴图鉴')).first.click()
                page.get_by_role('button',name='认识'+role,exact=True).click()
                page.get_by_label('从哪里开始看').select_option('20')
                page.get_by_role('button',name='看中文动画',exact=True).click()
                frame=page.frame_locator('iframe')
                video=frame.locator('video').first
                video.wait_for(state='attached',timeout=45000)
                status=video.evaluate("""async v=>{for(let i=0;i<80;i++){if(v.currentTime>1201&&!v.paused&&v.webkitAudioDecodedByteCount>0)break;await new Promise(r=>setTimeout(r,250))}return {at:v.currentTime,length:v.duration,ready:v.readyState,paused:v.paused,muted:v.muted,audio:v.webkitAudioDecodedByteCount}}""")
                assert status['at']>1201 and not status['paused'] and not status['muted'] and status['audio']>0,status
                print(json.dumps({'episode':episode,**status}),flush=True)
                page.get_by_role('button',name='收起动画').click()
                page.locator('iframe').wait_for(state='detached')
                page.close()
    finally:
        browser.close()
