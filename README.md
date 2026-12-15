# git-panel

Claude Code（デスクトップアプリ・ターミナル）の横に、Git の状態と操作ボタンをまとめたパネルを出す mod です。
Cursor のソースコントロール画面のように、コミット・pull・push をボタンだけで行えます。

## できること

- **状態の表示**：未コミットの変更、pull していないコミット、push していないコミットの件数
- **コミット**：メッセージ欄の右の「✨」（ターミナルでは「✨ 作成」ボタン）で、Claude が変更内容を読んでコミットメッセージを作成（「feat:」「fix:」などの種類つき）
- **ファイルを選んでコミット**：ファイルの「＋」で「コミットに含める」側に移し（ステージ）、「−」で外す。選んだファイルがあるときはその分だけ、なければすべてをコミットする
- **変更内容（差分）の表示**：ファイル名を押すと、横に別のパネルが開き、変えた行を緑（追加）と赤（削除）で表示する。表示中に変更が増えると自動で読み直す
- **pull / push / 更新**：ボタン1つで実行。GitHub の確認は5分おきに自動で行う。GitHub と手元の両方に新しいコミットがあるときは、Pull で両方を合流させる（同じ箇所が両方で変わっていて自動で合流できないときは、取り込む前に戻して知らせる）
- **コンフリクトを Claude に直してもらう**：Pull で自動では合流できなかったとき、または合流の途中で止まっているとき（パネルの外で起きたものも含む）、ぶつかったファイルの一覧と「🤖 Claude に直してもらう」ボタンを出す。押すと、このセッションの Claude に、ファイル名と直し方の手順（迷う箇所は聞く・コミットと push は許可を取ってから）を送る
- **プルリクエストの作成**：main 以外のブランチで「⇄ PRを作成」を押すと、Claude が main との違いを読んでタイトルと説明を書き、そのまま GitHub に作成（GitHub CLI `gh` を使用。先に push が必要）
- **ブランチの削除**：main 以外のブランチにいるとき「✕ このブランチを削除」で、確認のあと main に切り替えて、ローカルから削除（GitHub 側には残る。main に取り込まれていない変更があるときは削除しない。GitHub の「Squash and merge」で取り込んだブランチも取り込み済みとして扱う。main が別の作業フォルダ（worktree）で開かれているときは削除せず、そのフォルダから削除するよう案内する）
- **ブランチの切り替え**：手元のブランチに加え、GitHub 側にだけあるブランチ（クラウドのセッションが作ったものなど）も選んで取り込める
- **変更の破棄**：ファイルごと、またはすべて。確認つきで、直後なら「↶ 元に戻す」で復活できる
- **履歴**：直近20件のコミットを表示し、「さらに50件読む」で読み足せる。デスクトップアプリでは枝分かれを色つきの線の図で、ターミナルでは文字の線で描く。コミットを押すと変えたファイルの一覧が出て、ファイル名を押すとそのコミットの差分を表示する
- **コンテキストの使用割合**：Claude の会話の記憶の容量をバーで表示（ふだんは青、30%超で黄、50%超で赤）
- **GitHub で開く**：リポジトリのページをブラウザで開くリンク
- **使い方**：パネル右上の「？ 使い方」で、非エンジニア向けの説明を表示

パネルは、セッションを開いたフォルダ（Git で管理しているフォルダ）を対象にします。

## 別の PC に導入する手順

### 準備するもの

- Claude Code（mod に対応した版。動作確認は 2.1.319）
- Git
- GitHub アカウント（GitHub CLI へのログインに使う）
- GitHub CLI（`gh`）。導入と、パネルからのプルリクエスト作成に使う。入っていなければ、ターミナルで `brew install gh` を実行して入れる

### 手順

1. **GitHub にログインする**
   「ターミナル」アプリを開き、次を実行します。画面の案内に沿ってブラウザでログインします。

   ```bash
   gh auth login
   ```

2. **このリポジトリを決まった場所にコピー（clone）する**
   同じくターミナルで実行します。`~/.claude/mods/git-panel` にファイルが入ります。

   ```bash
   mkdir -p ~/.claude/mods && gh repo clone toshiaki-saiga/git-panel ~/.claude/mods/git-panel
   ```

3. **Claude Code に、このフォルダを mod の置き場所として登録する**

   ```bash
   claude plugin marketplace add ~/.claude/mods/git-panel
   ```

4. **mod を入れて有効にする**

   ```bash
   claude plugin install git-panel@local-mods-git --scope user
   ```

5. **入ったか確認する**
   次を実行し、`git-panel@local-mods-git` が「✔ enabled」になっていれば成功です。

   ```bash
   claude plugin list
   ```

6. **新しいセッションを開く**
   Claude Code で、Git で管理しているフォルダを指定して新しいセッションを開くと、パネルが自動で表示されます。
   閉じてしまったときは、メッセージ欄の横に出る「📂 Git」を押すか、メッセージ欄に `/git-panel` と入力すると開き直せます。

## 更新するとき

別の PC で直した内容を取り込むときは、ターミナルで次を実行し、新しいセッションを開きます。

```bash
git -C ~/.claude/mods/git-panel pull
```

パネルは `~/.claude/mods/git-panel` のファイルを直接読み込みます。push しなくても、ファイルを保存すれば次の新しいセッションから反映されます（コミット前の書きかけの状態も反映されるので注意）。

## 外すとき

ターミナルで次を実行します。ファイルは残るので、不要ならフォルダ `~/.claude/mods/git-panel` をゴミ箱に移してください。

```bash
claude plugin uninstall git-panel@local-mods-git --scope user
```

```bash
claude plugin marketplace remove local-mods-git
```

## 注意

- `.gitignore` に書いたファイルは、パネルからコミットしても push されません。パスワードなどの秘密を書いたファイル（`.env` など）が `.gitignore` に入っているか、最初に確かめてください。
- 「✨」のメッセージ作成と「⇄ PRを作成」は、変更内容（差分）を Claude に送ります。
- 「⇄ PRを作成」は確認なしで、そのまま GitHub にプルリクエストを作ります。

## ファイル構成

| ファイル | 中身 |
|---|---|
| `hooks/register.tsx` | パネルの本体（表示と Git の操作） |
| `hooks/reopen.tsx` | パネルを閉じたとき入力欄の横に出す「📂 Git」ボタン |
| `hooks/hooks.json` | 読み込むファイル（`register.tsx`）の指定 |
| `hooks/help.ts` | 「？ 使い方」に出す説明文 |
| `hooks/graph.ts` | 履歴の枝分かれの図（SVG）の計算。source-control から流用（MIT ライセンス。表示はファイルの先頭） |
| `hooks/register.test.tsx` | 自動テスト（`claude plugin test .` で実行） |
| `types/index.d.ts` | パネルが保存する値の型 |
| `.claude-plugin/plugin.json` | mod の名前とバージョン |
| `.claude-plugin/marketplace.json` | 導入手順 3・4 で使う登録情報 |

## 参考にしたもの

- ファイルを選んでコミットする機能・差分の表示・履歴の図は、[bradtraversy/traversy-claude-mods](https://github.com/bradtraversy/traversy-claude-mods) の source-control（MIT ライセンス、Copyright (c) 2026 Brad Traversy）を参考にしました。履歴の図の計算（`hooks/graph.ts`）は同作品のコードを流用しており、ファイルの先頭に元のライセンス表示を残しています。
