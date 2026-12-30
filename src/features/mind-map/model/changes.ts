import type { CheckState, MindMapNode } from './tree'

/** 바로 앞 형제가 `afterId`인 자리. 맨 앞이면 `afterId`가 null이다. */
export type Place = { parentId: string; afterId: string | null }
/** 새 가지, 내용이 바뀐 가지, 옮긴 가지. 있던 가지가 제자리면 `place`가 null이다. */
export type BranchChange = { id: string; text: string; collapsed: boolean; check: CheckState; place: Place | null }
/** 두 나무의 차이(ADR-0049 §2). `removed`는 아래 가지까지 지운다. `changed`는 적힌 순서대로 적용한다. */
export type TreeChanges = { removed: string[]; changed: BranchChange[] }

type Known = { node: MindMapNode; parentId: string | null; index: number }

const indexTree = (root: MindMapNode): Map<string, Known> => {
  const known = new Map<string, Known>()
  const walk = (node: MindMapNode, parentId: string | null, index: number) => {
    known.set(node.id, { node, parentId, index })
    node.children.forEach((child, i) => walk(child, node.id, i))
  }
  walk(root, null, 0)
  return known
}

/** 가장 긴 증가 부분 수열에 드는 값들. 서로의 차례가 바뀌지 않은 형제를 가장 많이 남기는 데 쓴다. */
const longestIncreasing = (values: number[]): Set<number> => {
  /** `ends[k]`는 길이 k+1인 수열의 가장 작은 끝 값의 자리다. */
  const ends: number[] = []
  const previous: number[] = []
  values.forEach((value, i) => {
    let low = 0
    let high = ends.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (values[ends[middle]] < value) low = middle + 1
      else high = middle
    }
    previous[i] = low > 0 ? ends[low - 1] : -1
    ends[low] = i
  })
  const kept = new Set<number>()
  for (let i = ends.at(-1) ?? -1; i >= 0; i = previous[i]) kept.add(values[i])
  return kept
}

/** `before`에 적용하면 `after`가 되는 변경. 부모가 아래 가지보다, 앞 형제가 뒤 형제보다 먼저 나온다. */
export const diffTrees = (before: MindMapNode, after: MindMapNode): TreeChanges => {
  const old = indexTree(before)
  const next = indexTree(after)
  const removed: string[] = []
  for (const [id, { parentId }] of old) {
    if (!next.has(id) && (parentId === null || next.has(parentId))) removed.push(id)
  }
  const changed: BranchChange[] = []
  const visit = (node: MindMapNode, place: Place | null) => {
    const { id, text, collapsed, check } = node
    const was = old.get(id)?.node
    if (place || !was || was.text !== text || was.collapsed !== collapsed || was.check !== check) {
      changed.push({ id, text, collapsed, check, place })
    }
    const oldIndex = (child: MindMapNode): number | null => {
      const known = old.get(child.id)
      return known && known.parentId === id ? known.index : null
    }
    const staying = longestIncreasing(node.children.map(oldIndex).filter((index) => index !== null))
    node.children.forEach((child, i) => {
      const index = oldIndex(child)
      const stays = index !== null && staying.has(index)
      visit(child, stays ? null : { parentId: id, afterId: node.children[i - 1]?.id ?? null })
    })
  }
  visit(after, null)
  return { removed, changed }
}

type Branch = Omit<MindMapNode, 'children'> & { parent: Branch | null; children: Branch[] }

/**
 * 서버(`MindMapChanges.applyTo`)와 같은 규칙으로 적용한다. mock API와 테스트가 쓴다.
 * 적용할 수 없으면 걸린 가지의 id를 돌려준다.
 */
export const applyChanges = (
  tree: MindMapNode,
  { removed, changed }: TreeChanges,
): { root: MindMapNode } | { rejectedId: string } => {
  const seen = new Set<string>()
  for (const id of [...removed, ...changed.map((change) => change.id)]) {
    if (seen.has(id)) return { rejectedId: id }
    seen.add(id)
  }
  const branches = new Map<string, Branch>()
  const read = (node: MindMapNode, parent: Branch | null): Branch => {
    const branch: Branch = { ...node, parent, children: [] }
    branches.set(node.id, branch)
    branch.children = node.children.map((child) => read(child, branch))
    return branch
  }
  const root = read(tree, null)
  const detach = (branch: Branch) => {
    if (branch.parent) branch.parent.children = branch.parent.children.filter((child) => child !== branch)
    branch.parent = null
  }
  const forget = (branch: Branch) => {
    branches.delete(branch.id)
    branch.children.forEach(forget)
  }
  for (const { id, place } of changed) {
    const branch = branches.get(id)
    if (!branch || !place) continue
    if (branch === root) return { rejectedId: id }
    detach(branch)
  }
  for (const id of removed) {
    const branch = branches.get(id)
    if (!branch || branch === root) return { rejectedId: id }
    detach(branch)
    forget(branch)
  }
  for (const { id, text, collapsed, check, place } of changed) {
    let branch = branches.get(id)
    if (!branch) {
      if (!place) return { rejectedId: id }
      branch = { id, text, collapsed, check, parent: null, children: [] }
      branches.set(id, branch)
    }
    Object.assign(branch, { text, collapsed, check })
    if (!place) continue
    const parent = branches.get(place.parentId)
    let top = parent
    while (top?.parent) top = top.parent
    if (!parent || top !== root) return { rejectedId: id }
    const after = place.afterId === null ? -1 : parent.children.findIndex((child) => child.id === place.afterId)
    if (place.afterId !== null && after < 0) return { rejectedId: id }
    parent.children.splice(after + 1, 0, branch)
    branch.parent = parent
  }
  const write = ({ id, text, collapsed, check, children }: Branch): MindMapNode => ({
    id,
    text,
    collapsed,
    check,
    children: children.map(write),
  })
  return { root: write(root) }
}
