// 需要 Node 20+、playwright-core 和监听 9333 的 Chrome。只使用本次新建的测试页。
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { chromium } = require('playwright-core');

const html = readFileSync(process.env.ZERO_AGENT_HTML || join(__dirname, '..', 'zero-agent.html'));
const chatModel = 'gpt-5.1';
const thought = '示例摘要🌱', reply = '示例答复';
const chat = delta => ({ choices: [{ delta }] });
const chatEnd = { choices: [{ delta: {}, finish_reason: 'stop' }] };
const chatUsage = { prompt_tokens: 1234, completion_tokens: 36, completion_tokens_details: { reasoning_tokens: 2 } };
const claudeUsage = { input_tokens: 1200, cache_read_input_tokens: 30, cache_creation_input_tokens: 4, output_tokens: 36 };
const geminiUsage = { promptTokenCount: 1234, candidatesTokenCount: 36, thoughtsTokenCount: 2, totalTokenCount: 1272 };
const protocols = [
  {
    id: 'openai_compatible', model: chatModel, path: '/chat/completions',
    check: body => assert.equal(body.reasoning_effort, 'high'),
    first: chat({ reasoning_content: thought }),
    last: [chat({ content: reply }), chatEnd],
    full: { choices: [{ message: { reasoning: thought, content: reply } }], usage: chatUsage }
  },
  {
    id: 'responses', model: chatModel, path: '/responses',
    check(body) {
      assert.equal(body.reasoning.effort, 'high');
      assert.equal(body.reasoning.summary, 'auto');
    },
    first: { type: 'response.reasoning_summary_text.delta', delta: thought },
    last: [{ type: 'response.output_text.delta', delta: reply }],
    full: { usage: { input_tokens: 1234, output_tokens: 36 }, output: [
      { type: 'reasoning', summary: [{ type: 'summary_text', text: thought }] },
      { type: 'message', content: [{ type: 'output_text', text: reply }] }
    ] }
  },
  {
    id: 'anthropic', model: 'claude-sonnet-4-6', path: '/messages',
    check(body) {
      assert.equal(body.thinking.type, 'adaptive');
      assert.equal(body.output_config.effort, 'high');
    },
    first: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: thought } },
    last: [
      { type: 'content_block_delta', delta: { type: 'signature_delta', signature: 'hidden-signature' } },
      { type: 'content_block_delta', delta: { type: 'text_delta', text: reply } },
      { type: 'message_delta', usage: { output_tokens: 15 } },
      { type: 'message_delta', usage: { output_tokens: 36 } },
      { type: 'message_stop' }
    ],
    full: { usage: claudeUsage, content: [{ type: 'thinking', thinking: thought }, { type: 'text', text: reply }] }
  },
  {
    id: 'gemini', model: 'gemini-3-flash-preview', path: '/models/gemini-3-flash-preview:streamGenerateContent?alt=sse',
    check(body) {
      assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, 'HIGH');
      assert.equal(body.generationConfig.thinkingConfig.includeThoughts, true);
    },
    first: { candidates: [{ content: { parts: [{ thought: true, text: thought }] } }] },
    last: [{ usageMetadata: geminiUsage, candidates: [{ content: { parts: [{ text: reply }] }, finishReason: 'STOP' }] }],
    full: { usageMetadata: geminiUsage, candidates: [{ content: { parts: [{ thought: true, text: thought }, { text: reply }] } }] }
  }
];

function json(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}
function stream(res, ...events) {
  if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const event of events) res.write('data: ' + (typeof event === 'string' ? event : JSON.stringify(event)) + '\r\n\r\n');
}

// 每次请求都由测试主动放行下一段，避免用定时器猜测浏览器何时完成首屏绘制。
let posts = 0;
const server = createServer(async (req, res) => {
  if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  if (req.method === 'GET' && req.url === '/v1/models') return json(res, { data: [{ id: chatModel }] });
  if (req.method !== 'POST') return res.writeHead(404).end();
  posts++;
  let raw = '';
  for await (const chunk of req.setEncoding('utf8')) raw += chunk;
  server.emit('post', { url: req.url, body: JSON.parse(raw), res });
});

