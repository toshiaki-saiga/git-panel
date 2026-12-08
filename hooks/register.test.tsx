import { expect, test } from 'claude-code/testing'

import { HEAD_COLOR, layout, rowSvg } from './graph'
import { ago, commitFilesArgs, conflictRequest, contextBar, diffArgs, diffHunks, diffTitle, kindOf, parseBranches, parseLog, parseNameStatus, parseStatus, refTags, splitChanges, splitPrText, timeline, toWebUrl, unmergedFiles } from './register'
import type { RefTag } from '../types'

// Claude の返事に付く使用量（中身はテストに関係ない）
const MODEL_USAGE = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

test('history rows are joined by a vertical line like a timeline', () => {
  const commit = (graph: string, hash: string) =>
    ({ graph, hash, parents: [], isHead: false, subject: hash, refs: [] as RefTag[], time: 0, mark: null })
  const rows = timeline([
    commit('●', 'a'),
    commit('●', 'b'),
    commit('●', 'c'),
  ])
  expect(rows.map(row => row.graph)).toEqual(['●', '│', '●', '│', '●'])
  expect(rows.map(row => Boolean(row.bridge))).toEqual([false, true, false, true, false])

  const branched = timeline([
    commit('●   ', 'm'),
    { graph: '|\\  ', hash: null, parents: [], isHead: false, subject: '', refs: [], time: null, mark: null },
    commit('| ●', 'x'),
    commit('●', 'y'),
  ])
  expect(branched.map(row => row.graph)).toEqual(['●   ', '│\\  ', '│ ●', '│ │', '●'])
})

test('remote addresses become web URLs without any credentials', () => {
  expect(toWebUrl('git@github.com:owner/repo.git\n')).toBe('https://github.com/owner/repo')
  expect(toWebUrl('https://github.com/owner/repo.git')).toBe('https://github.com/owner/repo')
  expect(toWebUrl('https://user:secret@github.com/owner/repo.git')).toBe('https://github.com/owner/repo')
  expect(toWebUrl('ssh://git@gitlab.example.com:2222/team/app.git')).toBe('https://gitlab.example.com/team/app')
  expect(toWebUrl('/Users/me/origin.git')).toBe(null)
})

test('the repository link shows for this folder only', async ($, on) => {
  on('session.cwd', () => ({ value: '/repo' }))
  on('state.get', (_, e) => {
    if (e.key === 'status') {
      return { value: { value: { shape: 'status-2', value: {
        isRepo: true, path: '/repo', reason: '', branch: 'main', upstream: 'origin/main',
        ahead: 0, behind: 0, files: [], checkedAt: 0, fetchedAt: 0,
      } }, version: 1 } }
    }
    if (e.key === 'web') return { value: { value: { path: '/repo', url: 'https://github.com/o/r' }, version: 1 } }
    return { value: { value: undefined, version: 0 } }
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Link', text: /GitHubで開く/ })).toBeTruthy()
  await ui.unmount()
})

test('context bar fills by percent and turns yellow then red', () => {
  const low = contextBar(15, 40)
  expect(low.filled.length + low.empty.length).toBe(20)
  expect(low.filled.length).toBe(3)
  expect(low.level).toBe('#C8C8C8')
  expect(contextBar(30, 40).level).toBe('#C8C8C8')
  expect(contextBar(31, 40).level).toBe('warning')
  expect(contextBar(50, 40).level).toBe('warning')
  expect(contextBar(51, 40).level).toBe('error')
  expect(low.filled).toBe('▃▃▃')
  expect(low.empty[0]).toBe('▃')
  expect(contextBar(0, 40).filled).toBe('')
})

for (const isHelp of [false, true]) {
  test(`help button ${isHelp ? 'opens the manual' : 'is shown quietly'}`, async ($, on) => {
    on('session.cwd', () => ({ value: '/repo' }))
    on('state.get', (_, e) => {
      if (e.key === 'showHelp') return { value: { value: isHelp, version: 1 } }
      if (e.key === 'status') {
        return { value: { value: { shape: 'status-2', value: {
          isRepo: true, path: '/repo', reason: '', branch: 'main', upstream: 'origin/main',
          ahead: 0, behind: 0, files: [], checkedAt: 0, fetchedAt: 0,
        } }, version: 1 } }
      }
      return { value: { value: undefined, version: 0 } }
    })

    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await ui.find({ type: 'Button', key: 'help' })).toBeTruthy()
    expect(Boolean(await ui.find({ type: 'Text', text: /このパネルの使い方/ }))).toBe(isHelp)
    expect(Boolean(await ui.find({ type: 'Text', text: /まず覚える4つの言葉/ }))).toBe(isHelp)
    expect(Boolean(await ui.find({ type: 'Button', key: 'push' }))).toBe(!isHelp)
    await ui.unmount()
  })
}

test('context usage shows at the top of the pane', async ($, on) => {
  on('session.cwd', () => ({ value: '/project' }))
  on('state.get', (_, e) => {
    if (e.key === 'contextPercent') return { value: { value: 42, version: 1 } }
    return { value: { value: undefined, version: 0 } }
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /コンテキスト/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /42%/ })).toBeTruthy()
    await ui.unmount()
  }
})

test('branches used by another worktree are left out', () => {
  const S = '\x1f'
  const out = [`feature/a${S}`, `main${S}/repo`, `other${S}/repo-wt`].join('\n')
  expect(parseBranches(out, '', 'main').map(b => b.name)).toEqual(['feature/a', 'main'])
})

test('GitHub-only branches are added, local ones are not repeated', () => {
  const S = '\x1f'
  const local = [`main${S}/repo`, `other${S}/repo-wt`].join('\n')
  const remote = ['origin', 'origin/main', 'origin/other', 'origin/claude/fix-a'].join('\n')
  expect(parseBranches(local, remote, 'main')).toEqual([
    { name: 'main', remote: null },
    { name: 'claude/fix-a', remote: 'origin/claude/fix-a' },
  ])
})

