import asyncio, sys, time, os
from playwright.async_api import async_playwright
NOTE=sys.argv[1]
PDFJS='/tmp/package/build/'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width':1360,'height':900}, accept_downloads=True, locale='es-ES')
        # sirve pdf.js desde copia local (el entorno de pruebas no llega a jsDelivr)
        async def route(r):
            name=r.request.url.split('/')[-1]
            await r.fulfill(path=PDFJS+name, content_type='text/javascript', headers={'access-control-allow-origin':'*'})
        await ctx.route('https://cdn.jsdelivr.net/**', route)
        page = await ctx.new_page()
        errs=[]; page.on('pageerror', lambda e: errs.append(str(e))); page.on('console', lambda m: errs.append('console '+m.type+': '+m.text) if m.type in ('error','warning') else None)
        await page.goto('http://127.0.0.1:8765/index.html')
        await page.click('#adv')
        await page.set_input_files('#picker', NOTE)
        await page.wait_for_selector('[data-act=convert]')
        await page.click('[data-tpl=custom]')
        await page.set_input_files('#tpl-file', sys.argv[2])
        await page.wait_for_selector('.tpl-file img', timeout=30000)
        await page.click('[data-font=times]'); await page.click('[data-align=left]')
        await page.fill('#title-size', '110'); await page.dispatch_event('#title-size','input')
        await page.fill('[data-act=subtitle]', 'Análisis Matemático II, curso 2025-26')
        await page.click('details.names summary')
        await page.set_input_files('[data-act=import]', '/tmp/names.txt')
        await page.wait_for_timeout(300)
        print('notice:', await page.text_content('.notice'))
        await page.screenshot(path='/tmp/a_top.png')
        t=time.time(); await page.click('[data-act=convert]'); await page.wait_for_selector('[data-act=download]', timeout=120000); print('convert', round(time.time()-t,2), await page.text_content('.meta-done'))
        async with page.expect_download() as dl: await page.click('[data-act=download]')
        await (await dl.value).save_as('/tmp/a.pdf')
        await page.screenshot(path='/tmp/a_full.png', full_page=True)
        print('\n'.join(errs[:10]))
        await b.close()
asyncio.run(main())
