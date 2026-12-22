import { Vector3 } from 'three'

/**
 * 懐中電灯の現在の位置・向き・明るさ（0-1）。
 * 霧の粒子のシェーダーが「光の筋の中だけ光る」ために毎フレーム読む。
 */
export type BeamState = { pos: Vector3; dir: Vector3; power: number }

export const beams: BeamState[] = [
  { pos: new Vector3(0, -100, 0), dir: new Vector3(0, 0, -1), power: 0 },
  { pos: new Vector3(0, -100, 0), dir: new Vector3(0, 0, -1), power: 0 },
]

/** 街灯の明るさ（0-1、ちらつきを含む） */
export const lamp = { power: 1 }
