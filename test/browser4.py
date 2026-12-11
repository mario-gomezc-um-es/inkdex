import asyncio, sys, time
from playwright.async_api import async_playwright
NOTE=sys.argv[1]
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width':1360,'height':900}, accept_downloads=True, locale='es-ES')
        page = await ctx.new_page()
        errs=[]; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto('http://127.0.0.1:8765/index.html')
        await page.click('#adv')
        await page.set_input_files('#picker', NOTE)
        await page.wait_for_selector('[data-act=convert]')
        # ajustes avanzados
        await page.click('[data-cover=latex]'); await page.click('[data-num=bottom-center]'); await page.click('[data-font=latex]')
        await page.fill('[data-act=subtitle]', 'Análisis Matemático II, curso 2025-26')
        # páginas
        await page.click('details.pages summary')
        t=time.time(); await page.wait_for_function("document.querySelectorAll('.thumbs canvas').length >= 88", timeout=60000); print('thumbs s', round(time.time()-t,2))
        await page.fill('[data-act=range]', '2-12, 20, 30-')
        await page.click('[data-act=range-apply]')
        print('count:', await page.text_content('.pages .count'))
        await page.click('.pg[data-pg="40"]')  # quitar la 41
        await page.click('.pg[data-pg="50"]'); await page.click('.pg[data-pg="55"]', modifiers=['Shift'])  # quitar 51-56
        print('count:', await page.text_content('.pages .count'), '| range:', await page.input_value('[data-act=range]'))
        await page.screenshot(path='/tmp/b4_pages.png')
        # visor
        await page.click('.pg[data-pg="3"] .zoom')
        await page.wait_for_selector('#v-img canvas', timeout=20000)
        await page.screenshot(path='/tmp/b4_viewer.png')
        await page.keyboard.press('ArrowRight'); await page.wait_for_timeout(600)
        print('viewer:', await page.text_content('#viewer-title'))
        await page.click('#v-close')
        t=time.time(); await page.click('[data-act=convert]'); await page.wait_for_selector('[data-act=download]', timeout=120000); print('convert', round(time.time()-t,2), await page.text_content('.meta-done'))
        async with page.expect_download() as dl: await page.click('[data-act=download]')
        await (await dl.value).save_as('/tmp/b4.pdf')
        # vectorial completo
        await page.click('[data-stroke=vector]'); await page.click('[data-act=sel-all]')
        t=time.time(); await page.click('[data-act=convert]'); await page.wait_for_selector('[data-act=download]', timeout=300000); print('vector convert', round(time.time()-t,2), await page.text_content('.meta-done'))
        async with page.expect_download() as dl: await page.click('[data-act=download]')
        await (await dl.value).save_as('/tmp/b4v.pdf')
        await page.screenshot(path='/tmp/b4_sheet.png', full_page=True)
        print('errors', errs)
        await b.close()
asyncio.run(main())