test('a GitHub-only branch shows in the picker with its label', async ($, on) => {
  on('session.cwd', () => ({ value: '/repo' }))
  on('state.get', (_, e) => {
    if (e.key === 'status') {
      return { value: { value: { shape: 'status-2', value: {
        isRepo: true, path: '/repo', reason: '', branch: 'main', upstream: 'origin/main',
        ahead: 0, behind: 0, files: [], checkedAt: 0, fetchedAt: 0,
      } }, version: 1 } }
    }
    if (e.key === 'branches') {
      return { value: { value: { shape: 'branches-2', value: [
        { name: 'main', remote: null },
        { name: 'claude/fix-a', remote: 'origin/claude/fix-a' },
      ] }, version: 1 } }
    }
    return { value: { value: undefined, version: 0 } }
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Select', key: 'branch' })).toBeTruthy()
  await ui.unmount()
})

for (const [names, hasSelect] of [[['main'], false], [['main', 'feature/a'], true]] as const) {
  test(`branch picker ${hasSelect ? 'shows' : 'hides'} with ${names.length} branch(es)`, async ($, on) => {
    on('session.cwd', () => ({ value: '/repo' }))
    on('state.get', (_, e) => {
      if (e.key === 'status') {
        return { value: { value: { shape: 'status-2', value: {
          isRepo: true, path: '/repo', reason: '', branch: 'main', upstream: 'origin/main',
          ahead: 0, behind: 0, files: [], checkedAt: 0, fetchedAt: 0,
        } }, version: 1 } }
      }
      if (e.key === 'branches') {
        const value = names.map(name => ({ name, remote: null }))
        return { value: { value: { shape: 'branches-2', value }, version: 1 } }
      }
      return { value: { value: undefined, version: 0 } }
    })

    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(Boolean(await ui.find({ type: 'Select', key: 'branch' }))).toBe(hasSelect)
    if (!hasSelect) expect(await ui.find({ type: 'Text', text: /ブランチ: main/ })).toBeTruthy()
    await ui.unmount()
  })
}

test('same-name local and GitHub branches merge into one tag', () => {
  expect(refTags('HEAD -> refs/heads/main, refs/remotes/origin/main, refs/remotes/origin/HEAD')).toEqual([
    { name: 'main', where: 'both' },
  ])
  expect(refTags('refs/heads/feature/x, refs/remotes/origin/feature/y')).toEqual([
    { name: 'feature/x', where: 'local' },
    { name: 'feature/y', where: 'github' },
  ])
  expect(refTags('')).toEqual([])
})

test('git log --graph output becomes rows with refs and marks', () => {
  const S = '\x1f'
  const out = [
    `* ${S}aaa1111${S}bbb2222${S}100${S}HEAD -> refs/heads/main, refs/remotes/origin/HEAD${S}feat: 新機能`,
    `*   ${S}bbb2222${S}ddd4444 ccc3333${S}90${S}refs/remotes/origin/main, tag: refs/tags/v1${S}Merge pull request #1`,
    '|\\  ',
    `| * ${S}ccc3333${S}${S}80${S}${S}fix: 修正`,
  ].join('\n')
  const rows = parseLog(out, new Set(['aaa1111']), new Set(['ccc3333']))

  expect(rows.length).toBe(4)
  expect(rows[0]?.graph).toBe('●')
  expect(rows[0]?.isHead).toBe(true)
  expect(rows[0]?.parents).toEqual(['bbb2222'])
  expect(rows[1]?.isHead).toBe(false)
  expect(rows[1]?.parents).toEqual(['ddd4444', 'ccc3333'])
  expect(rows[3]?.parents).toEqual([])
  expect(rows[0]?.refs).toEqual([{ name: 'main', where: 'local' }])
  expect(rows[0]?.mark).toBe('local')
  expect(rows[0]?.time).toBe(100_000)
  expect(rows[1]?.refs).toEqual([{ name: 'main', where: 'github' }, { name: 'v1', where: 'tag' }])
  expect(rows[2]?.hash).toBe(null)
  expect(rows[3]?.mark).toBe('incoming')
  expect(rows[3]?.subject).toBe('fix: 修正')
})

const PANE = {
  plugin: 'git-panel',
  component: 'Pane',
  requestId: 'git-panel',
  props: {
    title: 'ソースコントロール',
    isFocused: false,
    bodyColumns: 50,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

test('status line with ahead/behind and files is parsed', () => {
  const s = parseStatus(
    '## main...origin/main [ahead 2, behind 3]\n M src/a.ts\n?? new.txt\nR  old.md -> new.md\n',
    1000,
  )
  expect(s.branch).toBe('main')
  expect(s.upstream).toBe('origin/main')
  expect(s.ahead).toBe(2)
  expect(s.behind).toBe(3)
  expect(s.files.length).toBe(3)
  expect(s.files[2]?.path).toBe('new.md')
})

test('branch without upstream and first commit are parsed', () => {
  expect(parseStatus('## feature\n', 0).upstream).toBe(null)
  expect(parseStatus('## No commits yet on main\n', 0).branch).toBe('main')
})

test('pane shows uncommitted, pull and push counts with buttons', async ($, on) => {
  on('session.cwd', () => ({ value: '/repo' }))
  on('state.get', (_, e) => {
    if (e.key === 'status') {
      return {
        value: {
          value: { shape: 'status-2', value: {
            isRepo: true,
            path: '/repo',
            reason: '',
            branch: 'main',
            upstream: 'origin/main',
            ahead: 1,
            behind: 2,
            files: [{ code: ' M', path: 'a.ts' }],
            checkedAt: 0,
            fetchedAt: 0,
          } },
          version: 1,
        },
      }
    }
    return { value: { value: undefined, version: 0 } }
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /未コミットの変更: 1件/ }))).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /pullしていないコミット: 2件/ }))).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /pushしていないコミット: 1件/ }))).toBeTruthy()
    expect((await ui.find({ type: 'Button', key: 'commit' }))).toBeTruthy()
    expect((await ui.find({ type: 'Button', key: 'push' }))).toBeTruthy()
    expect((await ui.find({ type: 'Button', key: 'pull' }))).toBeTruthy()
    expect((await ui.find({ type: 'Input', key: 'message' }))).toBeTruthy()
    await ui.unmount()
  }
})

test('time since the remote check reads naturally', () => {
  expect(ago(0, 30_000)).toBe('たった今')
  expect(ago(0, 3 * 60_000)).toBe('3分前')
  expect(ago(0, 125 * 60_000)).toBe('2時間前')
})

test('a not-a-repo result for another folder shows "checking", not the warning', async ($, on) => {
  on('session.cwd', () => ({ value: '/project' }))
  on('state.get', (_, e) => {
    if (e.key === 'status') {
      return {
        value: {
          value: { shape: 'status-2', value: {
            isRepo: false, path: '/elsewhere', reason: 'not a git repository',
            branch: '', upstream: null, ahead: 0, behind: 0, files: [], checkedAt: 0, fetchedAt: null,
          } },
          version: 1,
        },
      }
    }
    return { value: { value: undefined, version: 0 } }
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /確認中/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /管理されていません/ })).toBe(undefined)
  await ui.unmount()
})

test('before the first check the pane says "checking"', async ($, on) => {
  on('session.cwd', () => ({ value: '/project' }))
  on('state.get', () => ({ value: { value: undefined, version: 0 } }))

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /確認中/ })).toBeTruthy()
  await ui.unmount()
})

for (const [draft, isReady] of [['', false], ['feat: 追加', true]] as const) {
  test(`commit button is ${isReady ? 'ready' : 'grey'} when the message is "${draft}"`, async ($, on) => {
    on('session.cwd', () => ({ value: '/repo' }))
    on('state.get', (_, e) => {
      if (e.key === 'status') {
        return { value: { value: { shape: 'status-2', value: {
          isRepo: true, path: '/repo', reason: '', branch: 'main', upstream: 'origin/main',
          ahead: 0, behind: 0, files: [{ code: ' M', path: 'a.ts' }], checkedAt: 0, fetchedAt: 0,
        } }, version: 1 } }
      }
      if (e.key === 'draft') return { value: { value: draft, version: 1 } }
      return { value: { value: undefined, version: 0 } }
    })

    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const hint = await ui.find({ type: 'Text', text: /メッセージを入力するとコミットできます/ })
    const ready = await ui.find({ type: 'Button', text: /すべてコミット/ })
    expect(Boolean(ready)).toBe(isReady)
    expect(Boolean(hint)).toBe(!isReady)
    await ui.unmount()
  })
}

for (const target of ['a.ts', '*'] as const) {
  test(`discard asks first (${target})`, async ($, on) => {
    on('session.cwd', () => ({ value: '/repo' }))
    on('state.get', (_, e) => {
      if (e.key === 'status') {
        return { value: { value: { shape: 'status-2', value: {
          isRepo: true, path: '/repo', reason: '', branch: 'main', upstream: 'origin/main',
          ahead: 0, behind: 0, files: [{ code: ' M', path: 'a.ts' }, { code: '??', path: 'b.ts' }],
          checkedAt: 0, fetchedAt: 0,
        } }, version: 1 } }
      }
      if (e.key === 'confirmDiscard') return { value: { value: target, version: 1 } }
      return { value: { value: undefined, version: 0 } }
    })

    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await ui.find({ type: 'Button', key: 'discard:a.ts' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'discard-all' })).toBeTruthy()
    const question = target === '*' ? /2件の変更をすべて破棄しますか/ : /この変更を破棄しますか/
    expect(await ui.find({ type: 'Text', text: question })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: `discard-yes:${target}` })).toBeTruthy()
    await ui.unmount()
  })
}

