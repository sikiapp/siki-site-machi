// Siki site plugin for まちBBS (machi.to).
//
//   https://machi.to/<board>/                            → board
//   https://machi.to/bbs/read.cgi/<board>/<key>/[<n>]    → thread [post n]
//   <area>.machi.to hosts and json.cgi are read the same way, as the built-in interpreter did.
//
// Every reference uses the host machi.to, as the built-in interpreter did, so its logs
// (site machi.to, board <board>, thread <key>, posts numbered as the site numbers them)
// continue.
//
// Reading: offlaw.cgi/2 serves subject lines (<rank><><key><><title>(<count>)) and dat lines
// (num<>name<>mail<>date ID:x<>body<>title<>host); /<n>- reads from post n on. The last
// column is the poster's host (or MODERATOR), which Siki shows and warns about.
// Past log: /<board>/log.html lists the years, /<board>/kako/<year>.html their threads.
// Writing: replies to /bbs/write.cgi in Shift_JIS with the built-in interpreter's fields.
// The site does not let readers start threads (the built-in had postable_thread: false).

import type {
  ArchivePage, BoardInfo, BoardRef, FetchResult, Post, PostContext, PostDraft, PostResult,
  SiteContext, SitePlugin, SiteRef, ThreadFetchOptions, ThreadPage, ThreadRef, ThreadRow,
} from '@romtenma/siki-site-plugin-sdk'

export const HOST = 'machi.to'
const ORIGIN = `https://${HOST}`
const ENCODING = 'cp932'
/** The built-in's BBS_THREAD_STOP. */
const THREAD_LIMIT = 1000
/** Past-log pages give no post counts; the built-in listed those threads as full. */
export const ARCHIVE_RES_COUNT = 1000
const DEFAULT_NONAME = 'まちっこ'

/** The boards and their anonymous names, as the built-in interpreter had them (checked 2026-12-16). */
export const BOARDS: Record<string, { title: string, noname: string }> = {
  tawara: { title: '会議室', noname: 'まちっこ' },
  hokkaidou: { title: '北海道', noname: 'なまら道産子' },
  touhoku: { title: '東北', noname: 'ゆきんこ' },
  kousinetu: { title: '北陸・甲信越', noname: 'StayHome続行中の雪ん子' },
  kanto: { title: '関東', noname: '利根っこ' },
  tokyo: { title: '東京', noname: '東京都名無区民' },
  tama: { title: '多摩', noname: '多摩っこ' },
  kana: { title: '神奈川', noname: '神奈さん' },
  toukai: { title: '東海', noname: '東海子' },
  kinki: { title: '近畿', noname: '近畿人' },
  osaka: { title: '大阪', noname: 'ななしやねん' },
  cyugoku: { title: '中国', noname: '名無しなんじゃ' },
  sikoku: { title: '四国', noname: 'お遍路さん' },
  kyusyu: { title: '九州', noname: '名無しでよか？' },
  okinawa: { title: '沖縄', noname: 'ちゅらさん' },
}

const BOARD_RE = /^[A-Za-z0-9_]{1,32}$/
/** First-level paths that are not boards (test and sp are the built-in's ignore_board). */
const NOT_BOARDS = new Set(['bbs', 'test', 'sp', 'cdn-cgi', 'img', 'image', 'images', 'js', 'css'])
const KEY_RE = /^\d{9,10}$/

const boardOk = (board: string) => BOARD_RE.test(board) && !NOT_BOARDS.has(board.toLowerCase())
const threadOk = (ref: ThreadRef) => ref.host === HOST && boardOk(ref.board) && KEY_RE.test(ref.threadkey)
const isMachiHost = (host: string) => host === HOST || /^[a-z0-9-]+\.machi\.to$/.test(host)

