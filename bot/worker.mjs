// JEF-TECH SOLAR ENERGY Telegram bot.
// Start: node bot/worker.mjs   (separate Railway service, Dockerfile.bot)
// Modes: JEF_BOT_MODE=check only verifies the token and prints the bot username; poll answers customers.
import http from 'node:http';
import path from 'node:path';
import {readFileSync, writeFileSync, mkdirSync, existsSync, renameSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wait = ms => new Promise(r => setTimeout(r, ms));

export function botConfig(env = process.env) {
  const token = env.JEF_BOT_TOKEN || '';
  const mode = env.JEF_BOT_MODE || 'check';
  if (!['check', 'poll'].includes(mode)) throw new Error('JEF_BOT_MODE must be "check" or "poll".');
  if (!/^\d{5,15}:[A-Za-z0-9_-]{30,}$/.test(token)) throw new Error('JEF_BOT_TOKEN: paste the bot token from @BotFather.');
  const origin = env.JEF_PUBLIC_ORIGIN || '';
  let u; try { u = new URL(origin); } catch { throw new Error('JEF_PUBLIC_ORIGIN: set the site address, e.g. https://name.up.railway.app'); }
  if (u.protocol !== 'https:' || u.origin !== origin) throw new Error('JEF_PUBLIC_ORIGIN: exact HTTPS address without a trailing slash.');
  const dataDir = env.JEF_BOT_DATA_DIR || '/data';
  if (!path.isAbsolute(dataDir)) throw new Error('JEF_BOT_DATA_DIR must be an absolute path, e.g. /data');
  return {token, mode, origin, dataDir, enabled: env.JEF_BOT_ENABLED === 'true', registerCommands: env.JEF_BOT_REGISTER_COMMANDS === 'true', port: Number(env.PORT || 0)};
}

export function texts(site, origin) {
  const shop = {text: '☀️ Open the solar shop', web_app: {url: origin}};
  const rows = [[shop]];
  if (site.telegram) rows.push([{text: '💬 JEF-TECH on Telegram', url: site.telegram}]);
  const keyboard = {inline_keyboard: rows};
  const phone = site.phoneDisplay || site.phone || '';
  return {
    start: {text: `Welcome to ${site.name} ☀️\n\nSolar panels, lithium batteries, charge controllers and professional installation for homes and businesses in Nigeria, with flexible payment plans.\n\nTap "Open the solar shop" to see products, size your system and build a quote list.${phone ? `\n\n📞 Call us: ${phone}` : ''}`, reply_markup: keyboard},
    shop: {text: 'Our products, packages and installation prices are in the shop below.', reply_markup: {inline_keyboard: [[shop]]}},
    contact: {text: `${site.name}${phone ? `\n📞 ${phone}` : ''}${site.telegram ? `\n💬 ${site.telegram}` : ''}\n\nSend us your quote list or tell us what you want to power, and we will reply with a price in naira.`, reply_markup: keyboard},
    other: {text: `Thanks for your message! This bot does not read chats.\n\nOpen the shop below, or message JEF-TECH directly on Telegram${phone ? ` or call ${phone}` : ''}.`, reply_markup: keyboard},
  };
}

export function createBot({token, origin, dataDir, site, fetchImpl = fetch, log = console}) {
  const T = texts(site, origin);
  const stateFile = path.join(dataDir, 'bot-state.json');
  let offset = 0;
  try { if (existsSync(stateFile)) offset = JSON.parse(readFileSync(stateFile, 'utf8')).offset || 0; } catch {}
  const saveOffset = () => { mkdirSync(dataDir, {recursive: true}); const tmp = stateFile + '.tmp'; writeFileSync(tmp, JSON.stringify({offset})); renameSync(tmp, stateFile); };

  async function api(method, params = {}, timeoutMs = 15000) {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(params), signal: AbortSignal.timeout(timeoutMs)});
    let body = {}; try { body = await res.json(); } catch {}
    if (!body.ok) { const e = new Error(`${method}: ${body.description || res.status}`); e.code = body.error_code || res.status; e.retryAfter = body.parameters && body.parameters.retry_after; throw e; }
    return body.result;
  }

  function reply(update) {
    const m = update.message;
    if (!m || !m.chat || m.chat.type !== 'private') return null;
    const cmd = (m.text || '').trim().split(/[\s@]/)[0].toLowerCase();
    const t = cmd === '/start' ? T.start : cmd === '/shop' ? T.shop : cmd === '/contact' ? T.contact : T.other;
    return {chat_id: m.chat.id, ...t, disable_web_page_preview: true};
  }

  async function check() {
    const me = await api('getMe');
    log.log(`JEF-TECH bot check passed. username: ${me.username}`);
    const hook = await api('getWebhookInfo');
    if (hook.url) log.log('Warning: this bot has a webhook set by another service. Polling will not start until it is removed in that service.');
    return me;
  }

  async function register() {
    await api('setMyCommands', {commands: [{command: 'start', description: 'Start'}, {command: 'shop', description: 'Open the solar shop'}, {command: 'contact', description: 'Call or message us'}]});
    await api('setChatMenuButton', {menu_button: {type: 'web_app', text: 'Shop', web_app: {url: origin}}});
    log.log('JEF-TECH bot commands and menu button registered.');
  }

  async function pollOnce() {
    const updates = await api('getUpdates', {offset, timeout: 25, allowed_updates: ['message']}, 35000);
    for (const u of updates) {
      const r = reply(u);
      if (r) { try { await api('sendMessage', r); } catch (e) { if (e.retryAfter) await wait(e.retryAfter * 1000); else log.error(`Reply failed: ${e.message}`); } }
      offset = u.update_id + 1;
      saveOffset();
    }
    return updates.length;
  }

  return {check, register, pollOnce, reply, api, get offset() { return offset; }};
}