async function run(page, origin) {
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } });
  });
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(origin);
  assert.equal(await page.evaluate(() => localStorage.length), 0, '测试端口已有数据，请重试');
  const el = id => page.locator('#' + id);
  const click = id => el(id).click();
  const enabled = async id => (await el(id).getAttribute('aria-checked')) === 'true';
  const done = () => el('stop').waitFor({ state: 'hidden' });
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
  const label = async id => (await el(id).textContent()).replace(/[,\s]/g, '');
  const estimate = async () => Number((await label('estimate')).match(/≈(\d+)Token/)[1]);
  async function attach() {
    await el('files').setInputFiles({ name: 'pixel.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await page.locator('#uploads img').waitFor();
  }

  async function configure(id, model) {
    await click('configure');
    await el('protocol').selectOption(id);
    await el('base').fill(origin + '/v1');
    if (model) await el('model').fill(model);
    else {
      await click('probe');
      await el('detected').waitFor();
      assert.equal(await el('model').inputValue(), chatModel);
    }
    await page.locator('#profile [type=submit]').click();
    await el('settings').waitFor({ state: 'hidden' });
    assert.equal(await enabled('historySwitch'), false);
    assert.equal(await el('depth').inputValue(), 'default');
  }

  async function send(prompt, copy = false) {
    await el('prompt').fill(prompt);
    const tokens = await estimate();
    await click('peek');
    const preview = JSON.parse(await el('json').textContent());
    const rounds = ((preview.messages || preview.input || preview.contents).length - 1) / 2;
    const note = await el('checkNote').textContent();
    assert(note.includes(rounds ? '包含 ' + rounds + ' 轮历史问答' : '仅包含本次输入'));
    const images = JSON.stringify(preview).split(png.slice(0, 20)).length - 1;
    if (images) assert(note.includes('共 ' + images + ' 张原图'));
    assert((await label('checkNote')).includes(tokens + 'Token'));
    if (copy) await click('copyBody');
    await page.locator('#preview .dismiss').click();
    const [[request]] = await Promise.all([
      once(server, 'post', { signal: AbortSignal.timeout(5000) }), click('send')
    ]);
    assert.equal(await el('prompt').inputValue(), '');
    assert(await el('usage').isHidden());
    assert.equal(request.body.stream_options, undefined);
    if (copy) assert.deepEqual(JSON.parse(await page.evaluate(() => window.copied)), request.body);
    // 图片在预览中省略，实际原图字节在下方单独核对。
    const compact = (_, value) =>
      typeof value === 'string' && value.includes(png.slice(0, 20)) ? '<image>' : value;
    assert.equal(JSON.stringify(request.body, compact), JSON.stringify(preview, compact));
    return { ...request, note };
  }

  async function fresh(accept) {
    await el('prompt').fill('待保留草稿');
    page.once('dialog', dialog => accept ? dialog.accept() : dialog.dismiss());
    await click('start');
    assert.equal(await el('prompt').inputValue(), accept ? '' : '待保留草稿');
    assert.equal(await enabled('historySwitch'), !accept);
  }

  assert(await el('depth').isDisabled());
  await configure('openai_compatible');
  assert.equal(await estimate(), 0);
  await el('prompt').fill('中文 English 12345');
  const beforeImage = await estimate();
  assert(beforeImage > 0);
  await attach();
  assert.equal(await estimate(), beforeImage);
  assert.match(await label('estimate'), /1张图/);
  await page.locator('#uploads .remove').click();
  assert.doesNotMatch(await label('estimate'), /张图/);
  await el('prompt').fill('');
  assert.equal(await estimate(), 0);
  assert.equal(posts, 0);
  await attach();
  const initial = await send('原图');
  assert.deepEqual(initial.body, { model: chatModel, stream: true, messages: [{ role: 'user', content: [
    { type: 'text', text: '原图' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,' + png } }
  ] }] });
  json(initial.res, { choices: [{ message: { content: '图片回答' } }] });
  await done();
  assert(await el('thinking').isHidden());
  const second = await send('独立提问');
  assert.deepEqual(second.body.messages, [{ role: 'user', content: '独立提问' }]);
  json(second.res, { choices: [{ message: { content: '独立答复' } }] });
  await done();

  for (const [index, spec] of protocols.entries()) {
    if (index) await configure(spec.id, spec.model);
    await el('depth').selectOption('high');
    await click('historySwitch');
    const { url, body, res, note } = await send('追问' + index);
    assert.equal(url, '/v1' + spec.path);
    spec.check(body);
    const turns = body.messages || body.input || body.contents;
    assert.equal(turns.length, 5 + index * 4);
    turns.forEach((turn, i) => assert.equal(turn.role, i % 2 ? (spec.id === 'gemini' ? 'model' : 'assistant') : 'user'));
    assert(JSON.stringify(turns[0]).includes(png));
    assert(JSON.stringify(turns[1]).includes('图片回答'));
    assert(!JSON.stringify(turns).includes(thought));
    if (spec.id === 'anthropic') stream(res, { type: 'message_start', message: { usage: { ...claudeUsage, output_tokens: 1 } } });
    stream(res, spec.first);
    await el('thinkingText').waitFor();
    assert.equal(await el('thinkingText').textContent(), thought);
    assert.equal(await el('answer').textContent(), '');
    await page.locator('#thinking summary').click();
    assert(await el('thinkingText').isHidden());
    await page.locator('#thinking summary').click();
    const count = posts;
    await el('prompt').fill('下一条草稿');
    await el('prompt').press('Enter');
    stream(res, ...spec.last);
    if (spec.id === 'openai_compatible') {
      await page.locator('#answer', { hasText: reply }).waitFor();
      stream(res, { choices: [], usage: chatUsage }, '[DONE]');
    }
    if (spec.id === 'responses') stream(res, { type: 'response.completed', response: spec.full });
    res.end();
    await done();
    assert.equal(posts, count);
    assert.equal(await el('prompt').inputValue(), '下一条草稿');
    const measured = '本次用量·输入1234·输出36' + (spec.id === 'gemini' ? '·思考2' : '') + 'Token';
    assert.equal(await label('usage'), measured);
    await click('inspect');
    assert.equal(await el('checkNote').textContent(), note);
    await page.locator('#preview .dismiss').click();
    assert.equal(await el('thinkingText').textContent(), thought);
    assert.equal(await el('answer').textContent(), reply);
    if (!index) {
      await click('copyAnswer');
      assert.equal(await page.evaluate(() => window.copied), reply);
    }
    await click('stream');
    const normal = await send('普通回复' + index);
    assert(!normal.body.stream && !normal.url.includes('streamGenerateContent'));
    json(normal.res, spec.full);
    await done();
    assert.equal(await label('usage'), measured);
    assert.equal(await el('thinkingText').textContent(), thought);
    assert.equal(await el('answer').textContent(), reply);
    await click('stream');
    const partial = await send('被截断');
    if (spec.id === 'openai_compatible') {
      stream(partial.res, { choices: [{ delta: { content: '半句' }, finish_reason: 'length' }] });
    } else if (spec.id === 'anthropic') {
      stream(partial.res, spec.last[1], { type: 'message_delta', delta: { stop_reason: 'max_tokens' } });
    } else if (spec.id === 'gemini') {
      stream(partial.res, { candidates: [{ content: { parts: [{ text: reply }] }, finishReason: 'MAX_TOKENS' }] });
    } else {
      json(partial.res, { ...spec.full, status: 'incomplete' });
    }
    if (!partial.res.writableEnded) partial.res.end();
    await done();
    assert.match(await el('failure').textContent(), /不会加入历史/);
    assert(await el('answer').textContent());
    assert.equal(await el('turnCount').textContent(), (4 + index * 2) + ' 轮');
    console.log('OK', spec.id);
  }

  await configure('openai_compatible', 'minicpm-o-5.5');
  assert.deepEqual((await el('depth').evaluate(node => Array.from(node.options, o => o.value))).sort(), ['default', 'none', 'on']);
  await click('historySwitch');
  await fresh(false);
  await fresh(true);
  await el('depth').selectOption('on');
  const tagged = await send('分片标签');
  assert.equal(tagged.body.chat_template_kwargs.enable_thinking, true);
  assert.equal(tagged.body.messages.length, 1);
  for (const content of ['<thi', 'nk>摘要</th', 'ink>正文']) stream(tagged.res, chat({ content }));
  stream(tagged.res, '[DONE]');
  tagged.res.end();
  await done();
  assert.equal((await el('thinkingText').textContent()).trim(), '摘要');
  assert.equal((await el('answer').textContent()).trim(), '正文');

  await click('historySwitch');
  await el('depth').selectOption('none');
  const rejected = await send('不支持参数');
  assert.equal(rejected.body.chat_template_kwargs.enable_thinking, false);
  json(rejected.res, { error: { message: 'unsupported' } }, 400);
  await done();
  assert.match(await el('failure').textContent(), /unsupported/);
  assert.equal(await el('prompt').inputValue(), '不支持参数');
  await el('depth').selectOption('default');
  for (const cancel of [false, true]) {
    const attempt = await send(cancel ? '停止' : '断流');
    assert.equal(attempt.body.chat_template_kwargs, undefined);
    assert.equal(attempt.body.messages.length, 3);
    stream(attempt.res, chat({ content: '未完成' }));
    await page.locator('#answer', { hasText: '未完成' }).waitFor();
    if (cancel) {
      await el('prompt').fill('新草稿');
      await click('stop');
    } else attempt.res.end();
    await done();
    assert(await el('failure').isVisible());
    assert.equal(await el('prompt').inputValue(), cancel ? '新草稿' : '断流');
  }
  await page.setViewportSize({ width: 350, height: 760 });
  const retry = await send('重试');
  assert.deepEqual(retry.body.messages.map(m => m.content), ['分片标签', '正文', '重试']);
  stream(retry.res, chat({ content: '<think>\n\n</think>' }), chat({ content: '长回复\n'.repeat(100) + '正文 <think> 示例' }), '[DONE]');
  retry.res.end();
  await done();
  assert(await el('thinking').isHidden());
  assert.match(await el('answer').textContent(), /正文 <think> 示例/);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert(!await page.evaluate(() => JSON.stringify(localStorage).includes('分片标签')));
  await page.reload();
  assert.equal(await enabled('historySwitch'), false);
  await click('historySwitch');
  const reset = await send('新会话');
  assert.deepEqual(reset.body.messages, [{ role: 'user', content: '新会话' }]);
  json(reset.res, { choices: [{ message: { content: reply } }] });
  await done();
  // 即使删除后相同的模型复用了第一个位置，也不能自动沿用旧账号的选项。
  await click('configure');
  await click('add');
  await el('base').fill(origin + '/v1');
  await el('model').fill('minicpm-o-5.5');
  await page.locator('#profile [type=submit]').click();
  await click('choose');
  await page.locator('#choices button').first().click();
  await click('historySwitch');
  await el('depth').selectOption('on');
  await click('configure');
  page.once('dialog', d => d.accept());
  await click('forget');
  await el('settings').waitFor({ state: 'hidden' });
  assert.equal(await enabled('historySwitch'), false);
  assert.equal(await el('depth').inputValue(), 'default');
  await configure('gemini', 'gemini-2.0-flash');
  assert(await el('depth').isDisabled());
  console.log('OK MiniCPM, reset, failures and retries');

  // 三轮独立问答。手选第三、第一轮，核对原图、顺序与未授权内容。
  await configure('openai_compatible', chatModel);
  await click('historySwitch');
  await fresh(true);
  const boxes = page.locator('#turnList input[type=checkbox]');
  const countIs = async value => assert.equal(await el('turnCount').textContent(), value);
  for (const question of ['第一轮', '不应发送', '']) {
    if (question !== '不应发送') await attach();
    const turn = await send(question);
    assert.equal(turn.body.messages.length, 1);
    json(turn.res, { choices: [{ message: { content: question + '答复', reasoning: thought } }] });
    await done();
  }
  assert(await el('usage').isHidden());
  assert.equal(await estimate(), 0);
  await click('historySwitch');
  await countIs('3 轮');
  const allTokens = await estimate();
  assert.match(await label('estimate'), /2张图/);
  await click('pickHistory');
  assert.equal(await boxes.count(), 3);
  assert.equal(await page.locator('#turnList img').count(), 2);
  assert(!(await el('turnList').textContent()).includes(thought));
  await click('historyClear');
  await boxes.nth(2).check();
  await boxes.nth(0).check();
  await click('historyApply');
  await countIs('已选 2/3 轮');
  assert((await estimate()) < allTokens);
  for (const cancel of ['historyCancel', 'Escape']) {
    await click('pickHistory');
    await click('historyClear');
    if (cancel === 'Escape') await page.keyboard.press('Escape');
    else await click(cancel);
    await el('historyDialog').waitFor({ state: 'hidden' });
    await countIs('已选 2/3 轮');
  }
  await fresh(false);
  await el('prompt').fill('');
  await click('historySwitch');
  assert.equal(await estimate(), 0);
  await click('historySwitch');
  for (const [i, spec] of protocols.entries()) {
    if (i) {
      await configure(spec.id, spec.model);
      assert.equal(await estimate(), 0);
      await click('historySwitch');
    }
    await countIs('已选 2/' + (3 + i) + ' 轮');
    const { body, res } = await send('手选追问', !i);
    const messages = body.messages || body.input || body.contents;
    const assistant = i === 3 ? 'model' : 'assistant';
    assert.deepEqual(messages.map(m => m.role), ['user', assistant, 'user', assistant, 'user']);
    assert.match(JSON.stringify(messages[0]), /第一轮/);
    assert(JSON.stringify(messages[0]).includes(png) && JSON.stringify(messages[2]).includes(png));
    assert.doesNotMatch(JSON.stringify(body), /不应发送|示例摘要|hidden-signature/);
    json(res, spec.full);
    await done();
  }
  await countIs('已选 2/7 轮');
  await click('pickHistory');
  for (const box of await boxes.all()) await box.check();
  await click('historyApply');
  await countIs('已选 7/7 轮');
  const manual = await send('逐个选满');
  json(manual.res, protocols[3].full);
  await done();
  await countIs('已选 7/8 轮');
  await click('pickHistory');
  await click('historyClear');
  await click('historyApply');
  await configure('openai_compatible', chatModel);
  await click('historySwitch');
  await countIs('已选 0/8 轮');
  const empty = await send('零轮');
  assert.deepEqual(empty.body.messages, [{ role: 'user', content: '零轮' }]);
  json(empty.res, { choices: [{ message: { content: reply } }], usage: { prompt_tokens: 0 } });
  await done();
  assert.equal(await label('usage'), '本次用量·输入0Token');
  await countIs('已选 0/9 轮');
  await click('pickHistory');
  await click('historyAll');
  await click('historyApply');
  const noTail = await send('无统计尾包');
  assert.equal(noTail.body.messages.length, 19);
  stream(noTail.res, chat({ content: reply }), chatEnd);
  await done(); // 服务未发送 [DONE]，也未主动关闭连接。
  noTail.res.end();
  assert(await el('usage').isHidden());
  await countIs('10 轮');
  const badTail = await send('统计尾包损坏');
  stream(badTail.res, chat({ content: reply }), chatEnd, '{"choices":[],"usage":');
  badTail.res.end();
  await done();
  assert(await el('usage').isHidden());
  assert.equal(await el('answer').textContent(), reply);
  assert.equal(await el('prompt').inputValue(), '');
  await countIs('11 轮');
  const lateError = await send('服务报错');
  stream(lateError.res, chat({ content: reply }), chatEnd, { error: { message: 'provider error' } });
  lateError.res.end();
  await done();
  assert.match(await el('failure').textContent(), /provider error/);
  await countIs('11 轮');
  const zero = await send('服务返回零值');
  json(zero.res, { choices: [{ message: { content: reply } }], usage: { prompt_tokens: 0, completion_tokens: 0 } });
  await done();
  assert.equal(await label('usage'), '服务返回·输入0·输出0Token（实际用量未知）');
  await countIs('12 轮');
  await fresh(true);
  assert.equal(await estimate(), 0);

  // 仅预览，不向官方接口发送。页面路由也会拒绝所有外部请求。
  await click('configure');
  await el('base').fill('https://api.openai.com/v1');
  await page.locator('#profile [type=submit]').click();
  await el('settings').waitFor({ state: 'hidden' });
  await el('prompt').fill('仅预览');
  const beforePreview = posts;
  for (const streaming of [true, false]) {
    if (!streaming) await click('stream');
    await click('peek');
    const preview = JSON.parse(await el('json').textContent());
    assert.deepEqual(preview.stream_options, streaming ? { include_usage: true } : undefined);
    await page.locator('#preview .dismiss').click();
  }
  assert.equal(posts, beforePreview);
  console.log('OK token estimates, usage, history selection and stream termination');
}

async function main() {
  let browser, page;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    browser = await chromium.connectOverCDP('http://127.0.0.1:9333', { noDefaults: true, timeout: 5000 });
    page = await browser.contexts()[0].newPage();
    await run(page, 'http://127.0.0.1:' + server.address().port);
  } finally {
    server.close();
    server.closeAllConnections();
    await page?.close();
    await browser?.close(); // connectOverCDP 只断开连接，保留用户的 Chrome 进程。
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
