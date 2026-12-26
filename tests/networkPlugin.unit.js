'use strict';

const assert = require('assert');
const Network = require('../services/network');

function answering (content, seen = []) {
  return async (url, options) => {
    seen.push({ url: String(url), options });
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

function plugin (settings) {
  const network = new Network(Object.assign({ sensemaker: { enable: true, origin: 'https://sensemaker.io', agent: 'a'.repeat(64) } }, settings));
  network.errors = [];
  network.on('error', (error) => network.errors.push(String(error)));
  return network;
}

describe('services/network', function () {
  it('offers only the services that are on', function () {
    assert.deepStrictEqual(Object.keys(new Network({}).chatCommands), []);
    assert.deepStrictEqual(Object.keys(new Network({ hub: { enable: true } }).triggers), ['hub']);
    assert.deepStrictEqual(Object.keys(plugin().chatCommands), ['ask']);
  });

  it('sends the question, not who asked', async function () {
    const seen = [];
    const network = plugin({ fetch: answering('Hello <!channel>', seen) });
    const reply = await network.triggers.ask.value({ actor: 'slack/users/U123', object: 'hey !ask what is Fabric?' });
    assert.ok(reply.startsWith('Hello'));
    assert.ok(!reply.includes('<!'), 'no broadcast mention');
    assert.ok(seen[0].options.body.includes('what is Fabric?'));
    assert.ok(!seen[0].options.body.includes('U123'));
    assert.ok(!seen[0].options.body.includes('hey'));
  });

  it('makes one person wait and clips long answers', async function () {
    let now = 0;
    const network = plugin({ fetch: answering('x'.repeat(5000)), now: () => now });
    assert.ok((await network.ask('one', 'discord/users/1')).length <= 1900);
    await assert.rejects(network.ask('two', 'discord/users/1'), /Wait 10 s/);
    await network.ask('two', 'discord/users/2');
    now = 10000;
    await network.ask('two', 'discord/users/1');
    assert.strictEqual(network.report().sensemaker.answered, 3);
  });

  it('limits open questions', async function () {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const answer = answering('ok');
    const network = plugin({ maxConcurrent: 1, fetch: async (...args) => { await gate; return answer(...args); } });
    const first = network.ask('one', 'a/users/1');
    await assert.rejects(network.ask('two', 'a/users/2'), /Too many/);
    release();
    assert.strictEqual(await first, 'ok');
  });

  it('keeps failure detail for the operator', async function () {
    const network = plugin({ fetch: async () => { throw new Error('ECONNREFUSED secret-host'); } });
    let deferred = false;
    const reply = await network.chatCommands.ask.handler({ user: 'discord/users/1', options: { question: 'hi' }, defer: async () => { deferred = true; } });
    assert.ok(deferred);
    assert.strictEqual(reply, 'That did not work. Try again later.');
    assert.strictEqual(network.errors.length, 1);
  });
});
