import { writeFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { setTimeout as delay } from 'node:timers/promises';

// Chromium exposes action popups as targets that Playwright's persistent context may omit.
export async function rawPopup(cdp, targetId) {
  const transport = cdp;
  const { sessionId } = await transport.send('Target.attachToTarget', { targetId, flatten: false });
  let serial = 0; const pending = new Map();
  transport.on('Target.receivedMessageFromTarget', event => {
    if (event.sessionId !== sessionId) return;
    const message = JSON.parse(event.message), call = pending.get(message.id); if (!call) return;
    pending.delete(message.id); if (message.error) call.reject(new Error(JSON.stringify(message.error))); else call.resolve(message.result);
  });
  cdp = { send: (method, params = {}) => new Promise((resolve, reject) => { const id = ++serial; pending.set(id, { resolve, reject }); void transport.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) }).catch(reject); }) };
  const evaluate = async expression => {
    const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails)); return result.result.value;
  };
  const locate = steps => `(()=>{let nodes=[document];for(const s of ${JSON.stringify(steps)}){nodes=nodes.flatMap(n=>{let items=[];if(s.role){const css={button:'button',dialog:'dialog[open]',heading:'h1,h2,h3'}[s.role];items=[...n.querySelectorAll(css)];if(s.name)items=items.filter(e=>s.role==='dialog'?e.getAttribute('aria-label')===s.name:(s.exact?e.textContent===s.name:e.textContent.includes(s.name)));}else if(s.label){items=[...n.querySelectorAll('input,select,textarea')].filter(e=>e.getAttribute('aria-label')===s.label||e.closest('label')?.textContent.includes(s.label));}else if(s.text){items=[...n.querySelectorAll('*')].filter(e=>e.children.length===0&&(s.exact?e.textContent===s.text:e.textContent.includes(s.text)));}return items;});}return nodes;})()`;
  const locator = steps => ({
    getByRole: (role, options = {}) => locator([...steps, { role, ...options }]),
    getByLabel: label => locator([...steps, { label }]),
    getByText: (text, options = {}) => locator([...steps, { text, ...options }]),
    count: () => evaluate(`${locate(steps)}.length`),
    inputValue: async () => { await locator(steps).waitFor(); return evaluate(`${locate(steps)}[0].value`); },
    waitFor: async () => { for (let i = 0; i < 100; i++) { if (await evaluate(`${locate(steps)}.some(e=>e.getClientRects().length>0)`)) return; await delay(100); } throw Error('Popup element missing: ' + JSON.stringify(steps) + ' ' + await evaluate('document.body.innerText')); },
    click: async () => {
      await locator(steps).waitFor(); const r = await evaluate(`(()=>{const e=${locate(steps)}[0];e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...r }, sessionId);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...r }, sessionId);
    },
    fill: async value => { await locator(steps).waitFor(); await evaluate(`(()=>{const e=${locate(steps)}[0];e.focus();e.value='';})()`); await cdp.send('Input.insertText', { text: value }, sessionId); },
    selectOption: async value => { await locator(steps).waitFor(); await evaluate(`(()=>{const e=${locate(steps)}[0];e.value=${typeof value === 'string' ? JSON.stringify(value) : `e.options[${value.index}].value`};e.dispatchEvent(new Event('change',{bubbles:true}));})()`); },
  });
  return { ...locator([]), close: async () => { await transport.send('Target.closeTarget', { targetId }); for (let i = 0; i < 30; i++) { if (!(await transport.send('Target.getTargets')).targetInfos.some(t => t.targetId === targetId)) break; await delay(100); } }, screenshot: async ({ path }) => { const result = await cdp.send('Page.captureScreenshot', {}, sessionId); await writeFile(path, Buffer.from(result.data, 'base64')); } };
}
