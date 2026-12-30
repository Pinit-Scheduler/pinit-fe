import { diffTrees } from './changes'
import type { TreeChanges } from './changes'
import type { MindMapNode } from './tree'

type SaveHead = { expectedVersion: number; saveId: string }
/** `PUT /v2/mind-map`: 나무 전체. */
export type TreeSaveRequest = SaveHead & { root: MindMapNode }
/** `PATCH /v2/mind-map`: `expectedVersion`의 나무에서 바뀐 가지만(ADR-0049). */
export type ChangesSaveRequest = SaveHead & TreeChanges
export type MindMapSaveRequest = TreeSaveRequest | ChangesSaveRequest

/** `baseJson`은 `expectedVersion`의 서버 나무, `json`은 저장할 나무(`treeJson`). */
export type PendingSave = SaveHead & { baseJson: string; json: string }

export const treeRequest = ({ expectedVersion, saveId, json }: PendingSave): TreeSaveRequest => ({
  expectedVersion,
  saveId,
  root: JSON.parse(json) as MindMapNode,
})

const byteLength = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length

/** 서버에 보낼 본문과 그 바이트 수. 바뀐 가지만 싣고, 그것이 나무 전체보다 작지 않으면 나무 전체를 싣는다. */
export const saveRequest = (save: PendingSave): { request: MindMapSaveRequest; bytes: number } => {
  const tree = treeRequest(save)
  const { expectedVersion, saveId, baseJson } = save
  const changes = { expectedVersion, saveId, ...diffTrees(JSON.parse(baseJson) as MindMapNode, tree.root) }
  const treeBytes = byteLength(tree)
  const changesBytes = byteLength(changes)
  return changesBytes < treeBytes
    ? { request: changes, bytes: changesBytes }
    : { request: tree, bytes: treeBytes }
}