test('pane lists the recent commits with their marks', async ($, on) => {
  on('session.cwd', () => ({ value: '/repo' }))
  on('state.get', (_, e) => {
    if (e.key === 'status') {
      return { value: { value: { shape: 'status-2', value: {
        isRepo: true, path: '/repo', reason: '', branch: 'main', upstream: 'origin/main',
        ahead: 1, behind: 0, files: [], checkedAt: 3 * 60_000, fetchedAt: 0,
      } }, version: 1 } }
    }
    if (e.key === 'log') {
      return { value: { value: { shape: 'log-3', value: [
        { graph: '●', hash: 'aaa1111', parents: [], isHead: true, subject: 'feat: 新機能', refs: [{ name: 'main', where: 'local' }], time: 0, mark: 'local' },
      ] }, version: 1 } }
    }
    return { value: { value: undefined, version: 0 } }
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /履歴/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /feat: 新機能/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^↑$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /3分前/ })).toBeTruthy()
    // 「main」の横に、ローカルの印が付く（Desktop は同じ大きさの SVG、ターミナルは1文字）
    expect(await ui.find({ type: 'Text', text: /^main$/ })).toBeTruthy()
    if (surface === 'desktop') {
      const svgs = await ui.findAll({ type: 'Svg' })
      expect(svgs.find(svg => svg.props.alt === 'ローカル')?.props).toMatchObject({ alt: 'ローカル', width: 14, height: 14 })
    } else {
      expect(await ui.find({ type: 'Text', text: /^⌂$/ })).toBeTruthy()
    }
    await ui.unmount()
  }
})