function healthServer(port) {
  if (!port) return null;
  const s = http.createServer((req, res) => { res.writeHead(req.url === '/api/health' ? 200 : 404, {'Content-Type': 'application/json'}); res.end(req.url === '/api/health' ? '{"ok":true}' : '{}'); });
  s.listen(port, '0.0.0.0');
  return s;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let cfg;
  try { cfg = botConfig(); } catch (e) { console.error(e.message); healthServer(Number(process.env.PORT || 0)); setInterval(() => {}, 1 << 30); }
  if (cfg) {
    healthServer(cfg.port);
    const site = JSON.parse(readFileSync(path.join(root, 'public/site.json'), 'utf8'));
    const bot = createBot({...cfg, site});
    let stop = false;
    process.on('SIGTERM', () => { stop = true; setTimeout(() => process.exit(0), 1000).unref(); });
    process.on('SIGINT', () => { stop = true; setTimeout(() => process.exit(0), 1000).unref(); });
    (async () => {
      try { await bot.check(); } catch (e) { console.error(`JEF-TECH bot check failed: ${e.message}`); }
      if (cfg.mode !== 'poll') { console.log('Mode: check. Set JEF_BOT_MODE=poll and JEF_BOT_ENABLED=true to start answering clients.'); return; }
      if (!cfg.enabled) { console.log('Mode: poll, but JEF_BOT_ENABLED is not true. The bot is idle.'); return; }
      if (cfg.registerCommands) { try { await bot.register(); } catch (e) { console.error(`Register failed: ${e.message}`); } }
      console.log('JEF-TECH bot is polling. Clients get the listings button.');
      while (!stop) {
        try { await bot.pollOnce(); }
        catch (e) {
          if (e.code === 409) { console.error('Another process is already receiving updates for this bot (409). Stop it or use a different bot. Retrying in 60 s.'); await wait(60000); }
          else if (e.retryAfter) await wait(e.retryAfter * 1000);
          else { console.error(`Polling error: ${e.message}`); await wait(5000); }
        }
      }
    })();
    setInterval(() => {}, 1 << 30);
  }
}
