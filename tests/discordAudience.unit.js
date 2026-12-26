'use strict';

const assert = require('assert');
const { discordAudience, discordServers } = require('../functions/discordAudience');

const member = (id, roles = [], bot = false) => ({
  id, displayName: `Nick ${id}`, user: { username: `user${id}`, bot }, roles: { cache: new Map(roles.map((role) => [role, {}])) }
});
const guild = (id, members) => {
  const entry = { id, name: `Server ${id}`, fetches: 0 };
  entry.members = { fetch: async () => { entry.fetches++; return new Map(members.map((one) => [one.id, one])); } };
  return entry;
};
const filter = (extra) => Object.assign({ guilds: [], excludeGuilds: [], roles: [], excludeRoles: [] }, extra);

describe('functions/discordAudience', function () {
  const one = guild('1', [member('10', ['a']), member('11', ['a', 'b']), member('12', [], true)]);
  const two = guild('2', [member('20'), member('10')]);
  const client = { guilds: { cache: new Map([['1', one], ['2', two]]) } };
  const audience = discordAudience(() => client);
  const ids = async (extra, campaign) => (await audience(filter(extra), campaign)).map((person) => person.target.split('/').pop());

  it('filters by server and role, and leaves bots out', async function () {
    assert.deepStrictEqual(await ids({ guilds: ['1'] }), ['10', '11']);
    assert.deepStrictEqual(await ids({ roles: ['a'], excludeRoles: ['b'] }), ['10']);
    assert.deepStrictEqual(await ids({ excludeGuilds: ['2'] }), ['11']);
    assert.deepStrictEqual(await ids({ guilds: ['1'] }, { owner: { kind: 'guild', guildId: '2' } }), ['20', '10']);
    assert.strictEqual(one.fetches, 1, 'the member list is reused');
  });

  it('says so while disconnected', async function () {
    await assert.rejects(discordAudience(() => null)(filter(), null), (error) => error.status === 503);
    assert.deepStrictEqual(discordServers(null), []);
  });
});
