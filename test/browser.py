import asyncio, sys, time, os
from playwright.async_api import async_playwright
NOTE = sys.argv[1]
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width':1360,'height':900}, accept_downloads=True, locale='es-ES')
        page = await ctx.new_page()
        logs=[]
        page.on('console', lambda m: logs.append(f'{m.type}: {m.text}'))
        page.on('pageerror', lambda e: logs.append(f'PAGEERROR: {e}'))
        await page.goto('http://127.0.0.1:8765/index.html')
        await page.wait_for_timeout(500)
        await page.screenshot(path='/tmp/s_empty.png', full_page=True)
        await page.set_input_files('#picker', NOTE)
        await page.wait_for_selector('[data-act=convert]', timeout=20000)
        t=time.time()
        await page.click('[data-act=convert]')
        await page.wait_for_selector('[data-act=download]', timeout=120000)
        print('convert seconds (wall)', round(time.time()-t,2))
        print('engine:', await page.text_content('#engine'), '| meta:', await page.text_content('.meta-done'))
        async with page.expect_download() as dl:
            await page.click('[data-act=download]')
        d = await dl.value
        await d.save_as('/tmp/browser_out.pdf')
        print('saved', d.suggested_filename, os.path.getsize('/tmp/browser_out.pdf'))
        await page.wait_for_timeout(1500)
        await page.screenshot(path='/tmp/s_full.png', full_page=True)
        await page.set_viewport_size({'width':390,'height':844})
        await page.wait_for_timeout(300)
        await page.screenshot(path='/tmp/s_mobile.png', full_page=False)
        print('\n'.join(logs[:20]))
        await b.close()
asyncio.run(main())
