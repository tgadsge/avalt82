import test from 'node:test';
import assert from 'node:assert/strict';
import {botConfig, texts, createBot} from '../bot/worker.mjs';

const site = {name: 'JEF-TECH SOLAR ENERGY', telegram: 'https://t.me/jeftechsolarenergy', phoneDisplay: '0706 779 7669'};
const token = '123456789:' + 'A'.repeat(35);

test('config checks token and HTTPS origin', () => {
  assert.throws(() => botConfig({JEF_BOT_TOKEN: 'x', JEF_PUBLIC_ORIGIN: 'https://a.up.railway.app'}), /JEF_BOT_TOKEN/);
  assert.throws(() => botConfig({JEF_BOT_TOKEN: token, JEF_PUBLIC_ORIGIN: 'http://a.up.railway.app'}), /JEF_PUBLIC_ORIGIN/);
  const c = botConfig({JEF_BOT_TOKEN: token, JEF_PUBLIC_ORIGIN: 'https://a.up.railway.app', JEF_BOT_MODE: 'poll', JEF_BOT_ENABLED: 'true'});
  assert.equal(c.mode, 'poll'); assert.equal(c.enabled, true);
});

test('start message opens the shop as a Mini App and shows the phone', () => {
  const T = texts(site, 'https://a.up.railway.app');
  assert.match(T.start.text, /JEF-TECH SOLAR ENERGY/);
  assert.match(T.start.text, /0706 779 7669/);
  assert.equal(T.start.reply_markup.inline_keyboard[0][0].web_app.url, 'https://a.up.railway.app');
  assert.equal(T.start.reply_markup.inline_keyboard[1][0].url, site.telegram);
});

test('replies to private messages only and picks the right text', async () => {
  const sent = [];
  const fetchImpl = async (url, opts) => {
    const method = url.split('/').pop(), body = JSON.parse(opts.body);
    if (method === 'getUpdates') return {json: async () => ({ok: true, result: [
      {update_id: 1, message: {chat: {id: 5, type: 'private'}, text: '/start'}},
      {update_id: 2, message: {chat: {id: 6, type: 'group'}, text: '/start'}},
      {update_id: 3, message: {chat: {id: 7, type: 'private'}, text: 'hello'}}]})};
    sent.push(body); return {json: async () => ({ok: true, result: {}})};
  };
  const bot = createBot({token, origin: 'https://a.up.railway.app', dataDir: '/tmp/jef-bot-test', site, fetchImpl, log: {log() {}, error() {}}});
  await bot.pollOnce();
  assert.equal(sent.length, 2);
  assert.match(sent[0].text, /Welcome/);
  assert.match(sent[1].text, /does not read chats/);
  assert.equal(bot.offset, 4);
});
