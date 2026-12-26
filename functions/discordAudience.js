'use strict';

const MEMBER_CACHE_MS = 5 * 60 * 1000;

function httpError (status, message) {
  return Object.assign(new Error(message), { status });
}

/**
 * A campaign audience from the Discord servers the bot is in (see `Campaigns#audience`): members
 * who are not bots, narrowed by the campaign's server and role filters. A member list is reused
 * for a few minutes, so sending right after a preview does not ask Discord again.
 * @param {Function} getClient Returns the discord.js client, or null while disconnected.
 * @returns {Function} `(filter, campaign) => people`
 */
function discordAudience (getClient) {
  const lists = new Map();

  async function membersOf (guild) {
    const id = String(guild.id);
    const known = lists.get(id);
    if (known && Date.now() - known.at < MEMBER_CACHE_MS) return known.members;
    let fetched;
    try {
      fetched = await guild.members.fetch();
    } catch (error) {
      throw httpError(429, `Discord would not list the members of ${guild.name}. Try again in a little while.`);
    }
    const members = [...fetched.values()];
    lists.set(id, { at: Date.now(), members });
    return members;
  }

  return async (filter, campaign) => {
    const client = getClient();
    if (!client || !client.guilds) throw httpError(503, 'Discord is not connected right now.');
    const owner = campaign && campaign.owner;
    const wanted = owner && owner.kind === 'guild' ? [String(owner.guildId)] : filter.guilds;
    const guilds = [...client.guilds.cache.values()];

    const excluded = new Set();
    for (const guild of guilds.filter((entry) => filter.excludeGuilds.includes(String(entry.id)))) {
      for (const member of await membersOf(guild)) excluded.add(String(member.id));
    }

    const people = [];
    for (const guild of guilds) {
      const id = String(guild.id);
      if (filter.excludeGuilds.includes(id) || (wanted.length && !wanted.includes(id))) continue;
      for (const member of await membersOf(guild)) {
        const user = member.user || {};
        if (user.bot || excluded.has(String(member.id))) continue;
        const roles = member.roles && member.roles.cache ? [...member.roles.cache.keys()].map(String) : [];
        if (filter.roles.length && !filter.roles.some((role) => roles.includes(role))) continue;
        if (filter.excludeRoles.some((role) => roles.includes(role))) continue;
        const display = member.displayName || user.globalName || user.username || null;
        people.push({
          target: `discord/users/${member.id}`,
          name: display && user.username && display.toLowerCase() !== user.username.toLowerCase() ? `${display} (@${user.username})` : display,
          source: id,
          sourceName: guild.name
        });
      }
    }
    return people;
  };
}

/**
 * Servers and roles to filter by.
 * @param {Object|null} client discord.js client
 * @returns {Array<Object>} `[{ id, name, members, roles: [{ id, name }] }]`
 */
function discordServers (client) {
  if (!client || !client.guilds) return [];
  return [...client.guilds.cache.values()].map((guild) => ({
    id: String(guild.id),
    name: guild.name,
    members: guild.memberCount || null,
    roles: [...((guild.roles && guild.roles.cache) || new Map()).values()]
      .filter((role) => String(role.id) !== String(guild.id) && !role.managed)
      .sort((a, b) => b.position - a.position)
      .map((role) => ({ id: String(role.id), name: role.name }))
  }));
}

module.exports = { discordAudience, discordServers };