test('switching branches from the picker also checks GitHub', async ($, on) => {
  const ran: string[] = []
  on('session.cwd', () => ({ value: '/repo' }))
  on('clock.now', () => ({ value: 0 }))
  on('process.run', (_, e) => {
    ran.push(e.argv.slice(1).join(' '))
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('state.get', (_, e, next) => {
    if (e.key === 'status') {
      return { value: { value: { shape: 'status-2', value: {
        isRepo: true, path: '/repo', reason: '', branch: 'main', upstream: 'origin/main',
        ahead: 0, behind: 0, files: [], checkedAt: 0, fetchedAt: 0,
      } }, version: 1 } }
    }
    if (e.key === 'branches') {
      return { value: { value: { shape: 'branches-2', value: [
        { name: 'main', remote: null },
        { name: 'feature/a', remote: null },
      ] }, version: 1 } }
    }
    return next(e)
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.select({ key: 'branch', value: 'feature/a' })
  const switched = ran.indexOf('switch feature/a')
  expect(switched).toBeGreaterThan(-1)
  expect(ran.indexOf('fetch --prune --quiet', switched)).toBeGreaterThan(switched)
  await ui.unmount()
})

test('a failed GitHub check message clears once the check succeeds', async ($, on) => {
  let isOnline = false
  on('session.cwd', () => ({ value: '/repo' }))
  on('clock.now', () => ({ value: 0 }))
  on('process.run', (_, e) => {
    if (e.argv[1] === 'fetch' && !isOnline) {
      return { value: { exitCode: 128, stdout: '', stderr: 'fatal: Could not resolve host: github.com' } }
    }
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  // 最初の状態から始め、パネルが書き込んだあとはその値を読む
  let isStatusWritten = false
  on('state.get', (_, e, next) => {
    if (e.key === 'status' && !isStatusWritten) {
      return { value: { value: { shape: 'status-2', value: {
        isRepo: true, path: '/repo', reason: '', branch: 'main', upstream: 'origin/main',
        ahead: 0, behind: 0, files: [], checkedAt: 0, fetchedAt: 0,
      } }, version: 0 } }
    }
    return next(e)
  })
  // 表示中のメッセージを、書き込みの記録から追う
  let shown: { text: string } | null = null
  on('state.set', (_, e, next) => {
    if (e.key === 'status') isStatusWritten = true
    if (e.key === 'message') shown = (e.value as { text: string } | null) ?? null
    return next(e)
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(shown?.text).toMatch(/リモートの確認に失敗/)

  isOnline = true
  await ui.press({ key: 'refresh' })
  expect(shown).toBe(null)
  await ui.unmount()
})

test('a pull request reply splits into a title and a body', () => {
  expect(splitPrText('feat: PRボタンを追加\n\n## 概要\n説明')).toEqual({ title: 'feat: PRボタンを追加', body: '## 概要\n説明' })
  expect(splitPrText('```\n# タイトル: 修正\n\n本文\n```')).toEqual({ title: '修正', body: '本文' })
})

// PR のボタンとリンクの出し分け。GitHub のリポジトリで main 以外にいて、PR がまだないときだけボタンを出す
const prCases = [
  { name: 'a branch without a PR shows the create button', branch: 'feature/a', url: null, isButton: true, isLink: false },
  { name: 'a branch with a PR shows the link instead', branch: 'feature/a', url: 'https://github.com/o/r/pull/1', isButton: false, isLink: true },
  { name: 'main shows neither', branch: 'main', url: null, isButton: false, isLink: false },
] as const

for (const c of prCases) {
  test(c.name, async ($, on) => {
    on('session.cwd', () => ({ value: '/repo' }))
    on('state.get', (_, e) => {
      if (e.key === 'status') {
        return { value: { value: { shape: 'status-2', value: {
          isRepo: true, path: '/repo', reason: '', branch: c.branch, upstream: `origin/${c.branch}`,
          ahead: 0, behind: 0, files: [], checkedAt: 0, fetchedAt: 0,
        } }, version: 1 } }
      }
      if (e.key === 'web') return { value: { value: { path: '/repo', url: 'https://github.com/o/r' }, version: 1 } }
      if (e.key === 'pr' && c.branch !== 'main') {
        return { value: { value: { path: '/repo', branch: c.branch, url: c.url }, version: 1 } }
      }
      return { value: { value: undefined, version: 0 } }
    })

    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(Boolean(await ui.find({ type: 'Button', key: 'pr' }))).toBe(c.isButton)
      expect(Boolean(await ui.find({ type: 'Link', text: /PRを開く/ }))).toBe(c.isLink)
      // ブランチの削除ボタンも main 以外のときだけ出す
      expect(Boolean(await ui.find({ type: 'Button', key: 'delete-branch' }))).toBe(c.branch !== 'main')
      await ui.unmount()
    }
  })
}

const prPress = [
  { name: 'the PR button writes with Claude and creates it on GitHub', ahead: 0, isCreated: true },
  { name: 'the PR button asks to push first', ahead: 1, isCreated: false },
] as const

for (const c of prPress) {
  test(c.name, async ($, on) => {
    const ran: string[][] = []
    // PR の有無は「まだない」と確認済みの状態から始める。パネルが書き込んだあとは、その値を読む
    let isPrWritten = false
    on('session.cwd', () => ({ value: '/repo' }))
    on('clock.now', () => ({ value: 0 }))
    on('process.run', (_, e) => {
      ran.push([...e.argv])
      const args = e.argv.join(' ')
      if (args.startsWith('git log --format=- %s')) return { value: { exitCode: 0, stdout: '- feat: a\n', stderr: '' } }
      if (args.startsWith('gh pr create')) return { value: { exitCode: 0, stdout: 'https://github.com/o/r/pull/7\n', stderr: '' } }
      return { value: { exitCode: 0, stdout: '', stderr: '' } }
    })
    on('model.complete', () => ({
      value: { isAnswered: true, text: 'feat: Aを追加\n\n## 概要\nAを足す', usage: { input_tokens: 1, output_tokens: 1 } },
    }))
    on('state.get', (_, e, next) => {
      if (e.key === 'status') {
        return { value: { value: { shape: 'status-2', value: {
          isRepo: true, path: '/repo', reason: '', branch: 'feature/a', upstream: 'origin/feature/a',
          ahead: c.ahead, behind: 0, files: [], checkedAt: 0, fetchedAt: 0,
        } }, version: 1 } }
      }
      if (e.key === 'web') return { value: { value: { path: '/repo', url: 'https://github.com/o/r' }, version: 1 } }
      if (e.key === 'pr' && !isPrWritten) {
        return { value: { value: { path: '/repo', branch: 'feature/a', url: null }, version: 0 } }
      }
      return next(e)
    })
    on('state.set', (_, e, next) => {
      if (e.key === 'pr') isPrWritten = true
      return next(e)
    })

    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'pr' })
    const create = ran.find(argv => argv[0] === 'gh' && argv[1] === 'pr' && argv[2] === 'create')
    expect(Boolean(create)).toBe(c.isCreated)
    if (create) {
      expect(create.slice(3)).toEqual(['--base', 'main', '--head', 'feature/a', '--title', 'feat: Aを追加', '--body', '## 概要\nAを足す'])
      expect(await ui.find({ type: 'Link', text: /PRを開く/ })).toBeTruthy()
    } else {
      expect(await ui.find({ type: 'Text', text: /先に「↑ Push」/ })).toBeTruthy()
    }
    await ui.unmount()
  })
}

// ブランチの削除。確認のあと、main に取り込み済みで未コミットの変更がないときだけ消す
// isSquashed: コミットの親子では取り込まれていないが、合流させても main の中身が変わらない（Squash and merge 済み）
// isMainElsewhere: main が別の作業フォルダ（worktree）で開かれている
const deleteCases = [
  { name: 'a merged branch is deleted after the confirmation', isMerged: true, isSquashed: false, isMainElsewhere: false, files: [], isDeleted: true, says: /削除し、main に切り替えました/ },
  { name: 'a squash-merged branch is deleted', isMerged: false, isSquashed: true, isMainElsewhere: false, files: [], isDeleted: true, says: /削除し、main に切り替えました/ },
  { name: 'a branch with changes not in main is kept', isMerged: false, isSquashed: false, isMainElsewhere: false, files: [], isDeleted: false, says: /取り込まれていない変更があるため/ },
  { name: 'uncommitted changes stop the deletion', isMerged: true, isSquashed: false, isMainElsewhere: false, files: [{ code: ' M', path: 'a.ts' }], isDeleted: false, says: /未コミットの変更があります/ },
  { name: 'main open in another worktree stops the deletion with guidance', isMerged: true, isSquashed: false, isMainElsewhere: true, files: [], isDeleted: false, says: /別の作業フォルダ（\/other）で開かれているため/ },
] as const

for (const c of deleteCases) {
  test(c.name, async ($, on) => {
    const ran: string[] = []
    on('session.cwd', () => ({ value: '/repo' }))
    on('clock.now', () => ({ value: 0 }))
    // 完了メッセージを数秒後に消すタイマー
    on('clock.after', () => ({ value: undefined }))
    on('process.run', (_, e) => {
      const args = e.argv.join(' ')
      ran.push(args)
      if (args.startsWith('git merge-base --is-ancestor')) {
        return { value: { exitCode: c.isMerged ? 0 : 1, stdout: '', stderr: '' } }
      }
      // 合流させた結果の中身と、main の今の中身。Squash and merge 済みなら同じになる
      if (args.startsWith('git merge-tree --write-tree')) {
        return { value: { exitCode: 0, stdout: c.isSquashed ? 'tree-main\n' : 'tree-merged\n', stderr: '' } }
      }
      if (args.startsWith('git rev-parse') && args.endsWith('^{tree}')) {
        return { value: { exitCode: 0, stdout: 'tree-main\n', stderr: '' } }
      }
      if (args === 'git rev-parse --show-toplevel') return { value: { exitCode: 0, stdout: '/repo\n', stderr: '' } }
      if (args === 'git worktree list --porcelain') {
        const main = c.isMainElsewhere
          ? 'worktree /other\nHEAD abc\nbranch refs/heads/main\n'
          : 'worktree /other\nHEAD abc\nbranch refs/heads/feature/b\n'
        return { value: { exitCode: 0, stdout: `worktree /repo\nHEAD def\nbranch refs/heads/feature/a\n\n${main}`, stderr: '' } }
      }
      // 削除のあとの確認では main にいる
      if (args.startsWith('git status')) return { value: { exitCode: 0, stdout: '## main...origin/main\n', stderr: '' } }
      return { value: { exitCode: 0, stdout: '', stderr: '' } }
    })
    // 最初は feature/a にいる状態から始める。パネルが書き込んだあとは、その値を読む
    let isStatusWritten = false
    const said: string[] = []
    on('state.set', (_, e, next) => {
      if (e.key === 'status') isStatusWritten = true
      if (e.key === 'message' && e.value) said.push((e.value as { text: string }).text)
      return next(e)
    })
    on('state.get', (_, e, next) => {
      if (e.key === 'status' && !isStatusWritten) {
        return { value: { value: { shape: 'status-2', value: {
          isRepo: true, path: '/repo', reason: '', branch: 'feature/a', upstream: 'origin/feature/a',
          ahead: 0, behind: 0, files: c.files, checkedAt: 0, fetchedAt: 0,
        } }, version: 0 } }
      }
      return next(e)
    })

    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'delete-branch' })
    expect(await ui.find({ type: 'Text', text: /ローカルから削除して、main に切り替えますか/ })).toBeTruthy()
    // 確認の段階では、まだ何も消さない
    expect(ran.some(args => args.startsWith('git branch -D'))).toBe(false)
    await ui.press({ key: 'delete-branch-yes' })
    expect(ran.includes('git branch -D feature/a')).toBe(c.isDeleted)
    if (c.isDeleted) expect(ran.indexOf('git switch main')).toBeLessThan(ran.indexOf('git branch -D feature/a'))
    // 完了メッセージは数秒で消えるので、表示した文を書き込みの記録から確かめる
    expect(said.some(text => c.says.test(text))).toBe(true)
    await ui.unmount()
  })
}

// pull。GitHub と手元の両方に新しいコミットがあれば合流させ、自動で合流できなければ元に戻す
const pullCases = [
  { name: 'pull fast-forwards when only GitHub has new commits', behind: 2, ahead: 0, files: [], isConflict: false, isMerged: true, isAborted: false, says: /^pullしました$/ },
  { name: 'pull joins GitHub and local commits', behind: 1, ahead: 1, files: [], isConflict: false, isMerged: true, isAborted: false, says: /合流しました。「↑ Push」/ },
  { name: 'pull undoes a merge that cannot join on its own', behind: 1, ahead: 1, files: [], isConflict: true, isMerged: false, isAborted: true, says: /自動では合流できませんでした/ },
  { name: 'pull asks to commit first before joining', behind: 1, ahead: 1, files: [{ code: ' M', path: 'a.ts' }], isConflict: false, isMerged: false, isAborted: false, says: /未コミットの変更をコミットしてください/ },
  { name: 'pull with nothing new says so', behind: 0, ahead: 1, files: [], isConflict: false, isMerged: false, isAborted: false, says: /新しい変更はありませんでした/ },
] as const

for (const c of pullCases) {
  test(c.name, async ($, on) => {
    const ran: string[] = []
    on('session.cwd', () => ({ value: '/repo' }))
    on('clock.now', () => ({ value: 0 }))
    on('clock.after', () => ({ value: undefined }))
    on('process.run', (_, e) => {
      const args = e.argv.join(' ')
      ran.push(args)
      const ok = (stdout = '') => ({ value: { exitCode: 0, stdout, stderr: '' } })
      if (args === 'git rev-list --count HEAD..@{u}') return ok(`${c.behind}\n`)
      if (args === 'git rev-list --count @{u}..HEAD') return ok(`${c.ahead}\n`)
      if (args.startsWith('git merge --ff') && c.isConflict) {
        return { value: { exitCode: 1, stdout: 'CONFLICT (content): Merge conflict in a.ts\n', stderr: '' } }
      }
      if (args === 'git rev-parse -q --verify MERGE_HEAD') return { value: { exitCode: c.isConflict ? 0 : 1, stdout: '', stderr: '' } }
      return ok()
    })
    const said: string[] = []
    on('state.set', (_, e, next) => {
      if (e.key === 'message' && e.value) said.push((e.value as { text: string }).text)
      return next(e)
    })
    on('state.get', (_, e, next) => {
      if (e.key === 'status') {
        return { value: { value: { shape: 'status-2', value: {
          isRepo: true, path: '/repo', reason: '', branch: 'main', upstream: 'origin/main',
          ahead: c.ahead, behind: c.behind, files: c.files, checkedAt: 0, fetchedAt: 0,
        } }, version: 1 } }
      }
      return next(e)
    })

    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'pull' })
    const merge = ran.find(args => args.startsWith('git merge --ff'))
    if (c.isMerged) expect(merge).toBe('git merge --ff -m chore: GitHub の変更を取り込んで合流 @{u}')
    if (!c.isMerged && !c.isConflict) expect(merge).toBe(undefined)
    expect(ran.includes('git merge --abort')).toBe(c.isAborted)
    expect(said.some(text => c.says.test(text))).toBe(true)
    await ui.unmount()
  })
}

test('conflicted files are read from the status codes', () => {
  expect(unmergedFiles([
    { code: 'UU', path: 'a.ts' },
    { code: ' M', path: 'b.ts' },
    { code: 'AA', path: 'c.ts' },
    { code: 'DU', path: 'd.ts' },
  ])).toEqual(['a.ts', 'c.ts', 'd.ts'])
})

test('the request to Claude names the files and asks before committing', () => {
  const pulled = conflictRequest(['a.ts'], { branch: 'main', upstream: 'origin/main' })
  expect(pulled).toContain('- a.ts')
  expect(pulled).toContain('git merge origin/main')
  expect(pulled).toContain('私の許可を取ってから')
  const stuck = conflictRequest(['b.ts'], null)
  expect(stuck).toContain('- b.ts')
  expect(stuck.includes('git merge')).toBe(false)
  expect(stuck).toContain('推測で決めずに私に聞く')
})

// コンフリクトの表示と「Claude に直してもらう」ボタン。
// pulled: Pull で合流できず元に戻したあと／stuck: 合流の途中で止まっている（パネルの外で起きたものも含む）
const conflictCases = [
  { name: 'a pull that could not join offers to ask Claude', isStuck: false, title: /自動では合流できませんでした/, asks: /git merge origin\/main/ },
  { name: 'a merge stopped midway offers to ask Claude', isStuck: true, title: /コンフリクト中/, asks: /合流（マージなど）の途中/ },
] as const

for (const c of conflictCases) {
  test(c.name, async ($, on) => {
    const sent: string[] = []
    on('session.cwd', () => ({ value: '/repo' }))
    on('clock.now', () => ({ value: 0 }))
    on('clock.after', () => ({ value: undefined }))
    on('process.run', (_, e) => {
      const args = e.argv.join(' ')
      const ok = (stdout = '') => ({ value: { exitCode: 0, stdout, stderr: '' } })
      if (args === 'git rev-list --count HEAD..@{u}') return ok('1\n')
      if (args === 'git rev-list --count @{u}..HEAD') return ok('1\n')
      if (args.startsWith('git merge --ff')) return { value: { exitCode: 1, stdout: 'CONFLICT (content)\n', stderr: '' } }
      if (args === 'git rev-parse -q --verify MERGE_HEAD') return ok('abc\n')
      if (args === 'git diff --name-only --diff-filter=U') return ok('src/a.ts\n')
      return ok()
    })
    on('prompt.submit', (_, e) => {
      sent.push(e.text)
      return { text: e.text }
    })
    on('state.get', (_, e, next) => {
      if (e.key === 'status') {
        return { value: { value: { shape: 'status-2', value: {
          isRepo: true, path: '/repo', reason: '', branch: 'main', upstream: 'origin/main',
          ahead: 1, behind: 1, files: c.isStuck ? [{ code: 'UU', path: 'src/a.ts' }] : [], checkedAt: 0, fetchedAt: 0,
        } }, version: 1 } }
      }
      return next(e)
    })

    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    // 何も起きていなければボタンは出ない（Pull で合流できなかった場合）
    if (!c.isStuck) {
      expect(await ui.find({ type: 'Button', key: 'ask-claude-conflict' })).toBeFalsy()
      await ui.press({ key: 'pull' })
    }
    expect(await ui.find({ type: 'Text', text: c.title })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /src\/a\.ts/ })).toBeTruthy()
    await ui.press({ key: 'ask-claude-conflict' })
    expect(sent.length).toBe(1)
    expect(sent[0]).toContain('- src/a.ts')
    expect(c.asks.test(sent[0] ?? '')).toBe(true)
    await ui.unmount()
  })
}

