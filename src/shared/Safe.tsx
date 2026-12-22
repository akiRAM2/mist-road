import { Component, type ReactNode } from 'react'

/**
 * 一部の部品で例外が起きても、ワールド全体を落とさないための境界。
 * 落ちた部品だけを描かずにコンソールへ記録する。
 */
export class Safe extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: unknown) {
    console.error(`[MIST ROAD] ${this.props.name} の読み込みに失敗しました`, error)
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}