export const boardUrl = (board: string) => `${ORIGIN}/${board}/`
export const threadUrl = (board: string, key: string, res?: number) => `${ORIGIN}/bbs/read.cgi/${board}/${key}/${res ? res : ''}`
export const subjectUrl = (board: string) => `${ORIGIN}/bbs/offlaw.cgi/2/${board}/`
export const datUrl = (board: string, key: string, from = 1) => `${ORIGIN}/bbs/offlaw.cgi/2/${board}/${key}/${from > 1 ? `${from}-` : ''}`
export const archiveListUrl = (board: string) => `${ORIGIN}/${board}/log.html`
export const archiveYearUrl = (board: string, year: number) => `${ORIGIN}/${board}/kako/${year}.html`
export const WRITE_URL = `${ORIGIN}/bbs/write.cgi`

const decodeEntities = (s: string) => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')

/** Plain text of an HTML fragment, on one line. */
export const plainText = (html: string) => decodeEntities(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()

/** The message of an offlaw error answer (<ERROR>…</ERROR>, served with HTTP 200), if it is one. */
export function siteError(text: string): string | undefined {
  const m = text.match(/^\s*<ERROR>([\s\S]*?)<\/ERROR>/)
  return m ? plainText(m[1]) || 'ERROR' : undefined
}

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']
const pad = (n: number) => String(n).padStart(2, '0')

/** "2026/12/16(水) 06:56:57" in Japan time, as milliseconds. */
export function siteTime(text: string): number | undefined {
  const m = text.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})(?:\([^)]*\))?\s+(\d{1,2}):(\d{2}):(\d{2})/)
  if (!m) return
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]) - 9, Number(m[5]), Number(m[6]))
  return Number.isFinite(ms) ? ms : undefined
}

/** Subject lines of offlaw.cgi/2/<board>/. */
export function parseSubject(text: string): ThreadRow[] {
  const rows: ThreadRow[] = []
  const seen = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    const cols = line.split('<>')
    if (cols.length < 3) continue
    const threadkey = cols[1].trim()
    if (!KEY_RE.test(threadkey) || seen.has(threadkey)) continue
    const m = cols.slice(2).join('<>').match(/^(.*?)\s*\((\d+)\)\s*$/)
    const title = plainText(m ? m[1] : cols[2])
    if (!title) continue
    seen.add(threadkey)
    rows.push({ threadkey, title, resCount: m ? Number(m[2]) : 0, createdAt: Number(threadkey) * 1000 })
  }
  return rows
}

export type DatThread = { title?: string, posts: Post[] }

/**
 * Dat lines of offlaw.cgi/2/<board>/<key>/[<from>-]. Numbers the site skipped (deleted
 * posts) from `from` up to the last post become deleted posts.
 */
export function parseDat(text: string, from = 1): DatThread {
  const byNum = new Map<number, Post>()
  let title: string | undefined
  for (const line of text.split(/\r?\n/)) {
    const cols = line.split('<>')
    if (cols.length < 5) continue
    const num = Number(cols[0])
    if (!Number.isInteger(num) || num < 1 || byNum.has(num)) continue
    const date = cols[3].trim()
    const idMatch = date.match(/^(.*?)\s*ID:(\S+)\s*$/)
    const dateText = (idMatch ? idMatch[1] : date).trim()
    const post: Post = { num, name: cols[1], mail: cols[2], body: cols[4], dateText }
    const postedAt = siteTime(dateText)
    if (postedAt !== undefined) post.postedAt = postedAt
    if (idMatch) post.id = idMatch[2]
    const host = cols[6]?.trim()
    if (host) post.host = host
    if (num === 1 && cols[5]?.trim()) title = plainText(cols[5])
    byNum.set(num, post)
  }
  const posts: Post[] = []
  if (byNum.size) {
    const last = Math.max(...byNum.keys())
    for (let n = Math.min(from, ...byNum.keys()); n <= last; n++) {
      posts.push(byNum.get(n) ?? { num: n, name: '', body: '', deleted: true })
    }
  }
  return { ...(title ? { title } : {}), posts }
}