test('a rejected push asks to pull first', async ($, on) => {
  on('session.cwd', () => ({ value: '/repo' }))
  on('clock.now', () => ({ value: 0 }))
  on('process.run', (_, e) => {
    if (e.argv.join(' ') === 'git push') {
      return { value: { exitCode: 1, stdout: '', stderr: 'To https://github.com/o/r.git\n ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs\n' } }
    }
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  const said: string[] = []
  on('state.set', (_, e, next) => {
    if (e.key === 'message' && e.value) said.push((e.value as { text: string }).text)
    return next(e)
  })
  on('state.get', (_, e, next) => {
    if (e.key === 'status') {
      return { value: { value: { shape: 'status-2', value: {
        isRepo: true, path: '/repo', reason: '', branch: 'main', upstream: 'origin/main',
        ahead: 1, behind: 0, files: [], checkedAt: 0, fetchedAt: 0,
      } }, version: 1 } }
    }
    return next(e)
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'push' })
  expect(said).toContain('pushに失敗: GitHub 側に手元にない変更があります。先に「↓ Pull」で取り込んでから、もう一度 Push してください')
  await ui.unmount()
})

test('cancel leaves the branch alone', async ($, on) => {
  const ran: string[] = []
  on('session.cwd', () => ({ value: '/repo' }))
  on('process.run', (_, e) => {
    ran.push(e.argv.join(' '))
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('state.get', (_, e, next) => {
    if (e.key === 'status') {
      return { value: { value: { shape: 'status-2', value: {
        isRepo: true, path: '/repo', reason: '', branch: 'feature/a', upstream: 'origin/feature/a',
        ahead: 0, behind: 0, files: [], checkedAt: 0, fetchedAt: 0,
      } }, version: 1 } }
    }
    return next(e)
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'delete-branch' })
  await ui.press({ key: 'delete-branch-no' })
  expect(await ui.find({ type: 'Button', key: 'delete-branch' })).toBeTruthy()
  expect(ran.some(args => args.startsWith('git branch') || args.startsWith('git switch'))).toBe(false)
  await ui.unmount()
})

// ターミナルでは欄の横の「✨」が入力中しか出ないので、ボタンの列にも置く
for (const surface of ['terminal', 'desktop'] as const) {
  test(`the generate button ${surface === 'terminal' ? 'shows' : 'is left to the field'} on ${surface}`, async ($, on) => {
    on('session.cwd', () => ({ value: '/repo' }))
    on('state.get', (_, e) => {
      if (e.key === 'status') {
        return { value: { value: { shape: 'status-2', value: {
          isRepo: true, path: '/repo', reason: '', branch: 'main', upstream: 'origin/main',
          ahead: 0, behind: 0, files: [{ code: ' M', path: 'a.txt' }], checkedAt: 0, fetchedAt: 0,
        } }, version: 1 } }
      }
      return { value: { value: undefined, version: 0 } }
    })

    const ui = await $.ui.mount({ ...PANE, surface })
    expect(Boolean(await ui.find({ type: 'Button', key: 'generate' }))).toBe(surface === 'terminal')
    expect(await ui.find({ type: 'Input', key: 'message' })).toBeTruthy()
    await ui.unmount()
  })
}

// ── ファイルごとに選んでコミット（ステージ） ──

test('changes split into "included" and "not yet" by the two status letters', () => {
  const files = [
    { code: 'M ', path: 'staged.ts' },
    { code: ' M', path: 'edited.ts' },
    { code: 'MM', path: 'both.ts' },
    { code: '??', path: 'new.ts' },
    { code: 'A ', path: 'added.ts' },
    { code: 'R ', path: 'renamed.md', from: 'old.md' },
    { code: 'UU', path: 'conflict.ts' },
  ]
  const { staged, unstaged } = splitChanges(files)
  expect(staged.map(f => f.path)).toEqual(['staged.ts', 'both.ts', 'added.ts', 'renamed.md'])
  expect(unstaged.map(f => f.path)).toEqual(['edited.ts', 'both.ts', 'new.ts', 'conflict.ts'])
  expect(kindOf('A ', 'staged')).toBe('追加')
  expect(kindOf('R ', 'staged')).toBe('名前変更')
  expect(kindOf('??', 'unstaged')).toBe('新規')
  expect(kindOf(' D', 'unstaged')).toBe('削除')
  expect(kindOf('UU', 'unstaged')).toBe('競合')
})

const repoWith = (files: { code: string; path: string; from?: string }[]) => ({
  value: { value: { shape: 'status-2', value: {
    isRepo: true, path: '/repo', reason: '', branch: 'main', upstream: 'origin/main',
    ahead: 0, behind: 0, files, checkedAt: 0, fetchedAt: 0,
  } }, version: 1 },
})
const ranWith = (exitCode: number, stdout = '') =>
  ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

test('with nothing included, the list looks as before and offers ＋ per file', async ($, on) => {
  on('session.cwd', () => ({ value: '/repo' }))
  on('state.get', (_, e) => {
    if (e.key === 'status') return repoWith([{ code: ' M', path: 'a.ts' }, { code: '??', path: 'b.ts' }])
    if (e.key === 'draft') return { value: { value: 'feat: 追加', version: 1 } }
    return { value: { value: undefined, version: 0 } }
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Button', key: 'stage:a.ts' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'stage:b.ts' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /コミットに含める \(/ })).toBe(undefined)
    expect(await ui.find({ type: 'Text', text: /まだ含めない/ })).toBe(undefined)
    expect(await ui.find({ type: 'Button', text: /すべてコミット \(2\)/ })).toBeTruthy()
    await ui.unmount()
  }
})

test('with a file included, the list splits in two and the commit button says so', async ($, on) => {
  on('session.cwd', () => ({ value: '/repo' }))
  on('state.get', (_, e) => {
    if (e.key === 'status') return repoWith([{ code: 'M ', path: 'a.ts' }, { code: '??', path: 'b.ts' }])
    if (e.key === 'draft') return { value: { value: 'feat: 追加', version: 1 } }
    return { value: { value: undefined, version: 0 } }
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /コミットに含める \(1\)/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /まだ含めない \(1\)/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'unstage:a.ts' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'stage:b.ts' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'staged-all' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'unstaged-all' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', text: /選んだ分をコミット \(1\)/ })).toBeTruthy()
  await ui.unmount()
})

test('a file partly included shows in both lists, with the discard question once', async ($, on) => {
  on('session.cwd', () => ({ value: '/repo' }))
  on('state.get', (_, e) => {
    if (e.key === 'status') return repoWith([{ code: 'MM', path: 'a.ts' }])
    if (e.key === 'confirmDiscard') return { value: { value: 'a.ts', version: 1 } }
    return { value: { value: undefined, version: 0 } }
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'unstage:a.ts' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'stage:a.ts' })).toBeTruthy()
  expect((await ui.findAll({ type: 'Button', key: 'discard-yes:a.ts' })).length).toBe(1)
  await ui.unmount()
})

const stagePress = [
  { name: '＋ includes the file', press: 'stage:b.ts', files: [{ code: '??', path: 'b.ts' }], head: true, want: 'add -- b.ts' },
  { name: '＋ on the header includes everything', press: 'unstaged-all', files: [{ code: 'M ', path: 'a.ts' }, { code: '??', path: 'b.ts' }], head: true, want: 'add -A' },
  { name: '− takes the file out', press: 'unstage:a.ts', files: [{ code: 'M ', path: 'a.ts' }], head: true, want: 'restore --staged -- a.ts' },
  { name: '− takes a renamed file out by both names', press: 'unstage:new.md', files: [{ code: 'R ', path: 'new.md', from: 'old.md' }], head: true, want: 'restore --staged -- old.md new.md' },
  { name: '− on the header takes everything out', press: 'staged-all', files: [{ code: 'M ', path: 'a.ts' }], head: true, want: 'reset -q' },
  { name: '− before the first commit uses rm --cached', press: 'unstage:a.ts', files: [{ code: 'A ', path: 'a.ts' }], head: false, want: 'rm --cached -r -q -- a.ts' },
]
for (const c of stagePress) {
  test(c.name, async ($, on) => {
    const ran: string[] = []
    on('session.cwd', () => ({ value: '/repo' }))
    on('clock.now', () => ({ value: 0 }))
    on('process.run', (_, e) => {
      const args = e.argv.slice(1).join(' ')
      ran.push(args)
      return ranWith(args === 'rev-parse --verify --quiet HEAD' && !c.head ? 1 : 0)
    })
    on('state.get', (_, e, next) => (e.key === 'status' ? repoWith(c.files) : next(e)))

    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: c.press })
    expect(ran).toContain(c.want)
    await ui.unmount()
  })
}

for (const isPicked of [true, false]) {
  test(`commit ${isPicked ? 'saves only the included files' : 'saves everything when nothing is included'}`, async ($, on) => {
    const ran: string[] = []
    on('session.cwd', () => ({ value: '/repo' }))
    on('clock.now', () => ({ value: 0 }))
    on('process.run', (_, e) => {
      ran.push(e.argv.slice(1).join(' '))
      return ranWith(0)
    })
    on('state.get', (_, e, next) => {
      if (e.key === 'status') return repoWith([{ code: isPicked ? 'M ' : ' M', path: 'a.ts' }, { code: '??', path: 'b.ts' }])
      if (e.key === 'draft') return { value: { value: 'feat: 追加', version: 1 } }
      return next(e)
    })

    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'commit' })
    expect(ran).toContain('commit -m feat: 追加')
    expect(ran.includes('add -A')).toBe(!isPicked)
    await ui.unmount()
  })
}

test('✨ reads only the included changes when some are included', async ($, on) => {
  const ran: string[] = []
  let asked = ''
  on('session.cwd', () => ({ value: '/repo' }))
  on('clock.now', () => ({ value: 0 }))
  on('process.run', (_, e) => {
    ran.push(e.argv.slice(1).join(' '))
    return ranWith(0, 'diff --git a/a.ts b/a.ts\n+x\n')
  })
  on('model.complete', (_, e) => {
    asked = e.prompt
    return { value: { isAnswered: true, text: 'feat: 追加', usage: MODEL_USAGE } }
  })
  on('state.get', (_, e, next) => (e.key === 'status'
    ? repoWith([{ code: 'M ', path: 'a.ts' }, { code: '??', path: 'b.ts' }])
    : next(e)))

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'generate' })
  expect(ran).toContain('diff --cached')
  expect(ran).not.toContain('diff HEAD')
  expect(asked).not.toMatch(/b\.ts/)
  await ui.unmount()
})

