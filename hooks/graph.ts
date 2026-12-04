// 履歴の枝分かれを、色つきの線の図（SVG）で描くための計算。
//
// このファイルは bradtraversy/traversy-claude-mods の source-control/hooks/graph.ts
// （VS Code のソースコントロールの図の描き方を移植したもの）を元に、git-panel 向けに
// 必要な部分だけを残して手を加えたものです。元のライセンス表示を次に残します。
//
// ---------------------------------------------------------------------------
// MIT License
//
// Copyright (c) 2026 Brad Traversy
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
// ---------------------------------------------------------------------------

/** 図に必要なコミットの情報。isHead: 今いる位置 / isUpstream: 追跡先（GitHub 側の枝）の位置 */
export type GraphCommit = { hash: string; parents: string[]; isHead: boolean; isUpstream: boolean }

// 線の色。今のブランチは青、追跡先は紫、ほかの枝は順番に色を回す（VS Code と同じ色）
export const HEAD_COLOR = '#3794FF'
export const UPSTREAM_COLOR = '#B180D7'
export const LANE_COLORS = ['#FFB000', '#DC267F', '#994F00', '#40B0A6', '#B66DFF']

// 1行の高さ・線の間隔・曲がり角の丸み・点の半径（画面上の大きさ）
const HEIGHT = 22
const WIDTH = 11
const CURVE = 5
const RADIUS = 4

/** 1本の線。id はその線がたどり着く先のコミット */
type Lane = { id: string; color: string }

/** 1つのコミットの行に、上から入ってくる線（input）と下へ出ていく線（output） */
export type GraphNode = { input: Lane[]; output: Lane[]; isHead: boolean }

/** コミットの並び（新しい順）から、各行の線の配置を決める */
export function layout(commits: GraphCommit[]): GraphNode[] {
  const nodes: GraphNode[] = []
  let rotation = -1
  const labelColor = (commit: GraphCommit | undefined) => {
    if (commit?.isHead) return HEAD_COLOR
    if (commit?.isUpstream) return UPSTREAM_COLOR
    return undefined
  }
  for (const commit of commits) {
    const input = (nodes.at(-1)?.output ?? []).map(lane => ({ ...lane }))
    const output: Lane[] = []
    let firstParent = false
    if (commit.parents.length > 0) {
      for (const lane of input) {
        if (lane.id === commit.hash) {
          if (!firstParent) {
            output.push({ id: commit.parents[0] ?? '', color: labelColor(commit) ?? lane.color })
            firstParent = true
          }
          continue
        }
        output.push({ ...lane })
      }
    }
    for (let i = firstParent ? 1 : 0; i < commit.parents.length; i++) {
      const parent = commit.parents[i] ?? ''
      let color = i === 0 ? labelColor(commit) : labelColor(commits.find(c => c.hash === parent))
      if (!color) {
        rotation = (rotation + 1) % LANE_COLORS.length
        color = LANE_COLORS[rotation] ?? HEAD_COLOR
      }
      output.push({ id: parent, color })
    }
    nodes.push({ input, output, isHead: commit.isHead })
  }
  return nodes
}

/** その行の図の幅 */
export function graphWidth(node: GraphNode): number {
  return WIDTH * (Math.max(node.input.length, node.output.length, 1) + 1)
}

