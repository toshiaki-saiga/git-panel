import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import { HELP, HELP_INTRO } from './help'
import { graphWidth as laneWidth, layout, passSvg, ROW_HEIGHT, rowSvg } from './graph'
import type { BranchOption, CommitRef, DiffSide, DiffView, FileChange, GitMessage, GitStatus, LogRow, RefTag } from '../types'

const PANE = 'git-panel'
const TITLE = 'ソースコントロール'
// ファイル名を押したときに開く、差分のパネル
const DIFF_PANE = 'git-panel-diff'
const STATUS_EVERY_MS = 15_000
const FETCH_EVERY_MS = 5 * 60_000
const ENV = { GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }

const status = atom({ plugin: 'git-panel', key: 'status' } as const, null, {
  shape: 'status-2',
})
const draft = atom({ plugin: 'git-panel', key: 'draft' } as const, '')
const busy = atom({ plugin: 'git-panel', key: 'busy' } as const, null)
const message = atom({ plugin: 'git-panel', key: 'message' } as const, null)
const log = atom({ plugin: 'git-panel', key: 'log' } as const, [], { shape: 'log-3' })
const confirmDiscard = atom({ plugin: 'git-panel', key: 'confirmDiscard' } as const, null)
const undoable = atom({ plugin: 'git-panel', key: 'undoable' } as const, null)
const ALL = '*'
// コンテキストウインドウ（会話の記憶の容量）の使用割合。まだ応答がないときは null
// GitHub などのWebページのURL（確認したフォルダと一緒に持つ）。リモートがなければ null
const web = atom({ plugin: 'git-panel', key: 'web' } as const, null)
// 「？ 使い方」の説明を表示中か
const showHelp = atom({ plugin: 'git-panel', key: 'showHelp' } as const, false)
const contextPercent = atom({ plugin: 'git-panel', key: 'contextPercent' } as const, null)
const branches = atom({ plugin: 'git-panel', key: 'branches' } as const, [], { shape: 'branches-2' })
// 今のブランチのプルリクエスト（PR）
const pr = atom({ plugin: 'git-panel', key: 'pr' } as const, null)
// 削除の確認中のブランチ
const confirmDeleteBranch = atom({ plugin: 'git-panel', key: 'confirmDeleteBranch' } as const, null)
// 差分のパネルに出しているファイルと、その中身
const diffView = atom({ plugin: 'git-panel', key: 'diff' } as const, null, { shape: 'diff-1' })
// 履歴に出す件数（最初は20件）と、開いているコミット
const logLimit = atom({ plugin: 'git-panel', key: 'logLimit' } as const, 20)
const openCommit = atom({ plugin: 'git-panel', key: 'openCommit' } as const, null, { shape: 'commit-1' })
// Pull で自動では合流できなかったときの控え（ぶつかったファイル）。Claude に直してもらうボタンに使う
const conflict = atom({ plugin: 'git-panel', key: 'conflict' } as const, null)
// パネルを自分で閉じたか（閉じている間だけ、入力欄の横に「Git」ボタンを出す）
const paneClosed = atom({ plugin: 'git-panel', key: 'paneClosed' } as const, false)
// 入力欄の横のボタンを出すのに要る幅（文字数）
const REOPEN_COLUMNS = 6
const REOPEN = 'reopen'
const REOPEN_LABEL = '📂 Git'
// PR の取り込み先（本流）
const BASE_BRANCH = 'main'
// pull で GitHub と手元の変更を合流させたときのコミットメッセージ
const MERGE_MESSAGE = 'chore: GitHub の変更を取り込んで合流'
const GH_ENV = { ...ENV, GH_PROMPT_DISABLED: '1' }

// 「さらに50件」で増やす件数（最初の表示件数は logLimit の初期値の20件）
const LOG_PAGE = 50
// 開いたコミットのファイル一覧に出す上限
const COMMIT_FILES_MAX = 100
// 使用割合の色の切り替え（%）。この値を超えたら黄色・赤にする
const CONTEXT_WARN = 30
const CONTEXT_ERROR = 50
// 1本の線のバー。区切り線（─）より少し太い「▃」で描く。使った分は文字色（30%超で黄・50%超で赤）、残りは半透明のグレー
const BAR_FILLED = '▃'
const BAR_EMPTY = '▃'
// バーの色。固定の色だとライト表示で「使った分」と「残り」が逆に見えるので、テーマの色名を使って
// ライト／ダークに合わせて自動で切り替える。使った分＝文字色（ライトでは黒・ダークでは白）。残り＝半透明のグレーで、背景に重ねて「ライトでは薄いグレー・ダークでは濃いグレー」になる
const BAR_USED_COLOR = 'text'
const BAR_REST_COLOR = 'rgba(128, 128, 128, 0.25)'
const SEP = '\x1f'

const OK_CLEAR_MS = 4_000
const STARTUP_RECHECK_MS = [2_000, 6_000]
const DIFF_LIMIT = 20_000
const MESSAGE_MODEL = 'sonnet'
// 1行目の頭につける種類（Conventional Commits の書き方）。過去の履歴は送らず、この一覧だけを渡す
const PREFIXES = [
  'feat=機能の追加',
  'fix=不具合の修正',
  'docs=文書だけの変更',
  'style=見た目・書式の調整',
  'refactor=動きを変えない作り直し',
  'perf=速度の改善',
  'test=テスト',
  'chore=設定・バージョン更新などの雑務',
].join(' / ')

type Dollar = EngineInterface

const KIND: Record<string, string> = {
  M: '変更',
  A: '追加',
  D: '削除',
  R: '名前変更',
  C: 'コピー',
  U: '競合',
  '?': '新規',
}

export function parseStatus(out: string, now: number): GitStatus {
  const lines = out.split('\n').filter(line => line.length > 0)
  const head = lines[0]?.startsWith('## ') ? lines.shift()!.slice(3) : ''
  let branch = head
  let upstream: string | null = null
  let ahead = 0
  let behind = 0

  const noCommits = head.match(/^No commits yet on (.+)$/)
  if (noCommits) {
    branch = noCommits[1] ?? ''
  } else {
    const [names = '', counts = ''] = head.split(' [')
    const [local = '', remote] = names.split('...')
    branch = local
    upstream = remote ?? null
    ahead = Number(counts.match(/ahead (\d+)/)?.[1] ?? 0)
    behind = Number(counts.match(/behind (\d+)/)?.[1] ?? 0)
  }

  const files: FileChange[] = lines.map(line => {
    const code = line.slice(0, 2)
    const [first = '', second] = line.slice(3).split(' -> ')

    return second === undefined ? { code, path: first } : { code, path: second, from: first }
  })

  return { isRepo: true, path: '', reason: '', branch, upstream, ahead, behind, files, checkedAt: now, fetchedAt: null }
}