test('file-naming commands run at the top of the repository, even from a subfolder', async ($, on) => {
  const ran: { args: string; cwd: string | undefined }[] = []
  on('session.cwd', () => ({ value: '/repo/sub' }))
  on('clock.now', () => ({ value: 0 }))
  on('process.run', (_, e) => {
    const args = e.argv.slice(1).join(' ')
    ran.push({ args, cwd: e.init?.cwd })
    return ranWith(0, args === 'rev-parse --show-toplevel' ? '/repo\n' : '')
  })
  on('state.get', (_, e, next) => (e.key === 'status'
    ? { value: { value: { shape: 'status-2', value: {
      isRepo: true, path: '/repo/sub', reason: '', branch: 'main', upstream: 'origin/main',
      ahead: 0, behind: 0, files: [{ code: '??', path: 'sub/a.ts' }], checkedAt: 0, fetchedAt: 0,
    } }, version: 1 } }
    : next(e)))

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'stage:sub/a.ts' })
  expect(ran.find(r => r.args === 'add -- sub/a.ts')?.cwd).toBe('/repo')
  await ui.unmount()
})

// ── 差分（どこを変えたか）の表示 ──

test('each list compares against the right side', () => {
  expect(diffArgs({ code: 'M ', path: 'a.ts' }, 'staged'))
    .toEqual(['diff', '--no-color', '--no-ext-diff', '--cached', '-M', '--', 'a.ts'])
  expect(diffArgs({ code: 'R ', path: 'new.md', from: 'old.md' }, 'staged'))
    .toEqual(['diff', '--no-color', '--no-ext-diff', '--cached', '-M', '--', 'old.md', 'new.md'])
  expect(diffArgs({ code: ' M', path: 'a.ts' }, 'unstaged'))
    .toEqual(['diff', '--no-color', '--no-ext-diff', '--', 'a.ts'])
  expect(diffArgs({ code: '??', path: 'new.ts' }, 'unstaged'))
    .toEqual(['diff', '--no-color', '--no-ext-diff', '--no-index', '--', '/dev/null', 'new.ts'])
  expect(diffTitle({ code: ' M', path: 'src/a.ts' }, 'unstaged')).toBe('a.ts（変更）')
  expect(diffTitle({ code: 'M ', path: 'src/a.ts' }, 'staged')).toBe('a.ts（コミットに含める分）')
  expect(diffTitle({ code: '??', path: 'b.ts' }, 'unstaged')).toBe('b.ts（新規）')
})

