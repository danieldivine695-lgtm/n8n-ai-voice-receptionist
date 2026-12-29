// Runs the Code steps and key expressions inside workflow.json on sample data with mocked API answers. Run: npm test
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DateTime } = require('luxon');
const L = require('./logic');

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const load = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'workflow.json'), 'utf8'));
const $now = DateTime.fromISO('2026-12-23T12:00:00', { zone: 'Africa/Lagos' }); // 05:00 Wednesday in Chicago
const answer = (data, stop = 'end_turn') => ({ json: { type: 'message', stop_reason: stop, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(data) }] } });
const apiError = { json: { error: { message: 'overloaded' } } };

function checkWiring(wf) {
  const names = new Set(wf.nodes.map((n) => n.name));
  assert.equal(names.size, wf.nodes.length, wf.name + ': duplicate node names');
  for (const [from, c] of Object.entries(wf.connections)) {
    assert.ok(names.has(from), wf.name + ': unknown source ' + from);
    c.main.flat().forEach((t) => assert.ok(names.has(t.node), wf.name + ': unknown target ' + t.node));
  }
  wf.nodes.filter((n) => n.type.endsWith('.code')).forEach((n) => new AsyncFunction('$', '$input', '$json', '$now', n.parameters.jsCode));
  const ids = new Set(wf.nodes.map((n) => n.id));
  assert.equal(ids.size, wf.nodes.length, wf.name + ': duplicate node ids');
  wf.nodes.filter((n) => n.type.endsWith('.httpRequest') && n.parameters.authentication).forEach((n) => assert.ok(n.credentials, n.name + ' has no credential'));
}

async function run(wf, name, input, ctx, pairs = {}) {
  const n = wf.nodes.find((x) => x.name === name);
  assert.ok(n, 'no node ' + name);
  const fn = new AsyncFunction('$', '$input', '$json', '$now', n.parameters.jsCode);
  const self = { helpers: { getBinaryDataBuffer: async (i, key) => Buffer.from(input[i].binary[key].data, 'base64') } };
  const accessor = (i) => (node) => {
    const out = ctx[node];
    const pick = (k) => (pairs[node] ? pairs[node][k] : (out || [])[k]);
    return { all: () => out || [], first: () => (out || [])[0], isExecuted: !!out, item: pick(i), itemMatching: pick };
  };
  const $input = { all: () => input, first: () => input[0] };
  let out;
  if (n.parameters.mode === 'runOnceForEachItem') {
    out = [];
    for (let i = 0; i < input.length; i++) out.push(await fn.call(self, accessor(i), $input, input[i].json, $now));
  } else {
    out = await fn.call(self, accessor(0), $input, undefined, $now);
  }
  ctx[name] = out;
  return out;
}

function expr(wf, name, key, item, ctx, i = 0) {
  const n = wf.nodes.find((x) => x.name === name);
  const raw = key.split('.').reduce((o, k) => o[k], n.parameters);
  assert.ok(raw.startsWith('='), name + '.' + key + ' is not an expression');
  const $ = (node) => ({ first: () => ctx[node][0], all: () => ctx[node], item: ctx[node][i] });
  return raw.slice(1).replace(/\{\{([\s\S]+?)\}\}/g, (_, js) => {
    const v = new Function('$', '$json', '$now', 'return (' + js + ');')($, item.json, $now);
    return typeof v === 'string' ? v : JSON.stringify(v);
  });
}

let passed = 0;
const test = async (title, fn) => { await fn(); passed++; console.log('ok  ' + title); };

