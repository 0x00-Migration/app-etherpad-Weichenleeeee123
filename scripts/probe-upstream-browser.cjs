#!/usr/bin/env node
// Stock Chromium control against the disposable package probe, not Dopame.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
(async()=>{
const base=process.argv[2];
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/,'test only the isolated loopback instance');
const b=await chromium.launch({executablePath:process.env.CHROMIUM_BIN || undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try {
 const a=await b.newPage(),c=await b.newPage();
 const path='/p/browser-control';
 await Promise.all([a.goto(base+path),c.goto(base+path)]);
 const editor=p=>p.frameLocator('iframe[name="ace_outer"]').frameLocator('iframe[name="ace_inner"]').locator('body[contenteditable="true"]');
 await Promise.all([editor(a).waitFor({timeout:25000}),editor(c).waitFor({timeout:25000})]);
 await editor(a).click(); await a.keyboard.press('Control+a'); await a.keyboard.insertText('Migration checkpoint alpha');
 await editor(c).getByText('Migration checkpoint alpha',{exact:true}).waitFor({timeout:9000});
 await editor(a).click(); await a.keyboard.press('Control+a');
 await a.locator("button[data-l10n-id='pad.toolbar.bold.title']").click({force:true});
 await editor(c).locator('b').getByText('Migration checkpoint alpha',{exact:true}).waitFor({timeout:9000});
 const html=await a.request.get(base+path+'/export/html'),txt=await a.request.get(base+path+'/export/txt');
 assert(html.ok());assert(txt.ok());assert.match(await html.text(),/Migration checkpoint alpha/);assert.match(await txt.text(),/Migration checkpoint alpha/);
 for(const p of [a,c]) await p.locator('#chaticon').click();
 await a.locator('#chatinput').fill('Hello from first window');
 await a.locator('#chatinput').press('Enter');
 await c.locator('#chatbox').getByText(/Hello from first window/).waitFor({timeout:9000});
 await a.close();await c.close();
 const r=await b.newPage();await r.goto(base+path);await editor(r).locator('b').getByText('Migration checkpoint alpha',{exact:true}).waitFor({timeout:9000});
 const history=await r.request.get(base+path+'/timeslider');assert(history.ok());
 console.log('UPSTREAM_BROWSER_CONTROL_PASS: edit, remote formatting, HTML/text export, chat, reopen, history route (not playback).');
} finally {await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
