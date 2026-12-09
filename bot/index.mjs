// The @tesseradesk bot on X.
// - Every POLL_SECONDS it reads new mentions and answers crypto questions (prices, markets, news).
// - At POST_HOURS_WIB (Jakarta time) it posts a short market update.
// Run: node index.mjs. Set DRY_RUN=1 to write the posts to the log without posting them.
import * as X from './x.mjs';
import * as S from './store.mjs';
import * as D from './data.mjs';
import * as AI from './ai.mjs';

const DRY = /^(1|true|yes)$/i.test(process.env.DRY_RUN || '');
const POLL = Math.max(60, Number(process.env.POLL_SECONDS) || 90) * 1000;
const HOURS = (process.env.POST_HOURS_WIB || '8,20').split(',').map(Number).filter((h) => h >= 0 && h < 24);
const PER_HOUR = Number(process.env.MAX_REPLIES_PER_HOUR) || 30;  // all replies together
const PER_USER = Number(process.env.MAX_REPLIES_PER_USER_HOUR) || 3; // one person
const log = (...a) => console.log(new Date().toISOString(), ...a);
const hour = () => new Date().toISOString().slice(0, 13);

let self = null;
const STARTED = Date.now();

async function answer(t){
  if (t.author_id === self.id) return 'own post';
  if ((t.referenced_tweets || []).some((r) => r.type === 'retweeted')) return 'retweet';
  const question = String(t.text).replace(/(^|\s)@\w+/g, ' ').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
  if (question.length < 2) return 'no question';
  if (!(await S.claim('tb:done:' + t.id, 14 * 86400))) return 'already answered';
  const userKey = 'tb:rate:' + t.author_id + ':' + hour(), allKey = 'tb:rate:all:' + hour();
  if (Number(await S.get(userKey)) >= PER_USER) return 'this person reached the hourly limit';
  if (Number(await S.get(allKey)) >= PER_HOUR) return 'hourly limit reached';
  const ctx = await D.context(question);
  const text = await AI.reply(question.slice(0, 500), ctx.text);
  if (!text) return 'no safe answer';
  if (DRY) { await S.count(userKey, 7200); await S.count(allKey, 7200); log('[dry run] would reply to', t.id, ':', text); return 'dry run'; }
  try { await X.post(text, t.id); } catch (e) { await S.del('tb:done:' + t.id); throw e; } // let the next round try again
  await S.count(userKey, 7200); await S.count(allKey, 7200); // only replies that were posted count toward the limits
  log('replied to', t.id, '(' + ctx.coins.join(',') + '):', text);
  return 'replied';
}

async function checkMentions(){
  const since = await S.get('tb:since');
  const list = await X.mentions(self.id, since);
  if (!list.length) return;
  const newest = list.reduce((a, t) => (BigInt(t.id) > BigInt(a) ? t.id : a), since || '0');
  // First run (nothing remembered yet): answer only mentions made after the bot started, never an old backlog.
  const fresh = since ? list : list.filter((t) => Date.parse(t.created_at) >= STARTED - 60_000);
  if (!since && fresh.length < list.length) log('first run: skipping', list.length - fresh.length, 'mention(s) from before the bot started');
  // oldest first. If answering fails (X or the AI is down), stop there so the next round tries that mention again;
  // after 3 failed tries it is skipped so one bad mention cannot hold up the rest.
  let upTo = since;
  for (const t of fresh.slice().sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))) {
    try { log('mention', t.id, '→', await answer(t)); }
    catch (e) {
      const tries = await S.count('tb:fail:' + t.id, 86400);
      log('mention', t.id, 'failed (try ' + tries + ' of 3):', e.message);
      if (tries < 3) break;
    }
    upTo = t.id;
  }
  if (!since && upTo === since && fresh.length === 0) upTo = newest; // only old mentions: start after them
  if (upTo !== since) await S.set('tb:since', upTo);
}

async function maybeDigest(){
  const now = new Date(Date.now() + 7 * 3600_000); // Jakarta time
  if (!HOURS.includes(now.getUTCHours())) return; // once, at the first check inside each chosen hour
  const slot = 'tb:digest:' + now.toISOString().slice(0, 13);
  if (!(await S.claim(slot, 2 * 86400))) return;
  const ctx = await D.context('');
  const text = await AI.digest(ctx.text);
  if (!text) { log('digest: nothing safe to post'); return; }
  if (DRY) { log('[dry run] would post digest:', text); return; }
  try { await X.post(text); log('posted digest:', text); } catch (e) { await S.del(slot); throw e; }
}

let backoff = 0;
async function tick(){
  if (backoff > Date.now()) return;
  for (const [name, fn] of [['mentions', checkMentions], ['digest', maybeDigest]]) {
    try { await fn(); }
    catch (e) {
      log(name, 'error:', e.message);
      if (e.status === 429) { backoff = e.reset ? e.reset * 1000 : Date.now() + 15 * 60_000; log('rate limited by X until', new Date(backoff).toISOString()); return; }
    }
  }
}

async function main(){
  const lack = [...(process.env.ANTHROPIC_API_KEY || '').trim() ? [] : ['ANTHROPIC_API_KEY'], ...X.missing()];
  if (lack.length) { console.error('Missing setting(s):', lack.join(', ')); process.exit(1); }
  if (X.mode() === 'oauth2' && !S.hasStore()) console.error('Warning: without KV_REST_API_URL and KV_REST_API_TOKEN the renewed X sign-in is kept in memory only, and after a restart the bot needs a fresh X_REFRESH_TOKEN.');
  self = await X.me();
  log(`running as @${self.username} (${self.id})${DRY ? ', DRY RUN: nothing will be posted' : ''}; sign-in: ${X.mode() === 'oauth1' ? 'OAuth 1.0a' : 'OAuth 2.0'}; store: ${S.hasStore() ? 'Redis' : 'memory only'}; digests at ${HOURS.join(', ')}:00 WIB; X list: ${process.env.X_LIST_ID || 'none'}`);
  await tick();
  setInterval(tick, POLL);
  setInterval(() => log('X reads so far:', JSON.stringify(X.reads)), 6 * 3600_000);
}
main().catch((e) => { console.error('could not start:', e.message); process.exit(1); });