(async () => {
  const wf = load();
  checkWiring(wf);
  const ctx = {};
  await test('voice: sample calls are read as two tool calls and one end-of-call report', async () => {
    await run(wf, 'Settings', [], ctx);
    const samples = await run(wf, 'Sample calls', [], ctx);
    const msgs = await run(wf, 'Read Vapi message', samples, ctx);
    assert.deepEqual(msgs.map((m) => m.json.kind), ['tools', 'tools', 'report']);
    assert.equal(msgs[0].json.shop_id, 'lakeview');
    assert.equal(msgs[0].json.calls[0].name, 'check_open_now');
  });
  await test('voice: tools answer in the Vapi results format, after hours, request saved as requested', async () => {
    const msgs = ctx['Read Vapi message'];
    const out = await run(wf, 'Run tools', msgs.slice(0, 2), ctx);
    const r1 = out[0].json.response.results;
    assert.equal(r1[0].toolCallId, 'tc-1');
    assert.match(r1[0].result, /closed now\. It opens today at 07:30/);
    assert.match(r1[1].result, /\$149/);
    assert.ok(!/\n/.test(r1[1].result), 'results are single-line strings');
    const r2 = out[1].json;
    assert.equal(r2.rows.length, 1);
    assert.equal(r2.rows[0].callback_number, '+13125550199');
    assert.equal(r2.rows[0].status, 'requested');
    assert.equal(r2.rows[0].urgent, 'no');
    assert.equal(r2.rows[0].vehicle, '2017 Honda Accord');
    assert.match(r2.response.results[0].result, /not a confirmed booking/);
    assert.equal(r2.alerts.length, 0);
    const resp = JSON.parse(expr(wf, 'Answer Vapi', 'responseBody', out[1], ctx));
    assert.deepEqual(Object.keys(resp), ['results']);
    const rows = await run(wf, 'Requests to save', out, ctx);
    assert.equal(rows.length, 1);
    assert.equal((await run(wf, 'Staff alerts', out, ctx)).length, 0);
  });
  await test('voice: missing details are asked for, safety issues are urgent and alert staff', async () => {
    const base = ctx['Read Vapi message'][1].json;
    const call = (args) => ({ json: Object.assign({}, base, { calls: [{ id: 'tc-9', name: 'save_appointment_request', args }] }) });
    const out = await run(wf, 'Run tools', [
      call({ caller_name: 'Lee', callback_number: '3125550123', issue: 'oil change' }),
      call({ caller_name: 'Sam Ortiz', callback_number: '+1 312 555 0177', vehicle_make: 'Ford', vehicle_model: 'Escape', issue: 'My brakes went out on the highway, I am stranded' }),
    ], ctx);
    assert.match(out[0].json.response.results[0].error, /vehicle make and model/);
    assert.equal(out[0].json.rows.length, 0);
    assert.equal(out[1].json.rows[0].urgent, 'yes');
    assert.match(out[1].json.response.results[0].result, /not to drive the car/);
    const alerts = await run(wf, 'Staff alerts', out, ctx);
    assert.equal(alerts.length, 1);
    assert.equal(expr(wf, 'Gmail: alert staff', 'sendTo', alerts[0], ctx), 'service@lakeview-auto.example');
    assert.match(expr(wf, 'Gmail: alert staff', 'subject', alerts[0], ctx), /^URGENT/);
  });
  await test('voice: open hours on a weekday allow a transfer; Sunday is closed until Monday', async () => {
    const shop = ctx.Settings[0].json.SHOPS[0];
    assert.deepEqual(L.openStatus(shop, { day: 'tue', time: '10:15' }), { open: true, next_opening: 'tomorrow at 07:30', can_transfer: true });
    assert.equal(L.openStatus(shop, { day: 'sun', time: '11:00' }).next_opening, 'tomorrow at 07:30');
    assert.equal(L.openStatus(shop, { day: 'sat', time: '15:00' }).next_opening, 'Monday at 07:30');
    assert.equal(L.openStatus(ctx.Settings[0].json.SHOPS[1], { day: 'mon', time: '09:00' }).can_transfer, false);
  });
  await test('voice: end-of-call report becomes Claude call notes, staff email and a call row', async () => {
    const report = [ctx['Read Vapi message'][2]];
    const reqs = await run(wf, 'Ask Claude for call notes', report, ctx);
    assert.equal(reqs[0].json.request.model, 'claude-opus-5-6');
    assert.match(reqs[0].json.request.messages[0].content[0].text, /Jordan Reyes/);
    assert.equal(JSON.parse(expr(wf, 'Claude: write call notes', 'jsonBody', reqs[0], ctx)).output_config.format.type, 'json_schema');
    const notes = { caller_name: 'Jordan Reyes', callback_number: '+13125550199', vehicle: { year: '2017', make: 'Honda', model: 'Accord', mileage: '96,000' },
      reason: 'repair', issue: 'Grinding from the front brakes for three days', urgency: 'soon', appointment_requested: true,
      preferred_times: 'Thursday morning or any day after 3pm', callback_needed: true, summary: 'Jordan wants the front brakes checked. Drop-off. Call back to confirm a time.', unclear: null };
    const recs = await run(wf, 'Build call record', [answer(notes)], ctx);
    const r = recs[0].json;
    assert.equal(r.email.subject, 'Call summary: Jordan Reyes, 2017 Honda Accord');
    assert.match(r.email.body, /Not confirmed until the team calls back/);
    assert.match(r.email.body, /Recording: https:\/\/storage\.vapi\.example/);
    assert.equal(r.row.redacted, 'no');
    Object.values(r.row).forEach((v) => assert.equal(typeof v, 'string'));
    const failed = await run(wf, 'Build call record', [apiError], ctx);
    assert.match(failed[0].json.row.summary, /Summary failed/);
    assert.match(failed[0].json.email.body, /Transcript:\nAI: Thanks for calling/);
    const row = await run(wf, 'Call row', recs, ctx);
    assert.equal(row[0].json.call_id, 'call-demo-7f3a91');
  });
  await test('voice: nightly redaction and the Vapi assistant config', async () => {
    const v = await run(wf, 'Redaction values', [{ json: {} }], ctx);
    assert.deepEqual(v[0].json, { transcript: '[removed after 90 days]', recording_url: '', redacted: 'yes' });
    const cutoff = expr(wf, 'Remove old transcripts', 'filters.conditions.1.keyValue', v[0], ctx);
    assert.ok(cutoff.startsWith('2026-09-24'), cutoff);
    const a = (await run(wf, 'Vapi assistant setup (copy into Vapi)', [], ctx))[0].json;
    assert.deepEqual(a.model.tools.filter((t) => t.type === 'function').map((t) => t.function.name),
      ['check_open_now', 'get_shop_info', 'save_appointment_request', 'request_callback']);
    assert.ok(a.serverMessages.includes('end-of-call-report'));
  });

  await test('the workflow file is wired correctly, switched off and holds no saved credential', () => {
    const wf = require('./workflow.json');
    const names = new Set(wf.nodes.map((n) => n.name));
    assert.equal(names.size, wf.nodes.length, 'step names are unique');
    assert.equal(wf.active, false);
    for (const [from, outputs] of Object.entries(wf.connections)) {
      assert.ok(names.has(from), 'unknown step ' + from);
      for (const target of outputs.main.flat()) assert.ok(names.has(target.node), 'unknown step ' + target.node);
    }
    for (const n of wf.nodes) for (const c of Object.values(n.credentials || {})) assert.equal(c.id, null, n.name + ' carries a saved credential');
  });

  console.log('\n' + passed + ' tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