test('a diff keeps its hunks, and a diff with none stays whole', () => {
  const out = 'diff --git a/a.ts b/a.ts\nindex 1..2 100644\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-x\n+y\n'
  expect(diffHunks(out)).toBe('@@ -1 +1 @@\n-x\n+y')
  expect(diffHunks('Binary files a/p.png and b/p.png differ\n')).toBe('Binary files a/p.png and b/p.png differ')
})

for (const side of ['unstaged', 'staged'] as const) {
  test(`pressing a file name opens its diff in a pane (${side})`, async ($, on) => {
    const ran: string[] = []
    const opened: string[] = []
    type Shown = { source?: string; title?: string }
    const seen: { view: Shown | null } = { view: null }
    on('session.cwd', () => ({ value: '/repo' }))
    on('clock.now', () => ({ value: 0 }))
    on('process.run', (_, e) => {
      const args = e.argv.slice(1).join(' ')
      ran.push(args)
      if (args.startsWith('diff ')) return ranWith(0, 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-x\n+y\n')
      return ranWith(0)
    })
    on('ui.open', (_, e, next) => {
      opened.push(e.id)
      return e.id === 'git-panel-diff' ? { value: { isPlaced: true } } : next(e)
    })
    on('state.get', (_, e, next) => (e.key === 'status'
      ? repoWith([{ code: side === 'staged' ? 'M ' : ' M', path: 'a.ts' }, ...(side === 'staged' ? [{ code: '??', path: 'b.ts' }] : [])])
      : next(e)))
    on('state.set', (_, e, next) => {
      if (e.key === 'diff') seen.view = (e.value as { value: Shown | null } | null)?.value ?? null
      return next(e)
    })

    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: `open:${side}:a.ts` })
    expect(opened).toContain('git-panel-diff')
    expect(ran).toContain(side === 'staged' ? 'diff --no-color --no-ext-diff --cached -M -- a.ts' : 'diff --no-color --no-ext-diff -- a.ts')
    expect(seen.view?.source).toBe('@@ -1 +1 @@\n-x\n+y')
    expect(seen.view?.title).toBe(side === 'staged' ? 'a.ts（コミットに含める分）' : 'a.ts（変更）')
    await ui.unmount()
  })
}

const DIFF_PANE = { ...PANE, requestId: 'git-panel-diff', props: { ...PANE.props, title: 'a.ts（変更）' } }
const diffState = (view: Record<string, unknown> | null) => ({
  value: { value: { shape: 'diff-1', value: view }, version: 1 },
})
const VIEW = { path: '/repo', file: { code: ' M', path: 'a.ts' }, side: 'unstaged', title: 'a.ts（変更）' }

for (const c of [
  { name: 'the diff pane draws the changed lines', view: { ...VIEW, source: '@@ -1 +1 @@\n-x\n+y' }, code: true, text: /緑の行＝追加/ },
  { name: 'the diff pane says when a diff is too large', view: { ...VIEW, size: 150_000 }, code: false, text: /大きすぎて表示できません（約150千文字）/ },
  { name: 'the diff pane says it is loading', view: VIEW, code: false, text: /読み込み中/ },
  { name: 'the diff pane explains itself when nothing is chosen', view: null, code: false, text: /ファイル名を押すと/ },
]) {
  test(c.name, async ($, on) => {
    on('session.cwd', () => ({ value: '/repo' }))
    on('state.get', (_, e) => (e.key === 'diff' ? diffState(c.view) : { value: { value: undefined, version: 0 } }))

    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ ...DIFF_PANE, surface })
      expect(Boolean(await ui.find({ type: 'Code' }))).toBe(c.code)
      expect(await ui.find({ type: 'Text', text: c.text })).toBeTruthy()
      await ui.unmount()
    }
  })
}

// ── 履歴の図 ──

test('the lanes follow branches and merges', () => {
  // main: m (合流) ← a ← root、枝: b ← root が m に合流
  const nodes = layout([
    { hash: 'm', parents: ['a', 'b'], isHead: true, isUpstream: false },
    { hash: 'b', parents: ['root'], isHead: false, isUpstream: false },
    { hash: 'a', parents: ['root'], isHead: false, isUpstream: false },
    { hash: 'root', parents: [], isHead: false, isUpstream: false },
  ])
  // a の行の下では、a から root への線と b から root への線が並び、root の行で1つになる
  expect(nodes.map(n => n.output.length)).toEqual([2, 2, 2, 0])
  // 今いる位置の線は青
  expect(nodes[0]?.output[0]?.color).toBe(HEAD_COLOR)
  expect(rowSvg({ hash: 'm', parents: ['a', 'b'], isHead: true, isUpstream: false }, nodes[0]!)).toMatch(/^<svg /)
})