// 履歴の名札に添えるアイコン。どれも同じ 24×24 の枠・同じ線の太さで描き、同じ大きさに見せる
// （形は Tabler Icons〈MIT ライセンス〉の device-laptop・cloud・tag をもとにしている）。
// SVG は画像として描かれ画面の色を受け取れないので、明るい画面でも暗い画面でも読める灰色にする
const ICON_COLOR = '#8a8a86'
const svgIcon = (paths: string[]) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${ICON_COLOR}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths.map(d => `<path d="${d}"/>`).join('')}</svg>`
export const ICONS = {
  local: {
    alt: 'ローカル',
    // SVG を描けない画面（ターミナル）で代わりに出す文字
    glyph: '⌂',
    // 雲と同じ広さ（横 2〜22・縦 5〜19）に描いて、見た目の大きさをそろえる
    svg: svgIcon(['M2 19h20', 'M4 6a1 1 0 0 1 1 -1h14a1 1 0 0 1 1 1v9a1 1 0 0 1 -1 1h-14a1 1 0 0 1 -1 -1z']),
  },
  github: {
    alt: 'GitHub',
    glyph: '☁',
    svg: svgIcon(['M6.657 18c-2.572 0 -4.657 -2.007 -4.657 -4.483c0 -2.475 2.085 -4.482 4.657 -4.482c.393 -1.762 1.794 -3.2 3.675 -3.773c1.88 -.572 3.956 -.193 5.444 1c1.488 1.19 2.162 3.007 1.77 4.769h.99c1.913 0 3.464 1.56 3.464 3.486c0 1.927 -1.551 3.487 -3.465 3.487h-11.878']),
  },
  tag: {
    alt: 'タグ',
    glyph: '#',
    svg: svgIcon(['M6.5 7.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0', 'M3 6v5.172a2 2 0 0 0 .586 1.414l7.71 7.71a2.41 2.41 0 0 0 3.408 0l5.592 -5.592a2.41 2.41 0 0 0 0 -3.408l-7.71 -7.71a2 2 0 0 0 -1.414 -.586h-5.172a3 3 0 0 0 -3 3z']),
  },
} as const
export type IconName = keyof typeof ICONS

// 名札ごとの文字色と、名前の後ろに付けるアイコン（タグだけは前に付ける）
export const REF_STYLE = {
  both: { color: 'suggestion', icons: ['local', 'github'] },
  local: { color: 'suggestion', icons: ['local'] },
  github: { color: 'merged', icons: ['github'] },
  tag: { color: undefined, icons: ['tag'] },
} as const satisfies Record<RefTag['where'], { color: string | undefined; icons: readonly IconName[] }>

// `git log --graph` の出力を、線の部分とコミットの中身に分ける。
// 1行は「線 SEP ハッシュ SEP 親（空白区切り） SEP 時刻 SEP 名札 SEP 件名」
export function parseLog(out: string, outgoing: Set<string>, incoming: Set<string>): LogRow[] {
  return out
    .split('\n')
    .filter(line => line.trim().length > 0)
    .map(line => {
      const [graph = '', hash, parents, time, refs, ...rest] = line.split(SEP)
      if (hash === undefined) {
        return { graph: line.trimEnd(), hash: null, parents: [], isHead: false, subject: '', refs: [], time: null, mark: null }
      }
      const names = refTags(refs ?? '')

      return {
        graph: graph.trimEnd().replaceAll('*', '●'),
        hash,
        parents: (parents ?? '').split(' ').filter(Boolean),
        // 「HEAD -> refs/heads/main」や、ブランチの外にいるときの「HEAD」
        isHead: (refs ?? '').split(', ').some(ref => ref === 'HEAD' || ref.startsWith('HEAD -> ')),
        subject: rest.join(SEP),
        refs: names,
        time: time ? Number(time) * 1000 : null,
        mark: outgoing.has(hash) ? 'local' : incoming.has(hash) ? 'incoming' : null,
      }
    })
}

// `--decorate=full` の %D（例: "HEAD -> refs/heads/main, refs/remotes/origin/main"）を、
// 同じ名前の手元とGitHubのブランチを1つにまとめた名札にする
export function refTags(decorations: string): RefTag[] {
  const local: string[] = []
  const github: string[] = []
  const tags: string[] = []
  for (const raw of decorations.split(', ')) {
    const ref = raw.replace(/^HEAD -> /, '').replace(/^tag: /, '')
    if (ref.startsWith('refs/heads/')) local.push(ref.slice('refs/heads/'.length))
    else if (ref.startsWith('refs/tags/')) tags.push(ref.slice('refs/tags/'.length))
    else if (ref.startsWith('refs/remotes/') && !ref.endsWith('/HEAD')) {
      // refs/remotes/origin/feature/x → feature/x
      github.push(ref.slice('refs/remotes/'.length).split('/').slice(1).join('/'))
    }
  }
  return [
    ...local.map(name => ({ name, where: github.includes(name) ? 'both' as const : 'local' as const })),
    ...github.filter(name => !local.includes(name)).map(name => ({ name, where: 'github' as const })),
    ...tags.map(name => ({ name, where: 'tag' as const })),
  ]
}

// 履歴をタイムラインに見せる。git の縦線「|」をつながった「│」に変え、
// コミットとコミットの間に縦線だけの行を挟んで、点（●）どうしを1本の線でつなぐ
export function timeline(rows: LogRow[]): LogRow[] {
  const line = (graph: string) => graph.replaceAll('|', '│')
  const out: LogRow[] = []
  rows.forEach((row, index) => {
    out.push({ ...row, graph: line(row.graph) })
    const nextRow = rows[index + 1]
    // 次もコミットの行なら、その間に縦線を足す（git 自身の線の行があるときは足さない）
    if (row.hash !== null && nextRow?.hash != null) {
      const bridge = line(row.graph).replace(/[^│●]/g, ' ').replaceAll('●', '│').trimEnd()
      out.push({ graph: bridge, hash: null, parents: [], isHead: false, subject: '', refs: [], time: null, mark: null, bridge: true })
    }
  })
  return out
}

// 競合（同じ場所が別々に直されてぶつかった状態）を表す2文字
const CONFLICT_CODES = ['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']

export function isConflict(code: string): boolean {
  return CONFLICT_CODES.includes(code)
}

// 変更の一覧を「コミットに含める（ステージ済み）」と「まだ含めない」に分ける。
// git status の2文字のうち、1文字目が含めた分、2文字目がまだ含めていない分を表す。
// 一部だけ含めたファイル（例: MM）は両方に出る。競合は「まだ含めない」側に出す
export function splitChanges(files: FileChange[]): { staged: FileChange[]; unstaged: FileChange[] } {
  const staged = files.filter(f => !isConflict(f.code) && f.code[0] !== ' ' && f.code[0] !== '?')
  const unstaged = files.filter(f => isConflict(f.code) || f.code === '??' || f.code[1] !== ' ')

  return { staged, unstaged }
}

// その一覧の中での種類（変更・新規など）
export function kindOf(code: string, side: 'staged' | 'unstaged'): string {
  if (isConflict(code)) return '競合'
  if (code === '??') return '新規'
  const letter = side === 'staged' ? code[0] : code[1]

  return KIND[letter ?? 'M'] ?? '変更'
}

// 種類の文字色
function kindColor(kind: string): string {
  if (kind === '削除' || kind === '競合') return 'error'
  if (kind === '新規' || kind === '追加') return 'success'
  return 'warning'
}

let lastFetch = 0
// GitHub への確認に失敗したときのメッセージの書き出し
const FETCH_FAILED = 'リモートの確認に失敗'

// 完了メッセージは数秒で消す。エラーは次の操作まで残す
async function say($: Dollar, kind: GitMessage['kind'], text: string) {
  const at = await $.clock.now()
  await update($, message, () => ({ kind, text, at }))
  if (kind === 'ok') {
    $.clock.after(OK_CLEAR_MS, () => {
      void update($, message, held => (held?.at === at ? null : held))
    })
  }
}

export function ago(from: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - from) / 60_000)
  if (minutes < 1) return 'たった今'
  if (minutes < 60) return `${minutes}分前`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}時間前`

  return `${Math.floor(minutes / (24 * 60))}日前`
}

async function cwdOf($: Dollar): Promise<string> {
  return $.session.cwd()
}

async function git($: Dollar, args: string[], timeoutMs = 30_000) {
  const cwd = await cwdOf($)

  return $.process.run(['git', ...args], { cwd, env: ENV, timeoutMs })
}

// ファイルを名指しする git を、リポジトリの一番上のフォルダで動かす。
// git status のファイルの場所は一番上から数えた書き方なので、途中のフォルダで開いたセッションでも合うようにする
async function gitAtTop($: Dollar, args: string[], timeoutMs = 30_000) {
  const top = await git($, ['rev-parse', '--show-toplevel'])
  const cwd = (top.exitCode === 0 && top.stdout.trim()) || (await cwdOf($))

  return $.process.run(['git', ...args], { cwd, env: ENV, timeoutMs })
}

