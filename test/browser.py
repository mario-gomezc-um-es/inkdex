# End-to-end test in Chrome (Playwright). Serve the folder first: python3 -m http.server 8765
# Usage: python3 test/browser.py NOTEBOOK.note [out.pdf]
import asyncio, sys, time
from playwright.async_api import async_playwright

NOTE = sys.argv[1]
OUT = sys.argv[2] if len(sys.argv) > 2 else '/tmp/inkdex_browser.pdf'

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--no-sandbox'])
        page = await b.new_page(viewport={'width': 1400, 'height': 1000}, accept_downloads=True, locale='en-US')
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        await page.goto('http://127.0.0.1:8765/index.html')
        await page.evaluate('localStorage.clear()')
        await page.reload()
        await page.set_input_files('#picker', NOTE)
        await page.wait_for_selector('[data-act=convert]')
        # export style 2: calendar after the index, coloured dark gray ink and gray/black boxes
        await page.click('[data-slot="1"]')
        await page.click('[data-sec=calendar]')
        await page.click('[data-set=calPlace][data-val=after]')
        await page.click('[data-set=calStyle][data-val=dots]')
        await page.click('[data-sec=colours]')
        await page.click('[data-well="ink:1"] summary')
        await page.click('[data-colour=ink][data-i="1"][data-n="6"]')
        await page.click('[data-well="box:2"] summary')
        await page.click('[data-colour=box][data-i="2"][data-n="12"]')
        # style 1 is untouched
        await page.click('[data-slot="0"]')
        assert await page.get_attribute('[data-set=calPlace][data-val=off]', 'aria-pressed') == 'true'
        await page.click('[data-slot="1"]')
        t = time.time()
        await page.click('[data-act=convert]')
        await page.wait_for_selector('[data-act=download]', timeout=180000)
        print('PDF in', round(time.time() - t, 2), 's ·', await page.text_content('.meta-done'))
        async with page.expect_download() as d:
            await page.click('[data-act=download]')
        await (await d.value).save_as(OUT)
        print('saved', OUT)
        print('errors:', errors or 'none')
        await b.close()

asyncio.run(main())
