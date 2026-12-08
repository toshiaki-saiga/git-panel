/** from: 名前変更のときの元の名前 */
export type FileChange = { code: string; path: string; from?: string }

/** 変更一覧のどちらの側か。commit は履歴のコミットで変えたファイル */
export type DiffSide = 'staged' | 'unstaged' | 'commit'

/** 履歴で開いたコミット。parents: 親のコミット（1つ目と比べる） */
export type CommitRef = { hash: string; parents: string[] }

/**
 * 差分のパネルに出しているもの。path は確認したフォルダ、side はどの一覧から開いたか（commit なら commit も持つ）。
 * 中身は source（差分）・size（大きすぎたときの文字数）・note（読めなかった理由など）のどれか1つ。どれもなければ読み込み中
 */
export type DiffView = {
  path: string
  file: FileChange
  side: DiffSide
  commit?: CommitRef
  title: string
  source?: string
  size?: number
  note?: string
}

export type GitStatus = {
  isRepo: boolean
  /** 確認したフォルダ */
  path: string
  /** Git管理外と判定したときの git の応答 */
  reason: string
  branch: string
  upstream: string | null
  ahead: number
  behind: number
  files: FileChange[]
  checkedAt: number
  fetchedAt: number | null
}

/** 履歴の行に付ける名札。both: 手元とGitHubの両方 / local: 手元だけ / github: GitHubだけ / tag: タグ */
export type RefTag = { name: string; where: 'both' | 'local' | 'github' | 'tag' }

/** 履歴の1行。コミットの行と、枝分かれの線だけの行（hash が null）がある */
export type LogRow = {
  /** git log --graph の線の部分（ターミナルで使う） */
  graph: string
  hash: string | null
  /** 親のコミット（デスクトップの図で使う） */
  parents: string[]
  /** 今いる位置（HEAD）のコミットか */
  isHead: boolean
  subject: string
  refs: RefTag[]
  time: number | null
  /** local: まだpushしていない / incoming: まだpullしていない */
  mark: 'local' | 'incoming' | null
  /** コミットの間に足した、つなぎの縦線だけの行（表示用。保存はしない） */
  bridge?: boolean
}

/** 切り替え先の候補。remote があれば GitHub 側にだけあるブランチ（例: origin/claude/xxx） */
export type BranchOption = { name: string; remote: string | null }

export type GitMessage = { kind: 'ok' | 'error' | 'info'; text: string; at?: number }

declare module 'claude-code' {
  interface PluginState {
    'git-panel': {
      status: Shaped<GitStatus | null>
      draft: string
      busy: string | null
      message: GitMessage | null
      log: Shaped<LogRow[]>
      /** 破棄の確認中のファイル。'*' はすべて */
      confirmDiscard: string | null
      /** 直前の破棄の控え（git stash のメッセージ）。元に戻すときに使う */
      undoable: string | null
      /** リポジトリのWebページ。path は確認したフォルダ、url はトークン等を除いたURL */
      web: { path: string; url: string } | null
      /** 「？ 使い方」の説明を表示中か */
      showHelp: boolean
      /** コンテキストウインドウの使用割合（%）。まだ応答がないときは null */
      contextPercent: number | null
      /** 切り替えられるブランチ（手元のもの＋GitHub側にだけあるもの） */
      branches: Shaped<BranchOption[]>
      /** 今のブランチの開いているプルリクエスト。url が null なら「まだない」。確認前は null */
      pr: { path: string; branch: string; url: string | null } | null
      /** 削除の確認中のブランチ名 */
      confirmDeleteBranch: string | null
      /** 差分のパネルに出しているもの。閉じているときは null */
      diff: Shaped<DiffView | null>
      /** パネルを自分で閉じたか。true の間は入力欄の横に「Git」ボタンを出す */
      paneClosed: boolean
      /** 履歴に出す件数。「さらに50件」で増える */
      logLimit: number
      /**
       * 履歴で開いているコミットと、そのコミットで変えたファイル。
       * files が null なら読み込み中、note は読めなかった理由。path は確認したフォルダ
       */
      openCommit: Shaped<(CommitRef & { path: string; files: FileChange[] | null; note?: string }) | null>
      /**
       * Pull で自動では合流できず、元に戻したときの控え。path は確認したフォルダ、
       * branch はそのときのブランチ、upstream は取り込もうとした先（例: origin/main）、files はぶつかったファイル
       */
      conflict: { path: string; branch: string; upstream: string; files: string[] } | null
    }
  }
}
