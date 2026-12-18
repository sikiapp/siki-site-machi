import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'

import { isShownHost } from '@romtenma/siki-site-plugin-sdk'
import { createTestContext, readManifest, runArchive, runReply, runResolveUrl, runThread, runThreadList } from '@romtenma/siki-site-plugin-sdk/testing'
import plugin, { ARCHIVE_RES_COUNT, datUrl, parseArchiveThreads, replyForm, siteTime, WRITE_URL } from '../src/index'

// Answers are built here in the form machi.to serves them (December 2026) rather than
// copied, so the tests hold no one's posts.

const { manifest, errors } = readManifest(join(__dirname, '..'))
const domains = manifest?.domains ?? []
const KEY = '1765201177'
const board = { type: 'board', host: 'machi.to', board: 'tokyo' } as const
const thread = { type: 'thread', host: 'machi.to', board: 'tokyo', threadkey: KEY } as const

const datLine = (num: number, opts: { name?: string, mail?: string, id?: string, body?: string, title?: string, host?: string, at?: string } = {}) =>
  [num, opts.name ?? '東京都名無区民', opts.mail ?? '', `${opts.at ?? '2026/12/16(水) 06:56:57'}${opts.id === '' ? '' : ` ID:${opts.id ?? 'r4QQaBJA'}`}`,
    opts.body ?? `post ${num}`, opts.title ?? '', opts.host ?? 'p1-ipxg1.tokyo.example.ne.jp'].join('<>')

test('the manifest is valid and declares replies only', () => {
  assert.deepEqual(errors, [])
  assert.equal(manifest?.id, 'machi')
  assert.deepEqual(manifest?.domains, ['machi.to'])
  assert.deepEqual(manifest?.post, { reply: true })
})

test('URLs resolve to the host machi.to with the built-in interpreter\'s keys', async () => {
  const ctx = createTestContext()
  const resolve = async (url: string) => (await runResolveUrl(plugin, url, ctx, domains))
  assert.deepEqual((await resolve('https://machi.to/tokyo/')).ref, board)
  assert.deepEqual((await resolve('https://tokyo.machi.to/tokyo')).ref, board)
  assert.deepEqual((await resolve(`https://machi.to/bbs/read.cgi/tokyo/${KEY}/`)).ref, thread)
  assert.deepEqual((await resolve(`http://tokyo.machi.to/bbs/read.cgi/tokyo/${KEY}/372`)).ref, { ...thread, res: 372 })
  assert.deepEqual((await resolve(`https://machi.to/bbs/json.cgi/tokyo/${KEY}/100-200`)).ref, { ...thread, res: 100 })
  assert.deepEqual((await resolve(`https://machi.to/bbs/read.cgi/tokyo/${KEY}/l50`)).ref, thread)
  for (const url of ['https://machi.to/', 'https://machi.to/bbs/', 'https://machi.to/test/', 'https://machi.to/sp/', 'https://www.machi.to/info.htm',
    'https://machi.to/tokyo/kako/2024.html', 'https://machi.to/bbs/read.cgi/tokyo/12345/']) {
    assert.equal((await resolve(url)).ref, null, url)
  }
  assert.equal((await resolve(`https://machi.to/bbs/read.cgi/tokyo/${KEY}/`)).error, undefined)

  assert.equal(plugin.buildUrl(board), 'https://machi.to/tokyo/')
  assert.equal(plugin.buildUrl(thread), `https://machi.to/bbs/read.cgi/tokyo/${KEY}/`)
  assert.equal(plugin.buildUrl({ ...thread, res: 5 }), `https://machi.to/bbs/read.cgi/tokyo/${KEY}/5`)
})

