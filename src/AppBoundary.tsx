import { Component, type ReactNode } from "react";
import { hasVolatileDrafts } from "./lib/noteDraft";
import { tr } from "./locale";

export class AppBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    // Remount only the failed tree. Reloading the document would discard in-memory notes.
    return (
      <main className="loading" role="alert">
        <h2>{tr("页面显示出错")}</h2>
        <p>{tr("请重试以重新打开工作区。重试不会清除笔记草稿。")}</p>
        {hasVolatileDrafts() && (
          <p className="danger">{tr("草稿暂时只保留在此窗口，请在退出前复制或保存。")}</p>
        )}
        <button className="btn primary" onClick={() => this.setState({ failed: false })}>
          {tr("重试")}
        </button>
      </main>
    );
  }
}