/** The years log.html links to, newest first. */
export function parseArchiveYears(html: string, board: string): number[] {
  const years = new Set<number>()
  const re = new RegExp(`href\\s*=\\s*["']?(?:https?:)?(?://[^/"'\\s>]+)?/${board}/kako/(\\d{4})\\.html`, 'gi')
  for (const m of html.matchAll(re)) years.add(Number(m[1]))
  return [...years].sort((a, b) => b - a)
}

/** The board's threads a kako/<year>.html page links to, in page order. */
export function parseArchiveThreads(html: string, board: string): ThreadRow[] {
  const rows: ThreadRow[] = []
  const seen = new Set<string>()
  const re = /<a\b[^>]*\bhref\s*=\s*["']?([^"'\s<>]*\/bbs\/read\.cgi\/([A-Za-z0-9_]+)\/(\d{9,10})\/?[^"'\s<>]*)["']?[^<>]*>([\s\S]*?)<\/a>/gi
  for (const m of html.matchAll(re)) {
    const [, , linkBoard, threadkey, inner] = m
    if (linkBoard !== board || seen.has(threadkey)) continue
    const text = plainText(inner)
    const count = text.match(/^(.*?)\s*\((\d+)\)$/)
    const title = count ? count[1] : text
    if (!title) continue
    seen.add(threadkey)
    rows.push({ threadkey, title, resCount: count ? Number(count[2]) : ARCHIVE_RES_COUNT, createdAt: Number(threadkey) * 1000 })
  }
  return rows
}

/** The form write.cgi receives for a reply, in the built-in interpreter's order. */
export function replyForm(ref: ThreadRef, draft: PostDraft, now = Date.now()): Record<string, string> {
  return {
    submit: '書き込む',
    TIME: String(Math.floor(now / 1000)),
    READ: 'TRUE',
    CC: 'あ',
    NAME: draft.name,
    MAIL: draft.mail,
    // As the built-in sent it: Shift_JIS has no 〜 (U+301C), and ～ is sent the same way.
    MESSAGE: draft.message.replace(/[〜～]/g, '&#12316;'),
    BBS: ref.board,
    KEY: ref.threadkey,
  }
}

const header = (res: FetchResult, name: string) =>
  Object.entries(res.headers ?? {}).find(([k]) => k.toLowerCase() === name)?.[1] ?? ''

/** write.cgi's answer as a post result, read as the built-in interpreter read it. */
export function replyResult(res: FetchResult, ref: ThreadRef): PostResult & { unknown?: boolean } {
  const html = res.text ?? ''
  const error = html.match(/<div align="left"><b>\s?([^<]+)<\/b><br><\/div>/)
  if (error) return { status: 'error', message: plainText(error[1]) || '書き込めませんでした' }
  let path = ''
  try {
    const u = new URL(res.url)
    if (isMachiHost(u.hostname)) path = u.pathname
  } catch { /* not a URL */ }
  if (path.startsWith(`/bbs/read.cgi/${ref.board}/${ref.threadkey}`)
    || /The document has moved <a href="\.\/read\.cgi/.test(html)
    || /<link rel="canonical" href="https:\/\/machi\.to\/bbs\/read\.cgi\//.test(html)
    || /read\.cgi/.test(header(res, 'location'))) {
    return { status: 'posted' }
  }
  return { status: 'error', message: `書き込めたか確かめられませんでした（HTTP ${res.status}）`, unknown: true }
}

async function fetchText(ctx: SiteContext, url: string): Promise<FetchResult> {
  return ctx.fetch(url, { encoding: ENCODING })
}