test('board settings come from the built-in interpreter\'s table', async () => {
  const ctx = createTestContext()
  assert.deepEqual(await plugin.getBoardInfo!(board, ctx), { title: '東京', noname: '東京都名無区民', threadLimit: 1000 })
  assert.deepEqual(await plugin.getBoardInfo!({ ...board, board: 'kanto' }, ctx), { title: '関東', noname: '利根っこ', threadLimit: 1000 })
  assert.deepEqual(await plugin.getBoardInfo!({ ...board, board: 'newboard' }, ctx), { title: 'newboard', noname: 'まちっこ', threadLimit: 1000 })
})

test('the thread list reads the offlaw subject lines', async () => {
  const ctx = createTestContext({ routes: {
    'https://machi.to/bbs/offlaw.cgi/2/tokyo/': ['1<>1268648668<>まちBBS 東京23区板掲示板の使い方(18)', `2<>${KEY}<>駅前 &amp; 商店街 vol.023(372)`, '3<>bad<>x(1)', `4<>${KEY}<>dup(1)`, ''].join('\n'),
    'https://machi.to/bbs/offlaw.cgi/2/nosuch/': '<ERROR>サブジェクトリストを読めません</ERROR>',
  } })
  const { rows, warnings } = await runThreadList(plugin, board, ctx)
  assert.deepEqual(warnings, [])
  assert.deepEqual(rows, [
    { threadkey: '1268648668', title: 'まちBBS 東京23区板掲示板の使い方', resCount: 18, createdAt: 1268648668000 },
    { threadkey: KEY, title: '駅前 & 商店街 vol.023', resCount: 372, createdAt: Number(KEY) * 1000 },
  ])
  assert.equal(ctx.requests[0].init.encoding, 'cp932')
  await assert.rejects(plugin.getThreadList({ ...board, board: 'nosuch' }, ctx), (e: any) => e.code === 'not_found')
})

test('a thread keeps names, mail, ID, the poster host and the site numbers; skipped numbers are deleted posts', async () => {
  const lines = [
    datLine(1, { name: '<font color=#FF0000>まちBBS東京23区板φ</font>', title: '駅前 vol.023', host: 'MODERATOR', at: '2025/12/08(月) 22:39:37', body: '&gt;&gt;980<br>本文' }),
    datLine(2, { mail: 'sage', host: '93DC:3CE0:CBB5:04CC' }),
    datLine(4, { id: '', host: '' }),
  ]
  const ctx = createTestContext({ routes: { [datUrl('tokyo', KEY)]: lines.join('\n') + '\n' } })
  const { page, text, warnings } = await runThread(plugin, thread, ctx)
  assert.deepEqual(warnings, [])
  assert.equal(page.title, '駅前 vol.023')
  assert.deepEqual(page.posts.map(p => p.num), [1, 2, 3, 4])
  const [first, second, third, fourth] = page.posts
  assert.equal(first.name, '<font color=#FF0000>まちBBS東京23区板φ</font>')
  assert.equal(first.body, '&gt;&gt;980<br>本文')
  assert.equal(first.dateText, '2025/12/08(月) 22:39:37')
  assert.equal(first.postedAt, Date.UTC(2025, 11, 8, 13, 39, 37))
  assert.equal(first.id, 'r4QQaBJA')
  assert.equal(first.host, 'MODERATOR')
  assert.equal(isShownHost(first.host), false, 'MODERATOR does not turn on the IP warning')
  assert.equal(second.mail, 'sage')
  assert.equal(isShownHost(second.host), true)
  assert.deepEqual(third, { num: 3, name: '', body: '', deleted: true })
  assert.equal(fourth.id, undefined)
  assert.equal(fourth.host, undefined)
  const cols = text.split('\n').map(l => l.split('<>'))
  assert.equal(cols[0][10], 'MODERATOR', 'the host is the last dat column')
  assert.equal(cols[1][10], '93DC:3CE0:CBB5:04CC')
  assert.equal(cols[3].length, 7)
})

