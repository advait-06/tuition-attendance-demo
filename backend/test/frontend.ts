import test from 'node:test';
import {chromium} from 'playwright-core';
import {resolve} from 'node:path';

test('unchanged static build supports student registration, attendance and dashboard',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await browser.newPage();
    page.setDefaultTimeout(4500);
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.host!=='baseline.test'||!/^\/(index.html|admin.html|kiosk.html|shared.js|vendor\/face-api.js)$/.test(url.pathname))
        return route.abort();
      return route.fulfill({path:resolve('../dist'+url.pathname)});
    });
    await page.goto('https://baseline.test/index.html');
    await page.locator('.heading button').click();
    await page.fill('#newName','Synthetic Learner');
    await page.fill('#newClass','Pilot');
    await page.click('#saveStudentButton');
    await page.locator('#studentSelect option',{hasText:'Synthetic Learner'}).waitFor({state:'attached'});
    await page.reload();
    await page.locator('#studentSelect option',{hasText:'Synthetic Learner'}).waitFor({state:'attached'});
    await page.click('#recordButton');
    await page.locator('#recordButton',{hasText:'Check out'}).waitFor();
    await page.click('#recordButton');
    await page.locator('#recordButton',{hasText:'Check in'}).waitFor();
    await page.goto('https://baseline.test/admin.html');
    await page.locator('#daily',{hasText:'Synthetic Learner'}).waitFor();
    await page.goto('https://baseline.test/kiosk.html');
    await page.locator('#student').waitFor();
  } finally {await browser.close()}
});