// リモートのアドレスを、ブラウザで開けるURLにする。
// アドレスに含まれるユーザー名やトークンは、表示やリンクに出さないよう必ず取り除く
export function toWebUrl(remote: string): string | null {
  const text = remote.trim().replace(/\.git$/, '').replace(/\/$/, '')
  // git@github.com:owner/repo
  const scp = text.match(/^[^@/\s]+@([^:/\s]+):(.+)$/)
  if (scp) return `https://${scp[1]}/${scp[2]}`
  // ssh://git@host:22/owner/repo ・ https://user:token@host/owner/repo ・ git://host/owner/repo
  const url = text.match(/^(?:ssh|https?|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/)
  if (url) return `https://${url[1]}/${url[2]}`
  return null
}

async function refreshWeb($: Dollar, path: string) {
  const names = await git($, ['remote'])
  const list = names.exitCode === 0 ? names.stdout.split('\n').filter(Boolean) : []
  const name = list.includes('origin') ? 'origin' : list[0]
  const got = name ? await git($, ['remote', 'get-url', name]) : null
  const url = got && got.exitCode === 0 ? toWebUrl(got.stdout) : null
  await update($, web, () => (url ? { path, url } : null))
}

async function refresh($: Dollar, withFetch: boolean) {
  const now = await $.clock.now()
  const path = await cwdOf($)
  const before = await read($, status)
  // 別のフォルダを見ていた結果は引き継がない
  let fetchedAt = before?.path === path ? before.fetchedAt : null

  try {
    const inside = await git($, ['rev-parse', '--is-inside-work-tree'])
    if (inside.exitCode !== 0) {
      await update($, status, () => ({
        isRepo: false,
        path,
        reason: firstLine(inside.stderr),
        branch: '',
        upstream: null,
        ahead: 0,
        behind: 0,
        files: [],
        checkedAt: now,
        fetchedAt: null,
      }))
      return
    }

    if (withFetch) {
      lastFetch = now
      const fetched = await git($, ['fetch', '--prune', '--quiet'], 60_000)
      if (fetched.exitCode === 0) {
        fetchedAt = now
        // つながったら、前回の「確認に失敗」は古い情報なので消す（ほかのエラーは残す）
        await update($, message, held =>
          held?.kind === 'error' && held.text.startsWith(FETCH_FAILED) ? null : held)
      } else {
        await say($, 'error', `${FETCH_FAILED}: ${firstLine(fetched.stderr)}`)
      }
    }

    const ran = await git($, ['status', '--porcelain=v1', '-b', '-uall'])
    const next = parseStatus(ran.stdout, now)
    await update($, status, () => ({ ...next, path, fetchedAt }))
    await refreshDiff($, next.files, path)
    await refreshLog($, next.upstream !== null)
    await refreshBranches($, next.branch)
    await refreshWeb($, path)
    await refreshPr($, path, next.branch, withFetch)
  } catch (error) {
    await say($, 'error', String(error))
  }
}

async function hashes($: Dollar, range: string): Promise<Set<string>> {
  const ran = await git($, ['log', '--format=%H', range])

  return new Set(ran.exitCode === 0 ? ran.stdout.split('\n').filter(Boolean) : [])
}

// 直近のコミット履歴。追跡先があれば、まだpullしていないリモートのコミットも並べる
// 切り替えられるブランチ。
// 手元のブランチ（別の作業フォルダ＝worktree で使用中のものは切り替えられないので除く）に、
// GitHub 側にだけあるブランチ（クラウドのセッションが作ったものなど）を足す
export function parseBranches(localOut: string, remoteOut: string, current: string): BranchOption[] {
  const locals = localOut
    .split('\n')
    .filter(line => line.length > 0)
    .map(line => line.split(SEP))
  const localNames = new Set(locals.map(([name]) => name ?? ''))
  const options: BranchOption[] = locals
    .filter(([name, usedAt]) => name && (name === current || !usedAt))
    .map(([name]) => ({ name: name ?? '', remote: null }))

  for (const ref of remoteOut.split('\n')) {
    const slash = ref.indexOf('/')
    if (slash < 0 || ref.endsWith('/HEAD')) continue
    const name = ref.slice(slash + 1)
    if (!name || localNames.has(name)) continue
    localNames.add(name)
    options.push({ name, remote: ref })
  }
  return options
}

async function refreshBranches($: Dollar, current: string) {
  const local = await git($, ['for-each-ref', `--format=%(refname:short)${SEP}%(worktreepath)`, 'refs/heads'])
  const remote = await git($, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes'])
  const options = local.exitCode === 0
    ? parseBranches(local.stdout, remote.exitCode === 0 ? remote.stdout : '', current)
    : []
  await update($, branches, () => options)
}

async function refreshLog($: Dollar, hasUpstream: boolean) {
  const outgoing = hasUpstream ? await hashes($, '@{u}..HEAD') : new Set<string>()
  const incoming = hasUpstream ? await hashes($, 'HEAD..@{u}') : new Set<string>()
  const refs = hasUpstream ? ['HEAD', '@{u}'] : ['HEAD']
  const count = await read($, logLimit)
  const ran = await git($, [
    'log', '--graph', '--decorate=full', '-n', String(count),
    `--format=${SEP}%H${SEP}%P${SEP}%ct${SEP}%D${SEP}%s`, ...refs,
  ])
  const rows = ran.exitCode === 0 ? parseLog(ran.stdout, outgoing, incoming) : []
  await update($, log, () => rows)
}

// 「さらに50件」：履歴を読み足す
async function loadMore($: Dollar) {
  await update($, logLimit, n => n + LOG_PAGE)
  await refreshLog($, Boolean((await read($, status))?.upstream))
}

// diff-tree --name-status -z の出力を、ファイルの一覧にする（名前変更・コピーは元の名前も持つ）
export function parseNameStatus(out: string): FileChange[] {
  const fields = out.split('\0')
  const files: FileChange[] = []
  for (let i = 0; i < fields.length; i++) {
    const letter = fields[i]?.[0]
    if (!letter) continue
    if (letter === 'R' || letter === 'C') {
      const from = fields[++i] ?? ''
      files.push({ code: `${letter} `, path: fields[++i] ?? '', from })
    } else {
      files.push({ code: `${letter} `, path: fields[++i] ?? '' })
    }
  }
  return files
}

// そのコミットで変えたファイルを出す git の引数（1つ前＝最初の親と比べる）
export function commitFilesArgs(commit: CommitRef): string[] {
  const parent = commit.parents[0]
  return ['diff-tree', '--no-commit-id', '-r', '-z', '-M', '--name-status', ...(parent ? [parent, commit.hash] : ['--root', commit.hash])]
}

// 履歴のコミットを押したとき。開いていれば閉じ、閉じていればファイルの一覧を読んで開く
async function toggleCommit($: Dollar, commit: CommitRef) {
  const held = await read($, openCommit)
  const path = await cwdOf($)
  if (held && held.path === path && held.hash === commit.hash) {
    await update($, openCommit, () => null)
    return
  }
  await update($, openCommit, () => ({ path, hash: commit.hash, parents: commit.parents, files: null }))
  let found: { files: FileChange[] | null; note?: string }
  try {
    const ran = await gitAtTop($, commitFilesArgs(commit))
    found = ran.exitCode === 0
      ? { files: parseNameStatus(ran.stdout) }
      : { files: [], note: `ファイルの一覧を読めませんでした: ${firstLine(ran.stderr)}` }
  } catch (error) {
    found = { files: [], note: `ファイルの一覧を読めませんでした: ${String(error)}` }
  }
  // 読んでいる間に別のコミットが押されたら書き込まない
  await update($, openCommit, now => (now && now.hash === commit.hash && now.path === path ? { ...now, ...found } : now))
}

// fetchAfter: 成功したら GitHub にも確認しに行く（「⟳ 更新」と同じ）
// atTop: ファイルを名指しする操作なので、リポジトリの一番上のフォルダで動かす
async function act($: Dollar, label: string, steps: string[][], done: string, fetchAfter = false, atTop = false): Promise<boolean> {
  if (await read($, busy)) return false
  await update($, busy, () => label)
  await update($, message, () => null)
  let isDone = false

  try {
    for (const args of steps) {
      const ran = atTop ? await gitAtTop($, args, 120_000) : await git($, args, 120_000)
      if (ran.exitCode !== 0) {
        const why = reasonOf(ran.stderr) || firstLine(ran.stderr) || firstLine(ran.stdout)
        await say($, 'error', `${label}に失敗: ${why}`)
        return false
      }
    }
    await say($, 'ok', done)
    isDone = true
    return true
  } catch (error) {
    await say($, 'error', `${label}に失敗: ${String(error)}`)
    return false
  } finally {
    await update($, busy, () => null)
    await refresh($, fetchAfter && isDone)
  }
}

// コミットに含めたファイルが1つでもあればその分だけ、なければすべてをコミットする
async function commit($: Dollar) {
  const text = (await read($, draft)).trim()
  if (!text) {
    await say($, 'error', 'コミットメッセージを入力するか「✨」を押してください')
    return
  }
  const files = (await read($, status))?.files ?? []
  const picked = splitChanges(files).staged.length
  const steps = picked > 0 ? [['commit', '-m', text]] : [['add', '-A'], ['commit', '-m', text]]
  await act($, 'コミット', steps, picked > 0 ? `選んだ${picked}件をコミットしました` : 'コミットしました')
  if ((await read($, message))?.kind === 'ok') await update($, draft, () => '')
}

// まだ一度もコミットしていないリポジトリか（含めたファイルを外す方法が変わる）
async function hasHead($: Dollar): Promise<boolean> {
  return (await git($, ['rev-parse', '--verify', '--quiet', 'HEAD'])).exitCode === 0
}

// ファイルをコミットに含める。target が ALL ならすべて
async function stage($: Dollar, target: string) {
  const args = target === ALL ? ['add', '-A'] : ['add', '--', target]
  const done = target === ALL ? 'すべての変更をコミットに含めました' : `「${target}」をコミットに含めました`
  await act($, 'コミットに含める', [args], done, false, true)
}

// コミットに含めたファイルを外す（変更そのものは残る）。target が ALL ならすべて
async function unstage($: Dollar, target: string) {
  const head = await hasHead($)
  const file = (await read($, status))?.files.find(f => f.path === target)
  const paths = target === ALL ? ['.'] : [...(file?.from ? [file.from] : []), target]
  const args = head
    ? target === ALL ? ['reset', '-q'] : ['restore', '--staged', '--', ...paths]
    : ['rm', '--cached', '-r', '-q', '--', ...paths]
  const done = target === ALL ? 'すべてをコミットから外しました' : `「${target}」をコミットから外しました`
  await act($, 'コミットから外す', [args], done, false, true)
}

// ── 差分（どこを変えたか）の表示 ──

// 1つの描画で扱える文字数の上限。超えたら「大きすぎる」と出す
const MAX_DIFF = 100_000
const DIFF_FLAGS = ['--no-color', '--no-ext-diff']

// そのファイルの差分を出す git の引数。
// 含めた分はコミット済みの内容と、まだ含めない分は含めた内容と比べる。新規ファイルは全行が追加になる。
// 履歴のコミットのファイルは、そのコミットの1つ前（最初の親）と比べる
export function diffArgs(file: FileChange, side: DiffSide, commit?: CommitRef): string[] {
  const names = ['--', ...(file.from ? [file.from] : []), file.path]
  if (side === 'commit' && commit) {
    const parent = commit.parents[0]
    return ['diff-tree', '-p', '-M', ...DIFF_FLAGS, '--no-commit-id', ...(parent ? [parent, commit.hash] : ['--root', commit.hash]), ...names]
  }
  if (side === 'staged') return ['diff', ...DIFF_FLAGS, '--cached', '-M', ...names]
  if (file.code === '??') return ['diff', ...DIFF_FLAGS, '--no-index', '--', '/dev/null', file.path]
  return ['diff', ...DIFF_FLAGS, '--', file.path]
}

// 差分の見出し（diff --git …）を落として、最初の変更のかたまり（@@ …）から残す。
// かたまりがない差分（画像などのファイル、名前だけの変更）は、git の説明をそのまま残す
export function diffHunks(out: string): string {
  const at = out.search(/^@@ /m)
  return (at < 0 ? out : out.slice(at)).replace(/\n$/, '')
}

export function diffTitle(file: FileChange, side: DiffSide, commit?: CommitRef): string {
  const name = file.path.split('/').pop() ?? file.path
  const which = side === 'commit' && commit
    ? commit.hash.slice(0, 7)
    : side === 'staged' ? 'コミットに含める分' : file.code === '??' ? '新規' : '変更'
  return `${name}（${which}）`
}

async function readDiff($: Dollar, view: DiffView): Promise<Pick<DiffView, 'source' | 'size' | 'note'>> {
  const args = diffArgs(view.file, view.side, view.commit)
  try {
    const ran = await gitAtTop($, args)
    // --no-index は、違いがあると「1」で終わる（新規ファイルなら必ずそうなる）
    if (ran.exitCode !== 0 && !(ran.exitCode === 1 && args.includes('--no-index'))) {
      return { note: `差分を読めませんでした: ${firstLine(ran.stderr) || `git が ${ran.exitCode} で終了`}` }
    }
    const source = diffHunks(ran.stdout)
    if (ran.isStdoutTruncated || source.length > MAX_DIFF) return { size: source.length }
    return source ? { source } : { note: '表示する変更はありません（コミットされたか、元に戻された可能性があります）' }
  } catch (error) {
    return { note: `差分を読めませんでした: ${String(error)}` }
  }
}

// 差分を読み込んで表示する。読んでいる間に別のファイルが押されたり、閉じられたりしたら書き込まない
async function fillDiff($: Dollar, view: DiffView) {
  const found = await readDiff($, view)
  await update($, diffView, held =>
    held && held.path === view.path && held.side === view.side && held.file.path === view.file.path &&
    held.commit?.hash === view.commit?.hash
      ? { path: held.path, file: held.file, side: held.side, ...(held.commit ? { commit: held.commit } : {}), title: held.title, ...found }
      : held)
}

// ファイル名を押したとき。差分のパネルを手前に開いてから、中身を読む
async function showDiff($: Dollar, file: FileChange, side: DiffSide, commit?: CommitRef) {
  const view: DiffView = { path: await cwdOf($), file, side, ...(commit ? { commit } : {}), title: diffTitle(file, side, commit) }
  await update($, diffView, () => view)
  const opened = await $.ui.open({ id: DIFF_PANE, title: view.title, focus: true })
  if (!opened.isPlaced) $.ui.toast(`差分のパネルを開けませんでした: ${opened.reason}`)
  await fillDiff($, view)
}

// 表示を更新したとき、開いている差分も読み直す。そのファイルが一覧から消えていたら最新の内容で示す
async function refreshDiff($: Dollar, files: FileChange[], path: string) {
  const held = await read($, diffView)
  // 履歴のコミットの差分は変わらないので読み直さない
  if (!held || held.path !== path || held.side === 'commit') return
  const now = files.find(f => f.path === held.file.path) ?? held.file
  await fillDiff($, { ...held, file: now })
}

// 差分を Claude に渡してコミットメッセージを考えてもらう。入力済みの文はヒントとして渡す
async function generate($: Dollar, hint: string) {
  if (await read($, busy)) return
  await update($, busy, () => 'メッセージを作成')
  await update($, message, () => null)

  try {
    const files = (await read($, status))?.files ?? []
    // コミットに含めたファイルがあれば、その分だけを読む（コミットされるのはその分だけなので）
    const isPicked = splitChanges(files).staged.length > 0
    const head = await hasHead($)
    const diff = await git($, isPicked || !head ? ['diff', '--cached'] : ['diff', 'HEAD'])
    const untracked = isPicked ? [] : files.filter(f => f.code === '??').map(f => f.path)
    let body = diff.stdout
    if (body.length > DIFF_LIMIT) body = `${body.slice(0, DIFF_LIMIT)}\n…（長いため以下省略）`
    if (!body.trim() && untracked.length === 0) {
      await say($, 'error', 'コミットする変更がありません')
      return
    }

    const prompt = [
      hint.trim() ? `作成者のメモ（意図として尊重する）: ${hint.trim()}\n` : '',
      untracked.length ? `新しく追加されたファイル:\n${untracked.join('\n')}\n` : '',
      `差分:\n${body}`,
    ].join('\n')

    const reply = await $.model.complete({
      model: MESSAGE_MODEL,
      system:
        'あなたはGitのコミットメッセージを書く係です。渡された差分から、日本語のコミットメッセージを1つだけ書いてください。' +
        `1行目は「種類: 要約」の形にする。種類は次から1つ選ぶ: ${PREFIXES}。要約は何を変えたかが分かる40字以内。` +
        '変更が複数あるときだけ、空行のあとに「- 」で始まる箇条書きを3行まで。' +
        'メッセージ本文以外（前置き・引用符・コードブロック）は出力しない。',
      prompt,
      maxTokens: 400,
    })

    if (!reply.isAnswered) {
      await say($, 'error', `メッセージを作れませんでした（${reply.reason}）`)
      return
    }
    const text = reply.text.replace(/^```\w*\n?|```$/g, '').trim()
    await update($, draft, () => text)
    await say($, 'ok', 'メッセージを作成しました。内容を確かめて「✓ コミット」を押してください')
  } catch (error) {
    await say($, 'error', `メッセージを作れませんでした: ${String(error)}`)
  } finally {
    await update($, busy, () => null)
  }
}

async function push($: Dollar) {
  const s = await read($, status)
  const args = s?.upstream ? ['push'] : ['push', '-u', 'origin', 'HEAD']
  await act($, 'push', [args], 'pushしました')
}

async function switchTo($: Dollar, value: string) {
  const current = (await read($, status))?.branch
  if (!value || value === current) return
  const picked = (await read($, branches)).find(b => (b.remote ?? b.name) === value)
  if (!picked) return
  // GitHub 側にだけあるブランチは、同じ名前の手元のブランチを作ってから切り替える（追跡先も設定される）
  const args = picked.remote ? ['switch', '--track', picked.remote] : ['switch', picked.name]
  const done = picked.remote
    ? `GitHubの「${picked.name}」を取り込んで切り替えました`
    : `「${picked.name}」に切り替えました`
  // 切り替えた先のブランチの pull・push の件数を正しく出すため、GitHub にも確認する
  await act($, 'ブランチの切り替え', [args], done, true)
}

// GitHub の変更を取り込む。手元にも push していないコミットがあるときは、両方を合流させる（マージ）。
// 同じ箇所が両方で変わっていて自動で合流できないときは、取り込む前の状態に戻して止める
async function pull($: Dollar) {
  if (await read($, busy)) return
  const s = await read($, status)
  if (!s?.upstream) {
    await say($, 'error', 'このブランチはまだ GitHub にないため、pull できません。先に「↑ Push」してください')
    return
  }
  await update($, busy, () => 'pull')
  await update($, message, () => null)

  try {
    const fetched = await git($, ['fetch', '--quiet'], 120_000)
    if (fetched.exitCode !== 0) {
      await say($, 'error', `pullに失敗: ${firstLine(fetched.stderr) || firstLine(fetched.stdout)}`)
      return
    }
    // 状態の表示は古いことがあるので、件数は今ここで数え直す
    const count = async (range: string) => Number((await git($, ['rev-list', '--count', range])).stdout.trim() || 0)
    const behind = await count('HEAD..@{u}')
    const ahead = await count('@{u}..HEAD')
    if (behind === 0) {
      await say($, 'ok', 'GitHub に新しい変更はありませんでした')
      return
    }
    const isMerge = ahead > 0
    // 合流に失敗して元に戻すとき、未コミットの変更まで巻き込まないよう、先にコミットしてもらう
    if (isMerge && s.files.length > 0) {
      await say($, 'error', 'GitHub と手元の両方に新しいコミットがあります。合流の前に、未コミットの変更をコミットしてください')
      return
    }
    // --ff: 手元に新しいコミットがなければ、合流の記録を作らずにそのまま進める
    const merged = await git($, ['merge', '--ff', '-m', MERGE_MESSAGE, '@{u}'], 120_000)
    if (merged.exitCode !== 0) {
      const isConflict = (await git($, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).exitCode === 0
      if (isConflict) {
        // 元に戻す前に、ぶつかったファイルを控えておく（Claude に直してもらうときに伝える）
        const unmerged = await git($, ['diff', '--name-only', '--diff-filter=U'])
        const files = unmerged.stdout.split('\n').map(line => line.trim()).filter(Boolean)
        await git($, ['merge', '--abort'])
        await update($, conflict, () => ({ path: s.path, branch: s.branch, upstream: s.upstream ?? '', files }))
        await say($, 'error', '同じ箇所が GitHub と手元の両方で変わっているため、自動では合流できませんでした。取り込む前の状態に戻しています')
        return
      }
      await say($, 'error', `pullに失敗: ${firstLine(merged.stderr) || firstLine(merged.stdout)}`)
      return
    }
    await update($, conflict, () => null)
    await say(
      $,
      'ok',
      isMerge ? 'GitHub の変更を取り込み、手元の変更と合流しました。「↑ Push」で GitHub に送ってください' : 'pullしました',
    )
  } catch (error) {
    await say($, 'error', `pullに失敗: ${String(error)}`)
  } finally {
    await update($, busy, () => null)
    await refresh($, false)
  }
}

// git status の2文字の記号のうち、コンフリクトが解消されていないファイルを表すもの
const UNMERGED_CODES = new Set(['UU', 'AA', 'DD', 'AU', 'UA', 'DU', 'UD'])

export function unmergedFiles(files: FileChange[]): string[] {
  return files.filter(f => UNMERGED_CODES.has(f.code)).map(f => f.path)
}

// コンフリクトを直してもらうときに Claude へ送る頼みごと。
// pulled: Pull で合流できず元に戻した（合流からやり直してもらう）／null: 合流の途中で止まっている
export function conflictRequest(files: string[], pulled: { branch: string; upstream: string } | null): string {
  const list = files.length ? files.map(f => `- ${f}`).join('\n') : '- （ファイル名は git status で確かめてください）'
  const start = pulled
    ? [
        `GitHub の変更（${pulled.upstream}）を、今のブランチ「${pulled.branch}」に取り込んで合流したいです。`,
        'Git パネルで Pull したところ、同じ箇所が GitHub と手元の両方で変わっていて自動では合流できず、取り込む前の状態に戻しています。',
        '',
        'ぶつかったファイル:',
        list,
        '',
        '次の順で進めてください。',
        `1. git fetch のあと git merge ${pulled.upstream} で合流を始める`,
      ]
    : [
        'このリポジトリは合流（マージなど）の途中で、コンフリクトが解消されていないファイルがあります。',
        '',
        'コンフリクトしているファイル:',
        list,
        '',
        '次の順で進めてください。',
        '1. git status で、何の途中か（マージ・リベースなど）を確かめる',
      ]
  return [
    ...start,
    '2. ぶつかった箇所ごとに、GitHub 側と手元側の変更を読み、両方の意図を活かす形で直す。どちらかを選ぶしかない箇所は、推測で決めずに私に聞く',
    '3. 直した内容を、ファイルごとに非エンジニアにも分かる言葉で説明する',
    '4. 合流のコミットと push は、私の許可を取ってから行う',
  ].join('\n')
}

// 「Claude に直してもらう」ボタン。このセッションの Claude に頼みごとを送る
async function askClaudeToResolve($: Dollar, files: string[], pulled: { branch: string; upstream: string } | null) {
  try {
    const sent = await $.prompt.submit({
      text: conflictRequest(files, pulled),
      consent: 'Git パネルの「Claude に直してもらう」を押した',
    })
    if ('drop' in sent && sent.drop) {
      await say($, 'error', 'Claude に頼めませんでした。チャット欄から直接頼んでください')
      return
    }
    await say($, 'info', 'Claude に頼みました。チャット欄で進み具合を確かめてください')
  } catch (error) {
    await say($, 'error', `Claude に頼めませんでした: ${String(error)}`)
  }
}

// 今いるブランチをローカルから削除する（GitHub 側には残す）。
// 今いるブランチは消せないので main に切り替えてから消す。
// main に取り込まれていない変更があるときは、作業を失わないよう消さずに止める
async function deleteBranch($: Dollar, name: string) {
  await update($, confirmDeleteBranch, () => null)
  if (await read($, busy)) return
  const s = await read($, status)
  if (!s?.isRepo || s.branch !== name || name === BASE_BRANCH) return
  if (s.files.length > 0) {
    await say($, 'error', '未コミットの変更があります。コミットするか破棄してから削除してください')
    return
  }
  // main が別の作業フォルダ（worktree）で開かれていると、ここでは main に切り替えられない。
  // 別のフォルダを勝手に触らないよう、そちらで削除するよう案内して止める
  const elsewhere = await baseOpenElsewhere($)
  if (elsewhere) {
    await say(
      $,
      'error',
      `${BASE_BRANCH} は別の作業フォルダ（${elsewhere}）で開かれているため、ここでは削除できません。そのフォルダで開いたパネルから削除してください`,
    )
    return
  }
  // GitHub 上でマージされた分も判断に入れるため、先に GitHub を確認する（失敗しても手元の情報で判断する）
  await git($, ['fetch', '--prune', '--quiet'], 60_000)
  const isIn = async (base: string) =>
    (await git($, ['merge-base', '--is-ancestor', name, base])).exitCode === 0 || (await hasAllChanges($, name, base))
  if (!(await isIn(BASE_BRANCH)) && !(await isIn(`origin/${BASE_BRANCH}`))) {
    await say($, 'error', `「${name}」には ${BASE_BRANCH} に取り込まれていない変更があるため、削除しませんでした`)
    return
  }
  // 取り込み済みを上で確かめたので、手元の main が古くても消せる -D を使う
  await act(
    $,
    'ブランチの削除',
    [['switch', BASE_BRANCH], ['branch', '-D', name]],
    `「${name}」をローカルから削除し、${BASE_BRANCH} に切り替えました`,
    true,
  )
}

// main が今の作業フォルダ以外の worktree で開かれていれば、そのフォルダの場所を返す
async function baseOpenElsewhere($: Dollar): Promise<string | null> {
  const top = (await git($, ['rev-parse', '--show-toplevel'])).stdout.trim()
  const list = await git($, ['worktree', 'list', '--porcelain'])
  if (list.exitCode !== 0) return null
  // 1つの worktree ごとに空行で区切られ、「worktree 場所」「branch refs/heads/名前」の行を持つ
  for (const block of list.stdout.split(/\n\s*\n/)) {
    const lines = block.split('\n')
    const path = lines.find(l => l.startsWith('worktree '))?.slice('worktree '.length)
    const isBase = lines.includes(`branch refs/heads/${BASE_BRANCH}`)
    if (path && isBase && path !== top) return path
  }
  return null
}

// ブランチの変更がすべて base に入っているか。
// GitHub の「Squash and merge」ではコミットがまとめ直されるので、コミットの親子関係では判断できない。
// 代わりに「base にこのブランチを合流させても、中身が1文字も変わらない」ことで確かめる
async function hasAllChanges($: Dollar, name: string, base: string): Promise<boolean> {
  const merged = await git($, ['merge-tree', '--write-tree', base, name])
  const now = await git($, ['rev-parse', `${base}^{tree}`])
  const mergedTree = firstLine(merged.stdout)
  const baseTree = now.stdout.trim()
  return merged.exitCode === 0 && now.exitCode === 0 && mergedTree !== '' && mergedTree === baseTree
}

// GitHub CLI（gh）を動かす。入っていないときは例外になる
async function gh($: Dollar, args: string[], timeoutMs = 60_000) {
  const cwd = await cwdOf($)

  return $.process.run(['gh', ...args], { cwd, env: GH_ENV, timeoutMs })
}

// 今のブランチに開いている PR があるか確認する。
// GitHub への問い合わせは、ブランチが変わったときと「GitHubの確認」のときだけ行う
async function refreshPr($: Dollar, path: string, branch: string, force: boolean) {
  if (!branch || branch === BASE_BRANCH) {
    await update($, pr, () => null)
    return
  }
  const held = await read($, pr)
  if (!force && held?.path === path && held.branch === branch) return
  let url: string | null = null
  try {
    const ran = await gh($, ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'url', '--jq', '.[0].url // ""'])
    url = ran.exitCode === 0 && ran.stdout.trim() ? ran.stdout.trim() : null
  } catch {
    // gh が使えないときは「まだない」扱い。作成ボタンを押したときに理由を出す
  }
  await update($, pr, () => ({ path, branch, url }))
}

// Claude の返事を、1行目＝タイトル、残り＝本文に分ける
export function splitPrText(text: string): { title: string; body: string } {
  const lines = text.replace(/^```\w*\n?|```$/g, '').trim().split('\n')
  const title = (lines.shift() ?? '').replace(/^#+\s*/, '').replace(/^タイトル[:：]\s*/, '').trim()

  return { title, body: lines.join('\n').trim() }
}

// プルリクエストを作る。タイトルと本文は、main との差分から Claude が書く
async function createPr($: Dollar) {
  if (await read($, busy)) return
  const s = await read($, status)
  if (!s?.isRepo || !s.branch || s.branch === BASE_BRANCH) return
  if (!s.upstream || s.ahead > 0) {
    await say($, 'error', '先に「↑ Push」でGitHubへ送ってから、PRを作成してください')
    return
  }
  await update($, busy, () => 'PRを作成')
  await update($, message, () => null)

  try {
    const hasRemoteBase = (await git($, ['rev-parse', '--verify', `origin/${BASE_BRANCH}`])).exitCode === 0
    const base = hasRemoteBase ? `origin/${BASE_BRANCH}` : BASE_BRANCH
    const commits = await git($, ['log', '--format=- %s', `${base}..HEAD`])
    if (commits.exitCode !== 0 || !commits.stdout.trim()) {
      await say($, 'error', `${BASE_BRANCH} との違いがないため、PRを作成できません`)
      return
    }
    let diff = (await git($, ['diff', `${base}...HEAD`])).stdout
    if (diff.length > DIFF_LIMIT) diff = `${diff.slice(0, DIFF_LIMIT)}\n…（長いため以下省略）`

    const reply = await $.model.complete({
      model: MESSAGE_MODEL,
      system:
        'あなたはGitHubのプルリクエストを書く係です。渡されたコミット一覧と差分から、日本語でタイトルと本文を書いてください。' +
        '1行目はタイトルだけ（何を変えたかが分かる50字以内）。2行目は空行。3行目から本文をMarkdownで書く。' +
        '本文は「## 概要」（変更の目的を1〜3文）と「## 変更内容」（「- 」で始まる箇条書き）の2つの見出しにする。' +
        'タイトルと本文以外（前置き・コードブロックの囲み）は出力しない。',
      prompt: `ブランチ: ${s.branch}\n\nコミット一覧:\n${commits.stdout}\n差分:\n${diff}`,
      maxTokens: 1200,
    })
    if (!reply.isAnswered) {
      await say($, 'error', `PRの内容を作れませんでした（${reply.reason}）`)
      return
    }
    const { title, body } = splitPrText(reply.text)
    if (!title) {
      await say($, 'error', 'PRのタイトルを作れませんでした。もう一度押してください')
      return
    }

    let ran
    try {
      ran = await gh($, ['pr', 'create', '--base', BASE_BRANCH, '--head', s.branch, '--title', title, '--body', body], 120_000)
    } catch {
      await say($, 'error', 'GitHub CLI（gh）が見つかりません。ターミナルで「brew install gh」と「gh auth login」を実行してください')
      return
    }
    if (ran.exitCode !== 0) {
      const why = firstLine(ran.stderr) || firstLine(ran.stdout)
      // すでに PR がある・ログインしていない、などの理由をそのまま出し、PR の有無を確認し直す
      await say($, 'error', `PRの作成に失敗: ${why}`)
      await refreshPr($, s.path, s.branch, true)
      return
    }
    const url = ran.stdout.split('\n').map(line => line.trim()).find(line => line.startsWith('http')) ?? null
    await update($, pr, () => ({ path: s.path, branch: s.branch, url }))
    await say($, 'ok', `PRを作成しました: ${title}`)
  } catch (error) {
    await say($, 'error', `PRの作成に失敗: ${String(error)}`)
  } finally {
    await update($, busy, () => null)
  }
}

// 変更の破棄。完全に消さず git stash に控えを残すので「元に戻す」で復元できる
async function discard($: Dollar, target: string) {
  await update($, confirmDiscard, () => null)
  const files = (await read($, status))?.files ?? []
  const file = files.find(f => f.path === target)
  if (target !== ALL && !file) return

  const name = target === ALL ? 'すべて' : target
  const stamp = await $.clock.now()
  const note = `git-panel 破棄 ${name} ${stamp}`
  const paths = target === ALL ? [] : ['--', ...(file?.from ? [file.from] : []), target]
  const isDone = await act(
    $,
    '破棄',
    [['stash', 'push', '--include-untracked', '-m', note, ...paths]],
    `${target === ALL ? 'すべての変更' : `「${target}」の変更`}を破棄しました`,
  )
  if (isDone) await update($, undoable, () => note)
}

async function undoDiscard($: Dollar) {
  const note = await read($, undoable)
  if (!note) return
  const list = await git($, ['stash', 'list', `--format=%gd${SEP}%gs`])
  const ref = list.stdout
    .split('\n')
    .map(line => line.split(SEP))
    .find(([, subject]) => subject?.endsWith(note))?.[0]
  if (!ref) {
    await update($, undoable, () => null)
    await say($, 'error', '控えが見つからないため元に戻せませんでした')
    return
  }
  const isDone = await act($, '元に戻す', [['stash', 'pop', ref]], '破棄した変更を元に戻しました')
  if (isDone) await update($, undoable, () => null)
}

// 一番上に出す、コンテキストの使用割合のバー
export function contextBar(percent: number, columns: number): { filled: string; empty: string; level: string } {
  const p = Math.min(100, Math.max(0, Math.round(percent)))
  // 縦長の狭いパネル向け。区切り線と同じく幅の半分を目安にし、長くなりすぎないようにする
  const cells = Math.max(8, Math.min(24, Math.floor(columns * 0.5)))
  const on = p <= 0 ? 0 : Math.max(1, Math.round((p / 100) * cells))
  const level = p > CONTEXT_ERROR ? 'error' : p > CONTEXT_WARN ? 'warning' : BAR_USED_COLOR
  return { filled: BAR_FILLED.repeat(on), empty: BAR_EMPTY.repeat(cells - on), level }
}

// ソースコントロールのパネルを開き、入力欄の横のボタンを消す
async function openPane($: Dollar) {
  await update($, paneClosed, () => false)
  return $.ui.open({ id: PANE, title: TITLE })
}

export const register: Register = on => {
  // 応答のたびにコンテキストの使用割合を受け取る
  on('session.measure', async ($, e, next) => {
    await update($, contextPercent, () => e.context.percent ?? null)
    return next(e)
  })

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'git-panel',
      description: 'ソースコントロールのパネルを開く',
    })
    void openPane($)
    const usage = await $.session.usage()
    await update($, contextPercent, () => usage.context.percent ?? null)
    void refresh($, true)
    // 起動直後はフォルダの準備が終わっていないことがあるので、少し後にもう一度確認する
    for (const ms of STARTUP_RECHECK_MS) $.clock.after(ms, () => void refresh($, false))
    $.clock.every(STATUS_EVERY_MS, async () => {
      const now = await $.clock.now()
      await refresh($, now - lastFetch >= FETCH_EVERY_MS)
    })

    return started
  })

  on('command.run', { command: 'git-panel' }, async $ => {
    await openPane($)
    void refresh($, true)

    return { text: 'ソースコントロールのパネルを開きました。' }
  })

  // パネルを閉じたら、入力欄の横に開き直すボタンを出す
  on('ui.close', async ($, e, next) => {
    const closed = await next(e)
    if (e.id === PANE && e.origin.kind === 'person') await update($, paneClosed, () => true)
    return closed
  })

  on('ui.render', { component: 'BesidePrompt' }, async ($, e, next) => {
    if (!(await read($, paneClosed)) || e.props.maxColumns < REOPEN_COLUMNS) return next(e)
    const elements = $.ui.resolve(e)
    if (!('Client' in elements)) return next(e)
    // ここにはボタン部品を置けないので、押されたことを知らせる小さな部品（reopen.tsx）を置く
    return <elements.Client key={REOPEN} module="./reopen.tsx" props={REOPEN_LABEL} />
  })

  on('ui.message', async ($, e, next) => {
    if (e.component !== 'BesidePrompt' || e.element !== REOPEN) return next(e)
    await openPane($)
    void refresh($, true)
    return {}
  })

  // セッションのフォルダが変わったら確認し直す
  on('classic.CwdChanged', async ($, e, next) => {
    const ran = await next(e)
    void refresh($, true)

    return ran
  })

  // Claude がファイルやgitを触ったら、すぐ表示を更新する
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (['Bash', 'Edit', 'Write', 'NotebookEdit'].includes(e.tool)) {
      void refresh($, false)
    }

    return ran
  })

  // 差分のパネルを閉じたら、表示を更新しても読み直さない（次にファイル名を押すまで）
  on('ui.close', { id: DIFF_PANE }, async ($, e, next) => {
    await update($, diffView, () => null)
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: DIFF_PANE }, async ($, e) => {
    const { Box, Text, Code } = $.ui.resolve(e)
    const view = await read($, diffView)
    const box = (children: RenderChildren) => <Box flexDirection="column" gap="sm" padding="md">{children}</Box>
    if (!view) return box(<Text dimColor>ソースコントロールのパネルでファイル名を押すと、ここに変更した行が出ます。</Text>)
    if (view.size !== undefined) {
      return box(
        <Text dimColor>{`変更が大きすぎて表示できません（約${Math.round(view.size / 1_000)}千文字）。Claude に「${view.file.path} の変更を要約して」と頼むのがおすすめです。`}</Text>,
      )
    }
    if (view.source === undefined) return box(<Text dimColor>{view.note ?? '読み込み中…'}</Text>)
    // 変更のかたまりがない差分（画像などのファイル、名前だけの変更）は、git の説明をそのまま出す
    const hasHunks = /^@@ /m.test(view.source)
    return box([
      <Text key="legend" dimColor size="footnote">{hasHunks ? `${view.file.path}　緑の行＝追加・赤の行＝削除` : view.file.path}</Text>,
      hasHunks
        ? <Code key="diff" source={view.source} format="diff" path={view.file.path} />
        : <Code key="diff" source={view.source} />,
    ])
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Select, Link } = $.ui.resolve(e)
    const elements = $.ui.resolve(e)
    // アイコンは同じ大きさの SVG で描く。SVG を描けない画面（ターミナル）では1文字で代わりにする
    const icon = (name: IconName) => {
      const it = ICONS[name]
      return e.surface !== 'terminal' && 'Svg' in elements
        ? <elements.Svg key={name} source={it.svg} alt={it.alt} width={14} height={14} />
        : <Text key={name} dimColor>{it.glyph}</Text>
    }
    const s = await read($, status)
    const text = await read($, draft)
    const running = await read($, busy)
    const note: GitMessage | null = await read($, message)
    const where = await cwdOf($)
    const room = 30

    const history = await read($, log)
    const asking = await read($, confirmDiscard)
    const canUndo = await read($, undoable)
    const branchOptions = await read($, branches)

    const isHelp = await read($, showHelp)
    const site = await read($, web)
    const prInfo = await read($, pr)
    const deleting = await read($, confirmDeleteBranch)
    const lastConflict = await read($, conflict)
    const folder =<Text dimColor wrap="truncate-middle">{where}</Text>

    const used = await read($, contextPercent)
    const bar = contextBar(used ?? 0, e.props.bodyColumns ?? 40)
    // 縦長のパネルでも % が切れないよう、「見出しと数字」と「バー」を2行に分ける
    const contextRow = (
      <Box flexDirection="column" gap="xs">
        {/* 右上（コンテキスト表示の右端）に、目立たない「？ 使い方」ボタンを置く */}
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
          <Text>
            <Text dimColor>コンテキスト  </Text>
            {used === null ? <Text dimColor>–</Text> : <Text weight="bold" color={bar.level}>{`${Math.round(used)}%`}</Text>}
          </Text>
          <Button key="help" label={isHelp ? '× 閉じる' : '？ 使い方'} plain dimColor onPress={() => update($, showHelp, v => !v)} />
        </Box>
        <Text>
          <Text color={bar.level}>{bar.filled}</Text>
          <Text color={BAR_REST_COLOR}>{bar.empty}</Text>
        </Text>
      </Box>
    )

    const shell = (children: RenderChildren) => (
      <Box flexDirection="column" gap="lg" padding="md">
        {contextRow}
        {folder}
        {children}
      </Box>
    )

    if (isHelp) {
      return shell(
        <Box flexDirection="column" gap="lg">
          <Text weight="bold">このパネルの使い方</Text>
          <Text>{HELP_INTRO}</Text>
          {HELP.map(section => (
            <Box key={section.title} flexDirection="column" gap="xs">
              <Text weight="bold">{section.title}</Text>
              {section.lines.map(line => <Text key={line}>{line}</Text>)}
            </Box>
          ))}
          <Button key="help-back" label="← パネルに戻る" onPress={() => update($, showHelp, () => false)} />
        </Box>,
      )
    }

    // まだ確認していない、または前のフォルダの結果しかないときは「確認中」
    if (!s || s.path !== where) return shell(<Text dimColor>確認中…</Text>)
    if (!s.isRepo) {
      return shell(
        <Box flexDirection="column" gap="xs">
          <Text color="warning">このフォルダはGitで管理されていません。</Text>
          {s.reason && <Text dimColor>gitの応答: {s.reason}</Text>}
          <Box>
            <Button key="recheck" label="⟳ もう一度確認" dimColor onPress={() => refresh($, true)} />
          </Box>
        </Box>,
      )
    }

    const changed = s.files.length
    const { staged: picked, unstaged: notPicked } = splitChanges(s.files)
    const canCommit = changed > 0 && text.trim().length > 0
    const isClean = changed === 0 && s.behind === 0 && s.ahead === 0
    const checked = s.fetchedAt ? `リモートを確認: ${ago(s.fetchedAt, s.checkedAt)}` : 'リモート未確認'
    // PR は GitHub のリポジトリで、main 以外のブランチにいるときだけ扱う
    const isGitHub = Boolean(site && site.path === where && site.url.includes('github.com'))
    const branchPr = prInfo && prInfo.path === where && prInfo.branch === s.branch ? prInfo : null
    const prUrl = isGitHub ? branchPr?.url ?? null : null
    const canCreatePr = isGitHub && s.branch !== BASE_BRANCH && branchPr !== null && branchPr.url === null
    // コンフリクトの表示。合流の途中で止まっているもの（パネルの外で起きたものも含む）を先に見る。
    // Pull で合流できなかった控えは、同じフォルダ・同じブランチで、まだ取り込めていない間だけ出す
    const stuck = unmergedFiles(s.files)
    const pulledConflict =
      stuck.length === 0 && lastConflict && lastConflict.path === where && lastConflict.branch === s.branch && s.behind > 0
        ? lastConflict
        : null
    const conflictBox = (stuck.length > 0 || pulledConflict) && (
      <Box flexDirection="column" gap="xs" borderStyle="round" borderColor="warning" padding="sm">
        <Text color="warning" weight="bold">
          {stuck.length > 0 ? '⚠ コンフリクト中（合流の途中で止まっています）' : '⚠ 自動では合流できませんでした'}
        </Text>
        <Text dimColor>同じ箇所が GitHub と手元の両方で変わっているファイル:</Text>
        {(stuck.length > 0 ? stuck : pulledConflict?.files ?? []).map(file => (
          <Text key={`conflict-${file}`} wrap="truncate-middle">{`・${file}`}</Text>
        ))}
        <Box flexDirection="row" gap="sm" flexWrap="wrap">
          <Button
            key="ask-claude-conflict"
            variant="primary"
            label="🤖 Claude に直してもらう"
            onPress={() =>
              stuck.length > 0
                ? askClaudeToResolve($, stuck, null)
                : askClaudeToResolve($, pulledConflict?.files ?? [], {
                    branch: pulledConflict?.branch ?? s.branch,
                    upstream: pulledConflict?.upstream || s.upstream || `origin/${s.branch}`,
                  })
            }
          />
          {pulledConflict && (
            <Button key="conflict-close" label="閉じる" dimColor onPress={() => update($, conflict, () => null)} />
          )}
        </Box>
      </Box>
    )

    // 区切り線: パネルの幅に合わせた本数の「─」。折り返さないよう幅の半分ほどにする
    const columns = Math.max(10, Math.floor((e.props.bodyColumns ?? 40) * 0.5))
    const divider = <Text dimColor>{'─'.repeat(columns)}</Text>
    const rows = timeline(history)
    const graphWidth = Math.max(1, ...rows.map(row => row.graph.length))

    // 履歴の図。デスクトップでは SVG で枝分かれを描き、ターミナルでは git の線の文字で描く
    const Svg = e.surface !== 'terminal' && 'Svg' in elements ? elements.Svg : undefined
    const commits = history.filter(row => row.hash !== null)
    // 追跡先（例: origin/main）の名前の部分。この名札が付いたコミットの線を紫にする
    const upstreamName = s.upstream?.split('/').slice(1).join('/') ?? null
    const graphCommits = commits.map(row => ({
      hash: row.hash ?? '',
      parents: row.parents,
      isHead: row.isHead,
      isUpstream: row.refs.some(ref => (ref.where === 'both' || ref.where === 'github') && ref.name === upstreamName),
    }))
    const nodes = Svg ? layout(graphCommits) : []
    const limit = await read($, logLimit)
    const opened = await read($, openCommit)
    const openHere = opened && opened.path === where ? opened : null

    // コミットの行の、図より右の部分（件名・名札・経過時間）。件名を押すとファイルの一覧を開く
    const commitInfo = (row: LogRow) => (
      <Box flexDirection="row" gap="sm" alignItems="center" flexGrow={1} flexShrink={1} minWidth={0}>
        <Box flexDirection="row" gap="xs" flexGrow={1} flexShrink={1} minWidth={0}>
          {row.mark === 'local' && <Text color="warning">↑</Text>}
          {row.mark === 'incoming' && <Text color="warning">↓</Text>}
          <Button key={`commit:${row.hash}`} plain onPress={() => toggleCommit($, { hash: row.hash ?? '', parents: row.parents })}>
            <Text wrap="truncate-end" dimColor={row.mark === 'incoming'} weight={openHere?.hash === row.hash ? 'semibold' : undefined}>
              {row.subject}
            </Text>
          </Button>
        </Box>
        <Box flexDirection="row" gap="xs" flexShrink={0}>
          {row.refs.slice(0, 2).map(ref => {
            const style = REF_STYLE[ref.where]
            const name = (
              <Text color={style.color} dimColor={ref.where === 'tag'} weight="semibold" wrap="truncate-end">
                {ref.name}
              </Text>
            )
            const icons = style.icons.map(icon)
            return (
              <Box key={`${ref.where}-${ref.name}`} flexDirection="row" gap="xs" alignItems="center" flexShrink={1} minWidth={0}>
                {ref.where === 'tag' ? [...icons, name] : [name, ...icons]}
              </Box>
            )
          })}
          {row.refs.length > 2 && <Text dimColor>ほか{row.refs.length - 2}</Text>}
          {row.time !== null && <Text dimColor>{ago(row.time, s.checkedAt)}</Text>}
        </Box>
      </Box>
    )

    // 開いたコミットの下に出す、そのコミットで変えたファイルの行。lead は左に通す線
    const commitFiles = (row: LogRow, lead: () => RenderChildren) => {
      if (!openHere || row.hash === null || openHere.hash !== row.hash) return []
      const line = (key: string, children: RenderChildren) => (
        <Box key={`${row.hash}:${key}`} flexDirection="row" gap="sm" alignItems="center">{lead()}{children}</Box>
      )
      if (openHere.files === null) return [line('loading', <Text dimColor>読み込み中…</Text>)]
      if (openHere.note) return [line('note', <Text color="error">{openHere.note}</Text>)]
      if (openHere.files.length === 0) return [line('none', <Text dimColor>ファイルの変更はありません（合流だけのコミットなど）</Text>)]
      const ref: CommitRef = { hash: openHere.hash, parents: openHere.parents }
      return [
        ...openHere.files.slice(0, COMMIT_FILES_MAX).map(file => {
          const kind = kindOf(file.code, 'staged')
          return line(`file:${file.path}`, [
            <Text key="kind" color={kindColor(kind)}>{kind.padEnd(4, '　')}</Text>,
            <Box key="name" flexShrink={1} minWidth={0}>
              <Button key={`cfile:${row.hash}:${file.path}`} plain onPress={() => showDiff($, file, 'commit', ref)}>
                <Text wrap="truncate-middle">{file.path}</Text>
              </Button>
            </Box>,
          ])
        }),
        ...(openHere.files.length > COMMIT_FILES_MAX
          ? [line('more', <Text dimColor>…ほか {openHere.files.length - COMMIT_FILES_MAX}件</Text>)]
          : []),
      ]
    }

    const confirmRow = (target: string) => (
      <Box flexDirection="row" gap="sm" alignItems="center" flexWrap="wrap" paddingLeft="md">
        <Text color="warning">
          {target === ALL ? `${changed}件の変更をすべて破棄しますか？` : 'この変更を破棄しますか？'}
        </Text>
        <Button key={`discard-yes:${target}`} label="破棄する" onPress={() => discard($, target)} />
        <Button key={`discard-no:${target}`} label="キャンセル" dimColor onPress={() => update($, confirmDiscard, () => null)} />
      </Box>
    )

    // 「コミットに含める」「まだ含めない」の見出し。右端のボタンでその一覧をまとめて動かす
    const groupHeader = (side: 'staged' | 'unstaged', title: string, label: string, onPress: () => unknown) => (
      <Box flexDirection="row" justifyContent="space-between" alignItems="center">
        <Text dimColor weight="semibold">{title}</Text>
        <Button key={`${side}-all`} label={label} plain dimColor onPress={onPress} />
      </Box>
    )

    // ファイルの行。一部だけ含めたファイルは両方の一覧に出るので、破棄の確認は「まだ含めない」側にだけ出す
    const fileRows = (files: FileChange[], side: 'staged' | 'unstaged') => {
      const rows = files.slice(0, room).map(file => {
        const kind = kindOf(file.code, side)
        const isAskingHere = asking === file.path && (side === 'unstaged' || !notPicked.includes(file))
        return (
          <Box key={`${side}:${file.path}`} flexDirection="column" gap="xs">
            <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
              <Box flexDirection="row" gap="sm" flexShrink={1}>
                <Text color={kindColor(kind)}>{kind.padEnd(4, '　')}</Text>
                {/* ファイル名を押すと、差分のパネルで変更した行を見られる */}
                <Button key={`open:${side}:${file.path}`} plain onPress={() => showDiff($, file, side)}>
                  <Text wrap="truncate-middle">{file.path}</Text>
                </Button>
              </Box>
              <Box flexDirection="row" gap="xs" flexShrink={0}>
                {side === 'staged' ? (
                  <Button key={`unstage:${file.path}`} label="−" plain dimColor onPress={() => unstage($, file.path)} />
                ) : (
                  <Button key={`stage:${file.path}`} label="＋" plain dimColor onPress={() => stage($, file.path)} />
                )}
                <Button
                  key={`${side === 'staged' ? 'discard-staged' : 'discard'}:${file.path}`}
                  label="↺"
                  plain
                  dimColor
                  onPress={() => update($, confirmDiscard, () => file.path)}
                />
              </Box>
            </Box>
            {isAskingHere && confirmRow(file.path)}
          </Box>
        )
      })
      return [...rows, ...(files.length > room ? [<Text key={`${side}-more`} dimColor>…ほか {files.length - room}件</Text>] : [])]
    }

    return shell(
      <Box flexDirection="column" gap="lg">
        <Box flexDirection="column" gap="xs">
          {branchOptions.some(b => b.name !== s.branch) ? (
            <Box flexDirection="row" gap="sm" alignItems="center">
              <Text weight="bold">ブランチ:</Text>
              <Select
                key="branch"
                options={branchOptions.map(b => ({
                  value: b.remote ?? b.name,
                  label: b.remote ? `${b.name}（GitHub）` : b.name,
                }))}
                value={s.branch}
                onSelect={name => switchTo($, name)}
              />
            </Box>
          ) : (
            // 切り替え先がないときは選べる欄を出さない
            <Text weight="bold">ブランチ: {s.branch}</Text>
          )}
          <Text dimColor>
            {s.upstream ? `追跡先: ${s.upstream}` : '追跡先なし（まだpushしていないブランチ）'} ・ {checked}
          </Text>
          {site && site.path === where && (
            <Text>
              <Link href={site.url} label={site.url.includes('github.com') ? 'GitHubで開く ↗' : 'Webで開く ↗'} />
            </Text>
          )}
          {prUrl && (
            <Text>
              <Link key="pr-open" href={prUrl} label="このブランチのPRを開く ↗" />
            </Text>
          )}
          {s.branch !== BASE_BRANCH && deleting !== s.branch && (
            <Box>
              <Button
                key="delete-branch"
                label="✕ このブランチを削除"
                plain
                dimColor
                onPress={() => update($, confirmDeleteBranch, () => s.branch)}
              />
            </Box>
          )}
          {s.branch !== BASE_BRANCH && deleting === s.branch && (
            <Box flexDirection="column" gap="xs">
              <Text color="warning">
                「{s.branch}」をローカルから削除して、{BASE_BRANCH} に切り替えますか？（GitHub 側には残ります）
              </Text>
              <Box flexDirection="row" gap="sm" flexWrap="wrap">
                <Button key="delete-branch-yes" label="削除する" onPress={() => deleteBranch($, s.branch)} />
                <Button key="delete-branch-no" label="キャンセル" dimColor onPress={() => update($, confirmDeleteBranch, () => null)} />
              </Box>
            </Box>
          )}
          {isClean && <Text color="success">✓ すべて最新です</Text>}
          {changed > 0 && <Text color="warning">● 未コミットの変更: {changed}件</Text>}
          {s.behind > 0 && <Text color="warning">↓ pullしていないコミット: {s.behind}件</Text>}
          {s.ahead > 0 && <Text color="warning">↑ pushしていないコミット: {s.ahead}件</Text>}
        </Box>

        {conflictBox}

        <Box flexDirection="column" gap="sm">
          <Input
            key="message"
            placeholder="コミットメッセージ（✨ でClaudeが作成）"
            value={text}
            rows={3}
            // メッセージ欄はデスクトップでは横に必ずボタンを描く（消せない）ので、それを「✨ メッセージ生成」に使う。
            // Enter を押したときも同じく生成する
            submitLabel="✨"
            onInput={value => update($, draft, () => value)}
            onSubmit={value => generate($, value)}
          />
          <Box flexDirection="row" gap="sm" flexWrap="wrap">
            {/* ターミナルでは欄の横の「✨」が入力中しか出ないため、いつでも押せるボタンを別に置く */}
            {e.surface === 'terminal' && (
              <Button key="generate" label="✨ 作成" onPress={() => generate($, text)} />
            )}
            {canCommit ? (
              <Button
                key="commit"
                variant="primary"
                label={picked.length > 0 ? `✓ 選んだ分をコミット (${picked.length})` : `✓ すべてコミット (${changed})`}
                onPress={() => commit($)}
              />
            ) : (
              // ボタンに「押せない」設定がないため、灰色にして押しても何もしない
              <Button key="commit" label="✓ コミット" dimColor onPress={() => undefined} />
            )}
            <Button key="pull" label={s.behind > 0 ? `↓ Pull (${s.behind})` : '↓ Pull'} onPress={() => pull($)} />
            <Button key="push" label={s.ahead > 0 ? `↑ Push (${s.ahead})` : '↑ Push'} onPress={() => push($)} />
            {canCreatePr && <Button key="pr" label="⇄ PRを作成" onPress={() => createPr($)} />}
            <Button key="refresh" label="⟳ 更新" dimColor onPress={() => refresh($, true)} />
          </Box>
          {changed > 0 && !text.trim() && !running && !note && (
            <Text dimColor>メッセージを入力するとコミットできます</Text>
          )}
          {(running || note) && (
            <Text color={running ? undefined : note?.kind === 'error' ? 'error' : note?.kind === 'ok' ? 'success' : undefined}>
              {running ? `${running}中…` : note?.text}
            </Text>
          )}
          {canUndo && !running && (
            <Box flexDirection="row" gap="sm" alignItems="center" flexWrap="wrap">
              <Text dimColor>破棄した変更は控えてあります</Text>
              <Button key="undo-discard" label="↶ 元に戻す" onPress={() => undoDiscard($)} />
              <Button key="undo-close" label="閉じる" dimColor onPress={() => update($, undoable, () => null)} />
            </Box>
          )}
        </Box>

        <Box flexDirection="column" gap="sm">
          <Box flexDirection="row" justifyContent="space-between" alignItems="center">
            <Text weight="bold">変更 ({changed})</Text>
            {changed > 0 && (
              <Button key="discard-all" label="↺" plain dimColor onPress={() => update($, confirmDiscard, () => ALL)} />
            )}
          </Box>
          {asking === ALL && confirmRow(ALL)}
          {changed === 0 && <Text dimColor>変更はありません</Text>}
          {picked.length > 0 && (
            <Box flexDirection="column" gap="xs">
              {groupHeader('staged', `コミットに含める (${picked.length})`, '−', () => unstage($, ALL))}
              {fileRows(picked, 'staged')}
            </Box>
          )}
          {notPicked.length > 0 && (
            <Box flexDirection="column" gap="xs">
              {/* 何も選んでいないときは見出しを出さず、今までどおりの1つの一覧に見せる */}
              {picked.length > 0 && groupHeader('unstaged', `まだ含めない (${notPicked.length})`, '＋', () => stage($, ALL))}
              {fileRows(notPicked, 'unstaged')}
            </Box>
          )}
          {changed > 0 && (
            <Text dimColor size="footnote">
              {picked.length > 0
                ? '「✓ 選んだ分をコミット」で、上の「コミットに含める」ファイルだけを保存します。＋ で含める・− で外す・↺ で変更を破棄（確認あり・元に戻せます）'
                : '＋ を押したファイルだけをコミットできます（押さなければすべて）。↺ で変更を破棄（確認あり・元に戻せます）'}
            </Text>
          )}
        </Box>

        <Box flexDirection="column" gap="sm">
          {divider}
          <Text weight="bold">履歴（直近{commits.length}件）</Text>
          {history.length === 0 && <Text dimColor>まだコミットがありません</Text>}
          <Box flexDirection="column">
            {Svg
              // デスクトップ：枝分かれを色つきの線の図で描く（1コミット1行）
              ? commits.flatMap((row, index) => {
                const node = nodes[index]
                if (!node || row.hash === null) return []
                return [
                  <Box key={row.hash} flexDirection="row" gap="sm" alignItems="center">
                    <Box flexShrink={0}>
                      <Svg source={rowSvg(graphCommits[index] ?? { hash: row.hash, parents: row.parents, isHead: row.isHead, isUpstream: false }, node)} alt="" width={laneWidth(node)} height={ROW_HEIGHT} />
                    </Box>
                    {commitInfo(row)}
                  </Box>,
                  ...commitFiles(row, () => (
                    <Box flexShrink={0}>
                      <Svg source={passSvg(node)} alt="" width={laneWidth(node)} height={ROW_HEIGHT} />
                    </Box>
                  )),
                ]
              })
              // ターミナル：git の線（│ ●）で描く
              : rows.flatMap((row, index) =>
                row.hash === null ? [
                  // つなぎの縦線は小さい文字で半分の高さに切り詰め、短くする（ターミナルは1行単位なので変わらない）
                  <Box key={`line-${index}`} width={graphWidth} height={row.bridge ? 0.5 : undefined} overflow={row.bridge ? 'hidden' : undefined}>
                    <Text mono dimColor size={row.bridge ? 'caption' : undefined}>{row.graph}</Text>
                  </Box>,
                ] : [
                  <Box key={row.hash} flexDirection="row" gap="sm" alignItems="center">
                    <Box width={graphWidth} flexShrink={0}>
                      <Text mono color="suggestion">{row.graph}</Text>
                    </Box>
                    {commitInfo(row)}
                  </Box>,
                  ...commitFiles(row, () => (
                    <Box width={graphWidth} flexShrink={0}>
                      <Text mono color="suggestion">{row.graph.replaceAll('●', '│')}</Text>
                    </Box>
                  )),
                ])}
          </Box>
          {commits.length >= limit && (
            <Box>
              <Button key="more" label={`さらに${LOG_PAGE}件読む`} plain dimColor onPress={() => loadMore($)} />
            </Box>
          )}
          {commits.length > 0 && <Text dimColor size="footnote">コミットを押すと、そのコミットで変えたファイルが出ます。ファイル名を押すと変更内容を表示します</Text>}
          {history.some(row => row.mark || row.refs.length > 0) && (
            <Box flexDirection="row" gap="sm" alignItems="center" flexWrap="wrap">
              <Box flexDirection="row" gap="xs" alignItems="center">{icon('local')}<Text dimColor>ローカル</Text></Box>
              <Box flexDirection="row" gap="xs" alignItems="center">{icon('github')}<Text dimColor>GitHub</Text></Box>
              {history.some(row => row.mark) && <Text dimColor>↑ まだpushしていない　↓ まだpullしていない</Text>}
            </Box>
          )}
        </Box>
      </Box>,
    )
  })
}

// よくある失敗を、次に何をすればよいか分かる言葉に置き換える。当てはまらなければ空文字
function reasonOf(stderr: string): string {
  // GitHub 側に手元にないコミットがあり、push を断られた（1行目は送り先の「To …」なので、そのままでは伝わらない）
  if (/\[rejected\].*\((non-fast-forward|fetch first)\)/.test(stderr)) {
    return 'GitHub 側に手元にない変更があります。先に「↓ Pull」で取り込んでから、もう一度 Push してください'
  }
  return ''
}

function firstLine(text: string): string {
  return text.split('\n').find(line => line.trim().length > 0)?.trim() ?? ''
}