test('an update reads only the posts after the stored ones', async () => {
  const routes: Record<string, string> = {
    [datUrl('tokyo', KEY, 371)]: [datLine(371), datLine(373)].join('\n'),
    [datUrl('tokyo', KEY, 374)]: '',
    [datUrl('tokyo', KEY)]: [datLine(1, { title: 't' }), datLine(2)].join('\n'),
    [datUrl('tokyo', '1600000001')]: '<ERROR>スレッドを発見できません</ERROR>',
  }
  const ctx = createTestContext({ routes })
  const update = await runThread(plugin, thread, ctx, { knownCount: 370 })
  assert.deepEqual(ctx.requests.map(r => r.url), [`https://machi.to/bbs/offlaw.cgi/2/tokyo/${KEY}/371-`])
  assert.deepEqual(update.page.posts.map(p => [p.num, !!p.deleted]), [[371, false], [372, true], [373, false]])
  assert.match(update.text, /^%%IDX_OFFSET=370%%371<>/)

  await assert.rejects(plugin.getThread(thread, { knownCount: 373, retry: false }, ctx), (e: any) => e.code === 'unchanged')
  const retry = await runThread(plugin, thread, ctx, { knownCount: 373, retry: true })
  assert.equal(retry.page.posts.length, 2, 'a retry reads the whole thread')

  const missing = { ...thread, threadkey: '1600000001' }
  await assert.rejects(plugin.getThread(missing, { knownCount: 0, retry: false }, ctx), (e: any) => e.code === 'not_found')
  await assert.rejects(plugin.getThread(missing, { knownCount: 10, retry: false }, ctx), (e: any) => e.code === 'gone')
})

const logHtml = (years: number[]) => `<html><body><div class="list-group">${years.map(y =>
  `<a href="/tokyo/kako/${y}.html" class="list-group-item"><h6 class='mb-1'>${y}年</h6></a><br>`).join('\n')}
<a href="/">過去ログ倉庫 - まちBBS東京23区掲示板</a></div></body></html>`

const yearHtml = (threads: [string, string][]) => `<html><body>
【2024年1月12日～2024年1月23日】<br>
${threads.map(([key, title]) => `<a href=/bbs/read.cgi/tokyo/${key}/>${title}</a><br>`).join('\n')}
<a href=/bbs/read.cgi/kanto/1700000009/>other board</a><br>
</body></html>`

test('the past-log warehouse lists the years newest first and the threads of the chosen year', async () => {
  const ctx = createTestContext({ routes: {
    'https://machi.to/tokyo/log.html': logHtml([2000, 2023, 2024]),
    'https://machi.to/tokyo/kako/2024.html': yearHtml([['1705309384', '★錦糸町 PART 99★'], ['1706110411', '池袋 &amp; 大塚 (1001)']]),
    'https://machi.to/tokyo/kako/2000.html': yearHtml([['960000000', '2000年のスレ']]),
    'https://machi.to/kana/log.html': '<html><body>なし</body></html>',
  } })
  const first = await runArchive(plugin, board, ctx, 0)
  assert.deepEqual(first.warnings, [])
  assert.equal(first.page, 2024)
  assert.deepEqual(first.ranges, [{ page: 2024, label: '2024年' }, { page: 2023, label: '2023年' }, { page: 2000, label: '2000年' }])
  assert.deepEqual(first.threads, [
    { threadkey: '1705309384', title: '★錦糸町 PART 99★', resCount: ARCHIVE_RES_COUNT },
    { threadkey: '1706110411', title: '池袋 & 大塚', resCount: 1001 },
  ])

  const old = await runArchive(plugin, board, ctx, 2000)
  assert.equal(old.page, 2000)
  assert.deepEqual(old.threads.map(t => t.threadkey), ['960000000'])

  const missingYear = await runArchive(plugin, board, ctx, 2023)
  assert.equal(missingYear.page, 2023)
  assert.deepEqual(missingYear.threads, [], 'a year page the site does not serve lists nothing')
  assert.equal((await runArchive(plugin, board, ctx, 1999)).page, 2024, 'an unknown page shows the newest year')
  assert.deepEqual((await runArchive(plugin, { ...board, board: 'kana' }, ctx)).ranges, [])

  assert.deepEqual(parseArchiveThreads(`<a href="https://tokyo.machi.to/bbs/read.cgi/tokyo/1705309384/">t</a>`, 'tokyo').map(t => t.threadkey), ['1705309384'])
})