const plugin: SitePlugin = {
  resolveUrl(url: URL): SiteRef | null {
    const host = url.hostname.toLowerCase()
    if (!isMachiHost(host)) return null
    const t = url.pathname.match(/^\/bbs\/(?:read|json)\.cgi\/([A-Za-z0-9_]+)\/(\d{9,10})(?:\/(\d+))?/)
    if (t) {
      const [, board, threadkey, res] = t
      if (!boardOk(board)) return null
      const n = res ? Number(res) : 0
      return { type: 'thread', host: HOST, board, threadkey, ...(n >= 1 ? { res: n } : {}) }
    }
    const b = url.pathname.match(/^\/([A-Za-z0-9_]+)\/?$/)
    if (b && boardOk(b[1])) return { type: 'board', host: HOST, board: b[1] }
    return null
  },

  buildUrl(ref: SiteRef): string {
    return ref.type === 'board' ? boardUrl(ref.board) : threadUrl(ref.board, ref.threadkey, ref.res)
  },

  async getBoardInfo(ref: BoardRef): Promise<BoardInfo> {
    const known = BOARDS[ref.board]
    return { title: known?.title ?? ref.board, noname: known?.noname ?? DEFAULT_NONAME, threadLimit: THREAD_LIMIT }
  },

  async getThreadList(ref: BoardRef, ctx: SiteContext): Promise<ThreadRow[]> {
    if (ref.host !== HOST || !boardOk(ref.board)) throw ctx.errors.notFound()
    const res = await fetchText(ctx, subjectUrl(ref.board))
    if (res.status === 404) throw ctx.errors.notFound()
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
    const error = siteError(res.text)
    if (error) throw ctx.errors.notFound(error)
    return parseSubject(res.text)
  },

  async getThread(ref: ThreadRef, opts: ThreadFetchOptions, ctx: SiteContext): Promise<ThreadPage> {
    if (!threadOk(ref)) throw ctx.errors.notFound()
    const from = !opts.retry && opts.knownCount > 0 ? opts.knownCount + 1 : 1
    const res = await fetchText(ctx, datUrl(ref.board, ref.threadkey, from))
    if (res.status === 404) throw opts.knownCount > 0 ? ctx.errors.gone() : ctx.errors.notFound()
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
    const error = siteError(res.text)
    if (error) throw opts.knownCount > 0 ? ctx.errors.gone(error) : ctx.errors.notFound(error)
    const dat = parseDat(res.text, from)
    if (!dat.posts.length) {
      if (from > 1) throw ctx.errors.unchanged()
      throw ctx.errors.notFound()
    }
    return dat
  },

  async getArchive(ref: BoardRef, page: number, ctx: SiteContext): Promise<ArchivePage> {
    if (ref.host !== HOST || !boardOk(ref.board)) throw ctx.errors.notFound()
    const list = await fetchText(ctx, archiveListUrl(ref.board))
    if (list.status === 404) throw ctx.errors.notFound()
    if (list.status !== 200) throw new Error(`HTTP ${list.status}`)
    const years = parseArchiveYears(list.text, ref.board)
    if (!years.length) return { page: 0, ranges: [], threads: [] }
    const year = years.includes(page) ? page : years[0]
    const res = await fetchText(ctx, archiveYearUrl(ref.board, year))
    if (res.status !== 200 && res.status !== 404) throw new Error(`HTTP ${res.status}`)
    return {
      page: year,
      ranges: years.map(y => ({ page: y, label: `${y}年` })),
      threads: res.status === 200 ? parseArchiveThreads(res.text, ref.board) : [],
    }
  },

  post: {
    async reply(ref: ThreadRef, draft: PostDraft, ctx: PostContext): Promise<PostResult> {
      if (!threadOk(ref)) return { status: 'error', message: 'スレッドの URL が正しくありません' }
      const res = await ctx.send(WRITE_URL, {
        method: 'POST',
        headers: { referer: threadUrl(ref.board, ref.threadkey) },
        body: replyForm(ref, draft),
        encoding: ENCODING,
      })
      const { unknown, ...result } = replyResult(res, ref)
      if (unknown) {
        const title = res.text.match(/<title>([\s\S]*?)<\/title>/i)?.[1]
        ctx.log.warn(`write.cgi answered HTTP ${res.status} at ${res.url} (${plainText(title ?? '')})`)
      }
      return result
    },
  },
}

export default plugin