/** 1つのコミットの行の図（SVG）。点がそのコミット、線が枝 */
export function rowSvg(commit: GraphCommit, node: GraphNode): string {
  const { input, output } = node
  const x = (lane: number) => WIDTH * (lane + 1)
  const mid = HEIGHT / 2
  let circle = input.findIndex(lane => lane.id === commit.hash)
  if (circle === -1) circle = input.length
  const circleColor = output[circle]?.color ?? input[circle]?.color ?? HEAD_COLOR
  const paths: string[] = []
  const path = (d: string, color: string) => paths.push(`<path d="${d}" stroke="${color}"/>`)

  let out = 0
  for (let index = 0; index < input.length; index++) {
    const lane = input[index]
    if (!lane) continue
    if (lane.id === commit.hash) {
      if (index !== circle) path(`M ${x(index)} 0 A ${WIDTH} ${WIDTH} 0 0 1 ${WIDTH * index} ${mid} H ${x(circle)}`, lane.color)
      else out++
      continue
    }
    if (out < output.length && lane.id === output[out]?.id) {
      if (index === out) path(`M ${x(index)} 0 V ${HEIGHT}`, lane.color)
      else path(`M ${x(index)} 0 V 6 A ${CURVE} ${CURVE} 0 0 1 ${x(index) - CURVE} ${mid} H ${x(out) + CURVE} A ${CURVE} ${CURVE} 0 0 0 ${x(out)} ${mid + CURVE} V ${HEIGHT}`, lane.color)
      out++
    }
  }
  for (let i = 1; i < commit.parents.length; i++) {
    let at = -1
    for (let j = output.length - 1; j >= 0; j--) if (output[j]?.id === commit.parents[i]) { at = j; break }
    if (at === -1) continue
    const color = output[at]?.color ?? circleColor
    path(`M ${WIDTH * at} ${mid} A ${WIDTH} ${WIDTH} 0 0 1 ${x(at)} ${HEIGHT} M ${WIDTH * at} ${mid} H ${x(circle)}`, color)
  }
  if (circle < input.length) path(`M ${x(circle)} 0 V ${mid}`, input[circle]?.color ?? circleColor)
  if (commit.parents.length > 0) path(`M ${x(circle)} ${mid} V ${HEIGHT}`, circleColor)

  // 今いる位置は白抜きの丸、合流（マージ）は二重丸、ふつうのコミットは塗りつぶしの丸
  const cx = x(circle)
  const dot = node.isHead
    ? `<circle cx="${cx}" cy="${mid}" r="${RADIUS + 1}" fill="none" stroke="${circleColor}" stroke-width="2"/>`
    : commit.parents.length > 1
      ? `<circle cx="${cx}" cy="${mid}" r="${RADIUS + 1}" fill="none" stroke="${circleColor}" stroke-width="1.5"/><circle cx="${cx}" cy="${mid}" r="${RADIUS - 1.5}" fill="${circleColor}"/>`
      : `<circle cx="${cx}" cy="${mid}" r="${RADIUS}" fill="${circleColor}"/>`
  const width = graphWidth(node)
  const lines = `fill="none" stroke-width="1" stroke-linecap="round">${paths.join('')}</g>`
  const open = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${HEIGHT}" viewBox="0 0 ${width} ${HEIGHT}">`
  // 塗りつぶしの丸は線の上に重ねるだけ。線が点まで届き、上下の行とすき間なくつながる（以前の文字の線と同じ見え方）
  if (!node.isHead && commit.parents.length <= 1) return `${open}<g ${lines}${dot}</svg>`
  // 白抜きの丸（今いる位置・合流）は、中に線が通らないよう丸の部分を切り抜く（id はコミットごとに変える）。
  // 切り抜きの範囲は図全体に固定する。線の形に合わせる既定の範囲だと、まっすぐな縦線だけの行で幅が0になり、線が消えるため
  const mask = `m${commit.hash.slice(0, 12)}`
  return (
    open +
    `<defs><mask id="${mask}" maskUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${HEIGHT}"><rect width="${width}" height="${HEIGHT}" fill="#fff"/><circle cx="${cx}" cy="${mid}" r="${RADIUS + 2}" fill="#000"/></mask></defs>` +
    `<g mask="url(#${mask})" ${lines}${dot}</svg>`
  )
}

export const ROW_HEIGHT = HEIGHT

/** コミットを開いてファイル一覧を出したとき、その行の横を通り過ぎる線だけの図 */
export function passSvg(node: GraphNode): string {
  const width = graphWidth(node)
  const lines = node.output.map((lane, i) => `<path d="M ${WIDTH * (i + 1)} 0 V ${HEIGHT}" stroke="${lane.color}"/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${HEIGHT}" viewBox="0 0 ${width} ${HEIGHT}"><g fill="none" stroke-width="1">${lines}</g></svg>`
}