test('a reply goes to write.cgi in Shift_JIS with the built-in interpreter\'s fields', async () => {
  const done = { url: `https://machi.to/bbs/read.cgi/tokyo/${KEY}/`, text: '<html><head><title>駅前</title></head></html>' }
  const ctx = createTestContext({ domains, routes: { [`POST ${WRITE_URL}`]: done } })
  const result = await runReply(plugin, thread, ctx, { name: '名無し', mail: 'sage', message: '1行目\n〜と～' }, domains)
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(result.result, { status: 'posted' })
  const [send] = ctx.sends
  assert.equal(send.url, 'https://machi.to/bbs/write.cgi')
  assert.equal(send.init.method, 'POST')
  assert.equal(send.init.encoding, 'cp932')
  assert.equal(send.init.headers?.referer, `https://machi.to/bbs/read.cgi/tokyo/${KEY}/`)
  const body = send.init.body as Record<string, string>
  assert.deepEqual(Object.keys(body), ['submit', 'TIME', 'READ', 'CC', 'NAME', 'MAIL', 'MESSAGE', 'BBS', 'KEY'])
  assert.deepEqual({ ...body, TIME: '' }, {
    submit: '書き込む', TIME: '', READ: 'TRUE', CC: 'あ', NAME: '名無し', MAIL: 'sage', MESSAGE: '1行目\n&#12316;と&#12316;', BBS: 'tokyo', KEY,
  })
  assert.ok(Math.abs(Number(body.TIME) - Date.now() / 1000) < 5)
  assert.equal(replyForm(thread, { name: '', mail: '', message: '', confirmed: false }, 1797000000999).TIME, '1797000000')
})

test('write.cgi answers become posted, the site error, or an unconfirmed error that is logged', async () => {
  const reply = async (answer: { status?: number, url?: string, text?: string, headers?: Record<string, string> }) => {
    const ctx = createTestContext({ domains, routes: { [`POST ${WRITE_URL}`]: answer } })
    return { ...(await runReply(plugin, thread, ctx, { message: 'x' }, domains)), logs: ctx.logs }
  }
  const error = await reply({ text: '<html><body>\n<div align="left"><b> 本文がありません！</b><br></div>\n</body></html>' })
  assert.deepEqual(error.result, { status: 'error', message: '本文がありません！' })
  assert.deepEqual((await reply({ text: '<p>The document has moved <a href="./read.cgi?BBS=tokyo">here</a></p>' })).result, { status: 'posted' })
  assert.deepEqual((await reply({ text: '<link rel="canonical" href="https://machi.to/bbs/read.cgi/tokyo/1765201177/">' })).result, { status: 'posted' })
  assert.deepEqual((await reply({ status: 302, text: '', headers: { Location: `./read.cgi/tokyo/${KEY}/` } })).result, { status: 'posted' })
  const other = await reply({ status: 200, url: WRITE_URL, text: '<html><head><title>何か</title></head></html>' })
  assert.deepEqual(other.result, { status: 'error', message: '書き込めたか確かめられませんでした（HTTP 200）' })
  assert.equal(other.logs.length, 1)
  assert.match(String(other.logs[0].args[0]), /write\.cgi answered HTTP 200 .*\(何か\)/)
})

test('siteTime reads the site\'s Japan time', () => {
  assert.equal(siteTime('2026/12/16(水) 06:56:57'), Date.UTC(2026, 11, 15, 21, 56, 57))
  assert.equal(siteTime('2026/1/2 3:04:05'), Date.UTC(2026, 0, 1, 18, 4, 5))
  assert.equal(siteTime('Over 1000 Thread'), undefined)
})