test('lines reach the dots so rows join into one line', () => {
  const plain = [
    { hash: 'a', parents: ['b'], isHead: false, isUpstream: false },
    { hash: 'b', parents: [], isHead: false, isUpstream: false },
  ]
  const nodes = layout(plain)
  // 塗りつぶしの丸の行は切り抜きを使わず、上下の端まで線を引く
  const svg = rowSvg(plain[0]!, nodes[0]!)
  expect(svg).not.toMatch(/mask/)
  expect(svg).toMatch(/V 22/)
  // 白抜きの丸の行の切り抜きは、図全体の範囲に固定する（線の形に合わせると、縦線だけの行で線が消える）
  const head = { hash: 'a', parents: ['b'], isHead: true, isUpstream: false }
  expect(rowSvg(head, layout([head, plain[1]!])[0]!)).toMatch(/maskUnits="userSpaceOnUse" x="0" y="0"/)
})

test('a commit\'s files are read from name-status, renames with both names', () => {
  expect(parseNameStatus('M\0src/a.ts\0R100\0old.md\0new.md\0A\0b.ts\0'))
    .toEqual([
      { code: 'M ', path: 'src/a.ts' },
      { code: 'R ', path: 'new.md', from: 'old.md' },
      { code: 'A ', path: 'b.ts' },
    ])
  expect(commitFilesArgs({ hash: 'c1', parents: ['p1'] })).toEqual(['diff-tree', '--no-commit-id', '-r', '-z', '-M', '--name-status', 'p1', 'c1'])
  expect(commitFilesArgs({ hash: 'c1', parents: [] })).toEqual(['diff-tree', '--no-commit-id', '-r', '-z', '-M', '--name-status', '--root', 'c1'])
  expect(diffArgs({ code: 'M ', path: 'a.ts' }, 'commit', { hash: 'c1', parents: ['p1'] }))
    .toEqual(['diff-tree', '-p', '-M', '--no-color', '--no-ext-diff', '--no-commit-id', 'p1', 'c1', '--', 'a.ts'])
  expect(diffTitle({ code: 'M ', path: 'src/a.ts' }, 'commit', { hash: '1234567890', parents: [] })).toBe('a.ts（1234567）')
})

const historyState = (count: number) => ({
  value: { value: { shape: 'log-3', value: Array.from({ length: count }, (_, i) => ({
    graph: '●', hash: `h${i}`, parents: i < count - 1 ? [`h${i + 1}`] : [], isHead: i === 0,
    subject: `commit ${i}`, refs: [], time: 0, mark: null,
  })) }, version: 1 },
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`history draws ${surface === 'desktop' ? 'a lane picture' : 'text lines'} and offers more when full (${surface})`, async ($, on) => {
    on('session.cwd', () => ({ value: '/repo' }))
    on('state.get', (_, e) => {
      if (e.key === 'status') return repoWith([])
      if (e.key === 'log') return historyState(20)
      return { value: { value: undefined, version: 0 } }
    })

    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /履歴（直近20件）/ })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'more', text: /さらに50件読む/ })).toBeTruthy()
    const svgs = await ui.findAll({ type: 'Svg' })
    expect(svgs.filter(svg => String(svg.props.source).includes('<circle')).length).toBe(surface === 'desktop' ? 20 : 0)
    await ui.unmount()
  })
}

test('fewer commits than the limit means no "more" button', async ($, on) => {
  on('session.cwd', () => ({ value: '/repo' }))
  on('state.get', (_, e) => {
    if (e.key === 'status') return repoWith([])
    if (e.key === 'log') return historyState(5)
    return { value: { value: undefined, version: 0 } }
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'more' })).toBe(undefined)
  await ui.unmount()
})

test('"more" reads 50 more commits', async ($, on) => {
  const ran: string[] = []
  // 最初は20件の履歴から始め、パネルが書き込んだあとはその値を読む
  let isLogWritten = false
  on('session.cwd', () => ({ value: '/repo' }))
  on('process.run', (_, e) => {
    ran.push(e.argv.slice(1).join(' '))
    return ranWith(0)
  })
  on('state.get', (_, e, next) => {
    if (e.key === 'status') return repoWith([])
    if (e.key === 'log' && !isLogWritten) return { value: { ...historyState(20).value, version: 0 } }
    return next(e)
  })
  on('state.set', (_, e, next) => {
    if (e.key === 'log') isLogWritten = true
    return next(e)
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'more' })
  expect(ran.some(args => args.startsWith('log --graph --decorate=full -n 70 '))).toBe(true)
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`pressing a commit lists its files, and a file opens its diff (${surface})`, async ($, on) => {
    const ran: string[] = []
    const seen: { diff: { title?: string; source?: string } | null } = { diff: null }
    on('session.cwd', () => ({ value: '/repo' }))
    on('clock.now', () => ({ value: 0 }))
    on('process.run', (_, e) => {
      const args = e.argv.slice(1).join(' ')
      ran.push(args)
      if (args.startsWith('diff-tree --no-commit-id -r -z')) return ranWith(0, 'M\0src/a.ts\0A\0b.ts\0')
      if (args.startsWith('diff-tree -p')) return ranWith(0, '@@ -1 +1 @@\n-x\n+y\n')
      return ranWith(0)
    })
    on('ui.open', (_, e, next) => (e.id === 'git-panel-diff' ? { value: { isPlaced: true } } : next(e)))
    on('state.get', (_, e, next) => {
      if (e.key === 'status') return repoWith([])
      if (e.key === 'log') return historyState(3)
      return next(e)
    })
    on('state.set', (_, e, next) => {
      if (e.key === 'diff') seen.diff = (e.value as { value: { title?: string; source?: string } | null } | null)?.value ?? null
      return next(e)
    })

    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'commit:h1' })
    expect(ran).toContain('diff-tree --no-commit-id -r -z -M --name-status h2 h1')
    expect(await ui.find({ type: 'Button', key: 'cfile:h1:src/a.ts' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'cfile:h1:b.ts' })).toBeTruthy()

    await ui.press({ key: 'cfile:h1:src/a.ts' })
    expect(ran).toContain('diff-tree -p -M --no-color --no-ext-diff --no-commit-id h2 h1 -- src/a.ts')
    expect(seen.diff?.title).toBe('a.ts（h1）')
    expect(seen.diff?.source).toBe('@@ -1 +1 @@\n-x\n+y')

    // もう一度押すと閉じる
    await ui.press({ key: 'commit:h1' })
    expect(await ui.find({ type: 'Button', key: 'cfile:h1:src/a.ts' })).toBe(undefined)
    await ui.unmount()
  })
}

const BESIDE = {
  plugin: 'git-panel',
  component: 'BesidePrompt',
  props: { maxColumns: 40, floatRows: 0, floatColumns: 0, isWorking: false, view: {} },
} as const

test('the Git button beside the prompt shows only while the panel is closed', async ($, on) => {
  // 最初の値を決めて始め、パネルが書き込んだあとはその値を読む
  let isClosed = false
  let isWritten = false
  const opened: string[] = []
  on('state.get', (_, e, next) => (e.key === 'paneClosed' && !isWritten
    ? { value: { value: isClosed, version: 0 } }
    : next(e)))
  on('state.set', (_, e, next) => {
    if (e.key === 'paneClosed') {
      isWritten = true
      isClosed = e.value as boolean
    }
    return next(e)
  })
  on('ui.open', (_, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('process.run', () => ranWith(0))
  on('clock.now', () => ({ value: 0 }))
  on('session.cwd', () => ({ value: '/repo' }))

  const hidden = await $.ui.mount({ ...BESIDE, surface: 'desktop' })
  expect(await hidden.find({ type: 'Client' })).toBe(undefined)
  await hidden.unmount()

  isClosed = true
  const ui = await $.ui.mount({ ...BESIDE, surface: 'desktop' })
  expect(await ui.find({ type: 'Client', key: 'reopen' })).toBeTruthy()
  await ui.post({ key: 'reopen', data: { open: true } })
  expect(opened).toContain('git-panel')
  expect(isClosed).toBe(false)
  await ui.unmount()
})
